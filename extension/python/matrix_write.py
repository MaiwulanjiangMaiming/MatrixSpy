"""Transactional MAT editing and original-value export for the MatrixSpy daemon.

Only top-level operations are editable. The preview tree is deliberately never
a serialization format. Level-5 records keep their native MATLAB representation,
including compressed storage classes, complex components, object references,
long field names, sparse indices, global flags and empty dimensions.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import os
import re
import shutil
import stat
import struct
import tempfile
import threading
import zlib
from pathlib import Path
from typing import Any, BinaryIO, Iterator

import h5py
import numpy as np
import scipy.io
import scipy.sparse

_CHUNK = 1024 * 1024
_WRITE_LOCKS = [threading.Lock() for _ in range(64)]
_KEYWORDS = set(
    'break case catch classdef continue else elseif end for function global if '
    'otherwise parfor persistent return spmd switch try while'.split()
)


class ConflictError(ValueError):
    """The editor's base version or chosen destination is stale."""


def fingerprint(path: str) -> str:
    info = os.stat(path)
    if os.name == 'nt':
        # Match fs.statSync(..., {bigint:true}). Windows Python 3.11 calls
        # creation time ctime, while 3.12+ exposes birthtime explicitly.
        birth = getattr(info, 'st_birthtime_ns', info.st_ctime_ns)
        return f'win:{info.st_size}:{info.st_mtime_ns}:{birth}'
    return f'{info.st_dev}:{info.st_ino}:{info.st_size}:{info.st_mtime_ns}:{info.st_ctime_ns}'


def _version(path: str) -> str | None:
    try:
        return fingerprint(path)
    except FileNotFoundError:
        return None


def _check_version(path: str, expected: str | None) -> None:
    if _version(path) != expected:
        raise ConflictError('File changed on disk. Reload or choose a different destination.')


def _check_name(name: str) -> None:
    if not isinstance(name, str) or not re.fullmatch(r'[A-Za-z][A-Za-z0-9_]{0,62}', name) or name in _KEYWORDS:
        raise ValueError(f'Invalid MATLAB variable name: {name!r}')


def _new_value(value: Any) -> Any:
    """Only the exact initializers offered in the editor may create data."""
    if isinstance(value, (float, int)) and not isinstance(value, bool) and value == 0:
        return np.zeros((1, 1))
    if value == '':
        return ''
    if value == {'_type': 'struct'}:
        return {}
    if isinstance(value, dict) and value.get('_type') == 'ndarray' and value.get('shape') == [1, 1] \
            and value.get('dtype') == 'float64' and value.get('data') == [[0]]:
        return np.zeros((1, 1))
    raise ValueError('Unsupported variable initializer. Choose scalar zero, empty text, zeros or empty struct.')


def _plan(names: list[str], edits: list[dict]) -> tuple[dict[str, str], dict[str, Any]]:
    if len(names) != len(set(names)):
        raise ValueError('Duplicate top-level names. Editing is disabled for this file.')
    existing: dict[str, tuple[str | None, Any]] = {name: (name, None) for name in names}
    for edit in edits:
        op = edit['op']
        name = edit['oldName'] if op == 'rename' else edit['name']
        if not isinstance(name, str) or not name or name.startswith('#') or '/' in name:
            raise ValueError('Expected a top-level variable name.')
        if op in ('rename', 'delete') and name not in existing:
            raise ConflictError(f'Variable {name!r} no longer exists.')
        if op == 'delete':
            del existing[name]
        elif op in ('add', 'rename'):
            target = edit['newName'] if op == 'rename' else name
            _check_name(target)
            if target in existing:
                raise ValueError(f'Variable {target!r} already exists.')
            existing[target] = existing.pop(name) if op == 'rename' else (None, _new_value(edit['value']))
        else:
            raise ValueError(f'Unsupported edit: {op}')
    renamed = {old: new for new, (old, _) in existing.items() if old is not None}
    added = {name: value for name, (old, value) in existing.items() if old is None}
    return renamed, added


def _read(stream: BinaryIO, size: int) -> bytes:
    data = stream.read(size)
    if len(data) != size:
        raise ValueError('Truncated MAT record.')
    return data


def _chunks(stream: BinaryIO, size: int) -> Iterator[bytes]:
    while size:
        chunk = _read(stream, min(size, _CHUNK))
        size -= len(chunk)
        yield chunk


def _unpack_record(stream: BinaryIO, size: int, compressed: bool) -> Iterator[bytes]:
    """Bound decompression memory even when a large volume is all zeros."""
    if not compressed:
        yield struct.pack('<II', 14, size)
        yield from _chunks(stream, size)
        return
    decoder = zlib.decompressobj()
    for block in _chunks(stream, size):
        while block:
            yield decoder.decompress(block, _CHUNK)
            block = decoder.unconsumed_tail
    yield decoder.flush()
    if not decoder.eof or decoder.unused_data:
        raise ValueError('Invalid or compound compressed MAT record.')


def _level5_name(prefix: bytes, old: str, new: str) -> tuple[bytes, int]:
    """Replace miINT8 name tag only, retaining array flags and all dimensions."""
    kind, size, flags_kind, flags_size, _, _, dim_kind, dims = struct.unpack_from('<8I', prefix)
    if (kind, flags_kind, flags_size, dim_kind) != (14, 6, 8, 5) or dims > 2048 or dims % 4:
        raise ValueError('Unrecognized Level-5 array header. Save aborted.')
    offset = 32 + ((dims + 7) // 8) * 8
    tag, length = struct.unpack_from('<II', prefix, offset)
    if tag & 0xffff != 1:
        raise ValueError('Invalid MAT name tag.')
    if tag >> 16:  # Small Data Element format
        length = tag >> 16
        start, end = offset + 4, offset + 8
    else:
        start = offset + 8
        end = start + ((length + 7) // 8) * 8
    if end > len(prefix) or prefix[start:start + length].decode('latin1') != old:
        raise ValueError('Unexpected MAT record name. Save aborted.')
    raw = new.encode('ascii')
    if len(raw) <= 4:
        name_tag = struct.pack('<HH4s', 1, len(raw), raw)
    else:
        name_tag = struct.pack('<II', 1, len(raw)) + raw + bytes(-len(raw) % 8)
    new_size = size + len(name_tag) - (end - offset)
    return struct.pack('<II', 14, new_size) + prefix[8:offset] + name_tag + prefix[end:], size + 8


def _write_level5(source: BinaryIO, out: BinaryIO, old: str, new: str | None) -> None:
    tag = _read(source, 8)
    kind, size = struct.unpack('<II', tag)
    if kind not in (14, 15):
        raise ValueError('Unsupported MAT storage layout.')
    if new is None:
        source.seek(size, os.SEEK_CUR)
        return
    if new == old:
        out.write(tag)
        for chunk in _chunks(source, size):
            out.write(chunk)
        return
    compressed = kind == 15
    chunks = _unpack_record(source, size, compressed)
    prefix = bytearray()
    while len(prefix) < 4096:
        first = next(chunks, None)
        if first is None:
            break
        prefix.extend(first)
    updated, expected = _level5_name(bytes(prefix), old, new)
    count = len(prefix)
    start = out.tell()
    encoder = zlib.compressobj() if compressed else None
    if encoder:
        out.write(bytes(8))
        out.write(encoder.compress(updated))
    else:
        out.write(updated)
    for chunk in chunks:
        count += len(chunk)
        out.write(encoder.compress(chunk) if encoder else chunk)
    if count != expected:
        raise ValueError('MAT matrix size mismatch.')
    if encoder:
        out.write(encoder.flush())
        end = out.tell()
        out.seek(start)
        out.write(struct.pack('<II', 15, end - start - 8))
        out.seek(end)


def _write_level4(source: BinaryIO, out: BinaryIO, old: str, new: str | None) -> None:
    header = _read(source, 20)
    mopt, rows, cols, imag, length = struct.unpack('<5I', header)
    if mopt >= 100 or mopt % 10 > 2 or mopt // 10 > 5 or imag > 1 or not 0 < length <= 1024:
        raise ValueError('Unsupported Level-4 record format.')
    original = _read(source, length)
    if original.rstrip(b'\0').decode('latin1') != old:
        raise ValueError('Unexpected Level-4 variable name.')
    size = rows * cols * (imag + 1) * (8, 4, 4, 2, 2, 1)[mopt // 10]
    if new is None:
        source.seek(size, os.SEEK_CUR)
        return
    raw = original if old == new else new.encode('ascii') + b'\0'
    out.write(header[:16] + struct.pack('<I', len(raw)) + raw)
    for chunk in _chunks(source, size):
        out.write(chunk)


def _digest(path: str) -> bytes:
    sha = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(_CHUNK), b''):
            sha.update(block)
    return sha.digest()


def _payload_hashes(path: str, version: int, names: list[str], retained: dict[str, str]) -> list[bytes]:
    """Independently verify every unchanged data byte, including nested MAT records."""
    hashes = []
    with open(path, 'rb') as source:
        if version:
            source.seek(128)
        for name in names:
            sha = hashlib.sha256()
            if version:
                tag = _read(source, 8)
                kind, size = struct.unpack('<II', tag)
                if name not in retained:
                    source.seek(size, os.SEEK_CUR)
                    continue
                if retained[name] == name:
                    # Untouched compressed records must remain byte-for-byte identical.
                    sha.update(tag)
                    chunks = _chunks(source, size)
                else:
                    # Canonicalize just the name, then hash flags, dimensions and payload.
                    chunks = _unpack_record(source, size, kind == 15)
                    prefix = bytearray()
                    while len(prefix) < 4096:
                        first = next(chunks, None)
                        if first is None:
                            break
                        prefix.extend(first)
                    normalized, _ = _level5_name(bytes(prefix), name, 'x')
                    sha.update(normalized)
            else:
                header = _read(source, 20)
                mopt, rows, cols, imag, length = struct.unpack('<5I', header)
                source.seek(length, os.SEEK_CUR)
                size = rows * cols * (imag + 1) * (8, 4, 4, 2, 2, 1)[mopt // 10]
                if name not in retained:
                    source.seek(size, os.SEEK_CUR)
                    continue
                sha.update(header[:16])
                chunks = _chunks(source, size)
            for chunk in chunks:
                sha.update(chunk)
            hashes.append(sha.digest())
    return hashes


def _edit_mat(src: str, tmp: str, edits: list[dict]) -> int:
    version = scipy.io.matlab.matfile_version(src, appendmat=False)[0]
    if version not in (0, 1):
        raise ValueError('Unsupported MAT version.')
    before = scipy.io.whosmat(src, appendmat=False)
    renames, additions = _plan([name for name, _, _ in before], edits)
    expected = [(renames[n], shape, kind) for n, shape, kind in before if n in renames]
    with open(src, 'rb') as source, open(tmp, 'wb') as out:
        if version:
            header = _read(source, 128)
            if header[126:] != b'IM' or header[116:124] not in (bytes(8), b' ' * 8):
                raise ValueError('Big-endian or subsystem MAT files must be edited in MATLAB.')
            out.write(header)
        for name, _, _ in before:
            if version:
                _write_level5(source, out, name, renames.get(name))
            else:
                _write_level4(source, out, name, renames.get(name))
        if source.tell() != os.stat(src).st_size:
            raise ValueError('Trailing or incomplete MAT records. Save aborted.')
        if additions:
            if not version and any(not isinstance(value, np.ndarray) for value in additions.values()):
                raise ValueError('This initializer requires a Level-5 or v7.3 MAT file.')
            extra = io.BytesIO()
            scipy.io.savemat(extra, additions, format='5' if version else '4', long_field_names=bool(version))
            extra.seek(0)
            expected += scipy.io.whosmat(extra)
            out.write(extra.getvalue()[128 if version else 0:])
        if not expected and not version:
            raise ValueError('Level-4 cannot store an empty workspace.')
    if scipy.io.whosmat(tmp, appendmat=False) != expected:
        raise ValueError('MAT names, shapes or classes failed read-back verification.')
    source_hashes = _payload_hashes(src, version, [n for n, _, _ in before], renames)
    inverse = {new: old for old, new in renames.items()}
    saved_hashes = _payload_hashes(tmp, version, [n for n, _, _ in expected], inverse)
    if source_hashes != saved_hashes:
        raise ValueError('MAT payload verification failed. The original has been preserved.')
    return len(expected)


def _h5_info(group: h5py.Group, name: str) -> tuple[Any, ...]:
    item = group[name]
    return (h5py.h5o.get_info(item.id).addr, item.attrs.get('MATLAB_class'),
            getattr(item, 'shape', None), getattr(item, 'dtype', None))


def _protect_refs(file: h5py.File, removed: set[str]) -> None:
    """A naked HDF5 object reference does not prevent an unlinked object being freed."""
    if not removed:
        return

    def check(ref: Any) -> None:
        if ref and file[ref].name.split('/')[1] in removed:
            raise ValueError('A retained HDF5 object still references a deleted variable.')

    def visit(path: str, node: Any) -> None:
        if path.split('/')[0] in removed:
            return
        if isinstance(node, h5py.Dataset) and h5py.check_dtype(ref=node.dtype):
            for key in _tiles(node.shape, node.dtype.itemsize):
                for ref in np.asarray(node[key]).flat:
                    check(ref)
        for attr in node.attrs:
            if h5py.check_dtype(ref=node.attrs.get_id(attr).dtype):
                for ref in np.asarray(node.attrs[attr]).flat:
                    check(ref)
    visit('', file)
    file.visititems(visit)


def _edit_hdf5(src: str, tmp: str, edits: list[dict]) -> int:
    shutil.copyfile(src, tmp)
    if _digest(src) != _digest(tmp):
        raise ValueError('HDF5 copy verification failed.')
    with h5py.File(tmp, 'r+') as out:
        if any(not isinstance(out.get(n, getlink=True), h5py.HardLink) for n in out):
            raise ValueError('Files containing symbolic HDF5 links cannot be edited safely.')
        names = [name for name in out if not name.startswith('#')]
        renames, added = _plan(names, edits)
        _protect_refs(out, set(names) - renames.keys())
        expected = {new: _h5_info(out, old) for old, new in renames.items()}
        # Link first, then unlink: swaps and rename chains retain object identity.
        holding = out.create_group(None)
        for old, new in renames.items():
            if old != new:
                holding[new] = out[old]
        for old in names:
            if renames.get(old) != old:
                del out[old]
        for name in holding:
            out[name] = holding[name]
        for name, value in added.items():
            if isinstance(value, np.ndarray):
                item = out.create_dataset(name, data=value)
                matlab_class = 'double'
            else:
                matlab_class = 'char' if isinstance(value, str) else 'struct'
                dims = [0, 0] if matlab_class == 'char' else [1, 1]
                item = out.create_dataset(name, data=np.asarray(dims, dtype='uint64'))
                item.attrs['MATLAB_empty'] = np.uint8(1)
            item.attrs['MATLAB_class'] = np.bytes_(matlab_class)
            expected[name] = _h5_info(out, name)
    with h5py.File(tmp, 'r') as check:
        actual = {n: _h5_info(check, n) for n in check if not n.startswith('#')}
        if actual != expected:
            raise ValueError('HDF5 object, attribute or dimension verification failed.')
    return len(expected)


def _save(src: str, tmp: str, edits: list[dict]) -> int:
    if not edits:
        shutil.copyfile(src, tmp)
        if _digest(src) != _digest(tmp):
            raise ValueError('Copy verification failed.')
        if h5py.is_hdf5(tmp):
            with h5py.File(tmp, 'r') as f:
                return sum(not name.startswith('#') for name in f)
        return len(scipy.io.whosmat(tmp, appendmat=False))
    return (_edit_hdf5 if h5py.is_hdf5(src) else _edit_mat)(src, tmp, edits)


def handle_write(request: dict, parser: Any = None) -> dict:
    """Check versions before staging and immediately before atomic publication."""
    action = request.get('action')
    save = action == 'save_file'
    if action not in ('save_file', 'export_data', 'export_hdf5', 'export_xlsx'):
        return {'success': False, 'code': 'VALIDATION_ERROR', 'error': 'Unknown write action.'}
    try:
        src = request.get('source_path' if save else 'path')
        dst = request.get('path' if save else 'dest_path')
        if not src or not dst:
            raise ValueError('An original source and a destination are required. Preview data cannot be saved.')
        src, dst = os.path.abspath(src), os.path.abspath(dst)
        if save and (not request.get('fingerprint') or not isinstance(request.get('edits'), list)):
            raise ValueError('Saving requires the original file fingerprint and an edit list.')
        if not save and dst.rstrip(' .').lower().endswith('.mat'):
            raise ValueError('Export cannot overwrite a MAT file. Choose the target format’s extension.')
        initial = request.get('fingerprint') or fingerprint(src)
        original_dst = _version(dst)
        if original_dst and not os.path.isfile(dst):
            raise ValueError('Destination must be a regular file.')
        if os.path.islink(dst):
            raise ValueError('Select the real file instead of overwriting a symbolic link.')
        if original_dst and os.path.samefile(src, dst) and (not save or src != dst):
            raise ValueError('The destination points to the source. Choose a separate file.')
        if save and src != dst and original_dst and 'dest_fingerprint' not in request:
            raise ConflictError('An existing destination requires confirmation of its version.')
        expected = request.get('dest_fingerprint', initial if src == dst else original_dst)
        target_key = os.path.normcase(os.path.realpath(dst))
        with _WRITE_LOCKS[hash(target_key) % len(_WRITE_LOCKS)]:
            _check_version(src, initial)
            _check_version(dst, expected)
            with tempfile.NamedTemporaryFile(dir=os.path.dirname(dst), delete=False,
                                             prefix='.matrixspy-', suffix='.tmp') as f:
                tmp = f.name
            try:
                if save:
                    result = {'variable_count': _save(src, tmp, request['edits'])}
                else:
                    fmt = str(request.get('format')) if action == 'export_data' else action[7:]
                    result = _export(src, tmp, fmt, request)
                with open(tmp, 'rb+') as output:
                    os.fsync(output.fileno())
                if original_dst:
                    os.chmod(tmp, stat.S_IMODE(os.stat(dst).st_mode) & 0o777)
                _check_version(src, initial)
                _check_version(dst, expected)
                if os.path.islink(dst):
                    raise ConflictError('Destination became a symbolic link.')
                if request.get('_cancelled', lambda: False)():
                    raise InterruptedError('Write cancelled.')
                os.replace(tmp, dst)
                return {'success': True, 'file_path': dst, 'dest_path': dst,
                        'fingerprint': fingerprint(dst), **result}
            finally:
                Path(tmp).unlink(missing_ok=True)
    except ConflictError as exc:
        return {'success': False, 'code': 'FILE_CHANGED', 'error': str(exc)}
    except ImportError as exc:
        return {'success': False, 'code': 'DEPENDENCY_MISSING', 'error': str(exc)}
    except InterruptedError as exc:
        return {'success': False, 'code': 'CANCELLED', 'error': str(exc)}
    except Exception as exc:
        return {'success': False, 'code': 'SAVE_ERROR' if save else 'EXPORT_ERROR', 'error': str(exc)}


def _format_number(value: Any) -> Any:
    if isinstance(value, (complex, np.complexfloating)):
        return {'_type': 'complex', 'real': _format_number(value.real), 'imag': _format_number(value.imag)}
    if isinstance(value, (np.integer, int)) and not isinstance(value, bool):
        return str(value) if abs(int(value)) >= 2**53 else int(value)
    if isinstance(value, (float, np.floating)):
        if not np.isfinite(value):
            return 'NaN' if np.isnan(value) else ('Inf' if value > 0 else '-Inf')
        return float(value)
    if isinstance(value, (bool, np.bool_)):
        return bool(value)
    if isinstance(value, str):
        return value
    raise ValueError(f'Unsupported JSON value of type {type(value).__name__}.')


def _shape_dtype(source: Any) -> tuple[tuple[int, ...], np.dtype]:
    from matrix_read import dataset_dtype, dataset_shape
    if isinstance(source, h5py.Dataset):
        shape, dtype = dataset_shape(source), dataset_dtype(source)
    elif isinstance(source, np.ndarray):
        shape, dtype = source.shape, source.dtype
    else:
        raise ValueError('Select a dense numeric array, or choose JSON for structured values.')
    if dtype.kind not in 'biufc':
        raise ValueError('Select a numeric array, or choose JSON for other types.')
    return shape, dtype


def _block(source: Any, key: tuple) -> np.ndarray:
    from matrix_read import read_dataset
    if isinstance(source, h5py.Dataset):
        shape, _ = _shape_dtype(source)
        # Reverse the entire logical selection for MATLAB HDF5. Omitting
        # trailing slices would reverse only the dimensions supplied by callers.
        return read_dataset(source, key + (slice(None),) * (len(shape) - len(key)))
    return source[key]


def _write_json(out: Any, source: Any, metadata: bool) -> None:
    """Stream large numeric values in logical axis order, including empty axes."""
    def dump(item: Any) -> None:
        json.dump(item, out, separators=(',', ':'), allow_nan=False)

    if isinstance(source, dict):
        out.write('{"_type":"struct"')
        for key, value in source.items():
            if key == '_type':
                raise ValueError('Cannot represent a field named _type as a MatrixSpy JSON struct.')
            out.write(',' + json.dumps(key) + ':')
            _write_json(out, value, metadata)
        out.write('}')
        return
    if scipy.sparse.issparse(source):
        sparse_info = {'_type': 'sparse', 'dtype': str(source.dtype),
                       'shape': list(source.shape), 'nnz': int(source.nnz)}
        if metadata:
            dump(sparse_info)
            return
        coo = source.tocoo()
        out.write(json.dumps(sparse_info)[:-1] + ',"data":{')
        for j, (label, values) in enumerate((('row', coo.row), ('col', coo.col), ('val', coo.data))):
            if j:
                out.write(',')
            out.write(json.dumps(label) + ':[')
            for pos in range(0, len(values), 65536):
                if pos:
                    out.write(',')
                batch = [_format_number(v) for v in values[pos:pos+65536]]
                out.write(json.dumps(batch, allow_nan=False)[1:-1])
            out.write(']')
        out.write('}}')
        return
    if isinstance(source, np.ndarray) and source.dtype.kind == 'O':
        cell_info = {'_type': 'cell', 'shape': source.shape, 'size': int(source.size)}
        if metadata:
            dump(cell_info)
            return
        out.write(json.dumps(cell_info)[:-1] + ',"data":[')
        for i, child in enumerate(source.ravel(order='F')):
            if i:
                out.write(',')
            _write_json(out, child, False)
        out.write(']}')
        return
    if not isinstance(source, (h5py.Dataset, np.ndarray)):
        dump({'_type': 'char', 'shape': [1, len(source)]} if metadata and isinstance(source, str)
             else _format_number(source))
        return
    if isinstance(source, np.ndarray) and source.dtype.kind == 'U':
        shape, dtype = source.shape, source.dtype
    else:
        shape, dtype = _shape_dtype(source)
    info = {'_type': 'ndarray', 'shape': shape, 'dtype': str(dtype), 'size': math.prod(shape),
            'complex': dtype.kind == 'c'}
    if metadata:
        dump(info)
        return
    out.write(json.dumps(info)[:-1] + ',"data":')

    def nested(key: tuple) -> None:
        if math.prod(shape[len(key):]) <= 65536:
            block = np.asarray(_block(source, key))
            def convert(value: Any) -> Any:
                return [convert(v) for v in value] if isinstance(value, list) else _format_number(value)
            dump(convert(block.tolist()))
            return
        out.write('[')
        if len(key) == len(shape) - 1:
            for i in range(0, shape[-1], 65536):
                if i:
                    out.write(',')
                values = _block(source, key + (slice(i, i + 65536),))
                out.write(json.dumps([_format_number(x) for x in values], allow_nan=False)[1:-1])
        else:
            for i in range(shape[len(key)]):
                if i:
                    out.write(',')
                nested(key + (i,))
        out.write(']')

    nested(())
    out.write('}')


def _tiles(shape: tuple[int, ...], itemsize: int) -> Iterator[tuple]:
    """Select bounded, contiguous blocks along the first non-trivial axis."""
    if not shape:
        yield ()
        return
    if 0 in shape:
        return
    axis = 0
    while axis < len(shape) - 1 and math.prod(shape[axis+1:]) * itemsize > 4 * _CHUNK:
        axis += 1
    width = max(1, (4 * _CHUNK) // (math.prod(shape[axis+1:]) * itemsize))
    for key in np.ndindex(shape[:axis]):
        for start in range(0, shape[axis], width):
            yield key + (slice(start, start + width),)


def _binary(tmp: str, fmt: str, source: Any, name: str) -> None:
    shape, dtype = _shape_dtype(source)
    if fmt == 'npy':
        with open(tmp, 'wb') as file:
            np.lib.format.write_array_header_2_0(file, {'descr': dtype.str, 'fortran_order': False, 'shape': shape})
            for key in _tiles(shape, dtype.itemsize):
                file.write(np.asarray(_block(source, key), dtype=dtype).tobytes('C'))
    else:
        with h5py.File(tmp, 'w') as out:
            ds = out.create_dataset(name, shape, dtype=dtype, compression='gzip' if math.prod(shape) > 1 else None)
            for key in _tiles(shape, dtype.itemsize):
                ds[key] = _block(source, key)

    def verify(dataset: Any) -> None:
        if dataset.shape != shape or dataset.dtype != dtype:
            raise ValueError('Binary export failed dtype or shape verification.')
        for key in _tiles(shape, dtype.itemsize):
            actual = np.asarray(dataset[key], dtype=dtype)
            original = np.asarray(_block(source, key), dtype=dtype)
            if actual.tobytes() != original.tobytes():
                raise ValueError('Binary export failed value verification.')

    if fmt == 'npy':
        verify(np.load(tmp, allow_pickle=False, mmap_mode='r'))
    else:
        with h5py.File(tmp, 'r') as check:
            verify(check[name])


def _tabular(tmp: str, fmt: str, source: Any, name: str) -> None:
    shape, _ = _shape_dtype(source)
    if len(shape) > 2:
        raise ValueError('Choose a two-dimensional plane before exporting a table.')
    rows, cols = (1,) * (2 - len(shape)) + shape
    if not rows or not cols:
        raise ValueError('This table is empty. Choose JSON, NPY or HDF5 to retain its shape.')

    def values(row: int) -> Any:
        if len(shape) < 2:
            return np.atleast_1d(_block(source, ()))
        return _block(source, (row,))

    def text(value: Any) -> str:
        if isinstance(value, (complex, np.complexfloating)):
            return f'{float(value.real)!r}{float(value.imag):+}i'
        return str(_format_number(value))

    if fmt == 'csv':
        with open(tmp, 'w', newline='', encoding='utf-8') as out:
            writer = csv.writer(out)
            for i in range(rows):
                writer.writerow(map(text, values(i)))
        with open(tmp, newline='', encoding='utf-8') as check:
            reader = csv.reader(check)
            for i in range(rows):
                if next(reader, None) != list(map(text, values(i))):
                    raise ValueError('CSV verification failed.')
        return

    if rows > 1_048_576 or cols > 16_384:
        raise ValueError('Selection exceeds the Excel sheet limit. Choose a smaller region or NPY.')
    import openpyxl
    book = openpyxl.Workbook(write_only=True)
    sheet = book.create_sheet(re.sub(r'[\\/*?:\[\]]', '_', name)[:31])

    def excel(value: Any) -> Any:
        if isinstance(value, (complex, np.complexfloating)):
            return text(value)
        if isinstance(value, np.integer) and abs(int(value)) >= 10**15:
            return str(value)
        if isinstance(value, np.floating) and np.isfinite(value):
            # Excel retains 15 significant digits. Store further digits as text.
            if float(format(float(value), '.15g')) != float(value):
                return repr(float(value))
        return _format_number(value)

    for i in range(rows):
        sheet.append(list(map(excel, values(i))))
    book.save(tmp)
    with open(tmp, 'rb') as file:
        checkbook = openpyxl.load_workbook(file, read_only=True)
        try:
            cells = iter(checkbook.active.values)
            for i in range(rows):
                if next(cells, None) != tuple(map(excel, values(i))):
                    raise ValueError('Excel value verification failed.')
        finally:
            checkbook.close()


def _png(tmp: str, plane: np.ndarray, view: dict, palette: Any) -> None:
    if plane.ndim != 2 or not plane.size:
        raise ValueError('Select a non-empty image plane.')
    mode = view.get('mode')
    if np.iscomplexobj(plane) and not mode:
        raise ValueError('Choose magnitude, phase, real or imaginary values for complex PNG data.')
    if mode not in (None, 'real', 'imag', 'magnitude', 'phase'):
        raise ValueError('Invalid complex display mode.')
    if mode == 'phase':
        values = np.arctan2(plane.imag.astype(float), plane.real.astype(float))
    elif mode == 'magnitude':
        values = np.hypot(plane.real.astype(float), plane.imag.astype(float))
    elif mode == 'imag':
        values = plane.imag
    else:
        values = plane.real
    values = np.asarray(values, dtype=np.float64)
    if view.get('logMode'):
        values = np.log1p(np.abs(values))
    finite = values[np.isfinite(values)]
    limits = view.get('window')
    if limits is not None:
        low, high = map(float, limits)
        if not (math.isfinite(low) and math.isfinite(high)) or low > high:
            raise ValueError('Invalid display window.')
    elif finite.size:
        low, high = float(finite.min()), float(finite.max())
    else:
        low, high = 0., 1.
    knots = np.asarray(palette if palette is not None else [[0, 0, 0, 0], [1, 255, 255, 255]], dtype=float)
    if (knots.ndim != 2 or knots.shape[1] != 4 or len(knots) < 2 or not np.isfinite(knots).all()
            or knots[0, 0] != 0 or knots[-1, 0] != 1 or np.any(np.diff(knots[:, 0]) <= 0) or np.any(knots[:, 1:] < 0) or np.any(knots[:, 1:] > 255)):
        raise ValueError('Invalid color map.')
    lut = np.stack([np.interp(np.arange(256) / 255, knots[:, 0], col) for col in knots[:, 1:].T], axis=1)
    lut = np.floor(lut + 0.5).astype(np.uint8)
    normalized = np.clip((values - low) / (high - low or 1.), 0, 1)
    rgb = lut[np.floor(np.nan_to_num(normalized) * 255 + .5).astype(np.uint8)]
    rgb[np.isnan(values)] = [180, 60, 60]
    rgb[np.isinf(values)] = [60, 60, 180]
    rows, cols = plane.shape
    raw = b''.join(b'\0' + row.tobytes() for row in rgb)

    def chunk(tag: bytes, payload: bytes) -> bytes:
        return struct.pack('>I', len(payload)) + tag + payload + struct.pack('>I', zlib.crc32(tag + payload))

    signature = b'\x89PNG\r\n\x1a\n'
    header = chunk(b'IHDR', struct.pack('>IIBBBBB', cols, rows, 8, 2, 0, 0, 0))
    pixels = chunk(b'IDAT', zlib.compress(raw))
    Path(tmp).write_bytes(signature + header + pixels + chunk(b'IEND', b''))
    with open(tmp, 'rb') as check:
        if _read(check, 33) != signature + header or _read(check, len(pixels)) != pixels or zlib.decompress(pixels[8:-4]) != raw:
            raise ValueError('PNG verification failed.')


def _export(src: str, tmp: str, fmt: str, request: dict) -> dict:
    from contextlib import ExitStack
    from matrix_plane import read_plane
    from matrix_read import directory, load_variable, read_node, resolve_hdf5

    variable = request.get('variable', '')
    metadata = request.get('metadata_only', False)
    if fmt not in ('npy', 'hdf5', 'json', 'csv', 'xlsx', 'png') or (fmt != 'json' and (metadata or not variable)):
        raise ValueError('Choose a supported format and a variable.')
    if not isinstance(variable, str) or '/' in variable or variable.startswith('#'):
        raise ValueError('Invalid variable path.')
    view = request.get('view')
    if view is not None and (not variable or view.get('variableName', variable) != variable):
        raise ValueError('The requested view does not match the selected variable.')
    with ExitStack() as stack:
        hdf = stack.enter_context(h5py.File(src, 'r')) if h5py.is_hdf5(src) else None

        def get_value(name: str) -> Any:
            value = read_node(resolve_hdf5(hdf, name), lazy=True) if hdf is not None else load_variable(src, name)
            if view is not None:
                original, dtype = _shape_dtype(value)
                dims = (1,) * max(0, 2 - len(original)) + original
                y, x = view.get('axes', [0, 1])
                h, w = view['region'][2:] if view.get('region') else (dims[y], dims[x])
                if fmt == 'png' and h * w > 16_777_216:
                    raise ValueError('PNG export exceeds 16 megapixels. Select a smaller region.')
                if h * w * dtype.itemsize > 512 * _CHUNK:
                    raise ValueError('Plane exceeds the decoding budget. Choose a smaller region or export the full array as NPY.')
                if view.get('axes') is None and len(original) > 2:
                    raise ValueError('Select two display axes for this variable.')
                return read_plane(value, axes=view.get('axes', [0, 1]), indices=view.get('indices'),
                                  transform=view.get('transform', 'none'), region=view.get('region'),
                                  precision='native', encode=False)[0]
            return value

        if fmt == 'json':
            names = [variable] if variable else [key for key in (hdf if hdf is not None else directory(src))
                                                if not key.startswith('#')]
            catalog = directory(src) if metadata and hdf is None and view is None else {}
            with open(tmp, 'w', encoding='utf-8') as out:
                out.write('{')
                for i, name in enumerate(names):
                    if i:
                        out.write(',')
                    out.write(json.dumps(name) + ':')
                    if name in catalog:
                        entry = catalog[name]
                        json.dump({'matlab_class':entry.cls, 'shape':entry.shape, 'complex':entry.complex}, out)
                    else:
                        _write_json(out, get_value(name), metadata)
                out.write('}')
            if os.stat(tmp).st_size <= 16 * _CHUNK:
                with open(tmp, encoding='utf-8') as check:
                    if list(json.load(check)) != names:
                        raise ValueError('JSON name verification failed.')
            return {'variable_count': len(names), 'metadata_only': metadata}

        source = get_value(variable)
        shape, dtype = _shape_dtype(source)
        if fmt in ('npy', 'hdf5'):
            _binary(tmp, fmt, source, variable)
        elif fmt in ('csv', 'xlsx'):
            _tabular(tmp, fmt, source, variable)
        else:
            if len(shape) != 2:
                raise ValueError('Choose a two-dimensional plane for PNG.')
            if math.prod(shape) > 16_777_216:
                raise ValueError('PNG export exceeds 16 megapixels. Select a smaller region.')
            _png(tmp, _block(source, ()), view or {}, request.get('palette'))
        return {'variable_name': variable, 'shape': shape, 'dtype': str(dtype)}
