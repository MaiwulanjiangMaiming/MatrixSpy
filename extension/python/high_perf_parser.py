import sys
import re
import threading
from collections import OrderedDict
import scipy.io
import numpy as np
import warnings
from typing import Dict, Any, Optional, Literal
from dataclasses import dataclass
import json
import base64
import h5py
try:
    import scipy.sparse as sp
    _HAS_SCIPY_SPARSE = True
except ImportError:
    _HAS_SCIPY_SPARSE = False

# Suppress numpy RuntimeWarnings that are expected when computing
# statistics on all-NaN or all-Inf arrays (e.g. nanmin of [NaN, NaN]).
warnings.filterwarnings('ignore', category=RuntimeWarning, module='numpy')


class MatParseError(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(message)


@dataclass
class LoadFileRequest:
    action: Literal['load_file']
    path: str
    _request_id: str


@dataclass
class LoadSliceRequest:
    action: Literal['load_slice']
    path: str
    variable: str
    axis: int
    index: int
    _request_id: str

    def __post_init__(self) -> None:
        if not isinstance(self.axis, int) or self.axis < 0:
            raise ValueError("axis must be a non-negative integer")
        if not isinstance(self.index, int) or self.index < 0:
            raise ValueError("index must be a non-negative integer")


class HighPerfMatParser:

    MAX_ARRAY_ELEMENTS = 100_000_000
    # Upper bound on cached raw variables for load_slice. Bounded memory:
    # at most 4 variables and 512 MB of ndarray payload across all files.
    SLICE_CACHE_MAX_ENTRIES = 4
    SLICE_CACHE_MAX_BYTES = 512 * 1024 * 1024
    # Cache fully-built slice responses (slice + stats + base64 payload) so
    # revisiting a slice is a dict lookup instead of slice + percentile
    # statistics + base64 encoding again.
    SLICE_RESPONSE_CACHE_MAX_ENTRIES = 48
    SLICE_RESPONSE_CACHE_MAX_BYTES = 256 * 1024 * 1024

    def __init__(self, max_preview_size: int = 50000) -> None:
        self.max_preview_size = max_preview_size
        # All cache state is guarded by one lock: the daemon dispatches
        # requests to a 4-worker ThreadPoolExecutor, and unsynchronized
        # OrderedDict move_to_end/popitem across threads races (a key can be
        # evicted between an `in` check and its move_to_end -> KeyError).
        self._cache_lock = threading.Lock()
        # (path, variable, mtime_ns, size) -> ndarray. Makes slice navigation
        # O(slice) instead of re-parsing the file / HDF5 tree per click.
        self._slice_cache: 'OrderedDict[tuple, np.ndarray]' = OrderedDict()
        self._slice_cache_bytes = 0
        # (path, variable, mtime_ns, size, axis, index) -> response dict.
        self._slice_resp_cache: 'OrderedDict[tuple, Dict[str, Any]]' = OrderedDict()
        self._slice_resp_bytes = 0

    def parse_file(self, file_path: str, progress_callback=None) -> Dict[str, Any]:
        try:
            import os
            if not os.path.isfile(file_path):
                raise MatParseError('FILE_NOT_FOUND', f'File not found: {file_path}')

            if progress_callback:
                progress_callback(5, 'detecting_format')
            version = self._detect_version(file_path)
            result = {}

            if progress_callback:
                progress_callback(15, 'loading_variables')

            def _report_var_progress(idx, total):
                if progress_callback and total > 0:
                    # Map variable index to 15..85 range, leaving room for
                    # pre/post steps so the bar never stalls at 60%.
                    pct = 15 + int(70 * (idx / total))
                    progress_callback(min(pct, 85), 'loading_variables')

            if version == 'v7.3':
                try:
                    import mat73
                    data = mat73.loadmat(file_path, use_attrdict=True)
                    var_keys = [k for k in data if not (k.startswith('#') or k.startswith('__'))]
                    total = len(var_keys)
                    for i, key in enumerate(var_keys):
                        try:
                            result[key] = self._process_value(data[key], is_root=True)
                        except Exception as e:
                            print(f"Error processing variable '{key}': {e}", file=sys.stderr)
                            result[key] = {'_type': 'error', 'error': str(e)}
                        _report_var_progress(i + 1, total)
                    with h5py.File(file_path, 'r') as f:
                        self._fill_none_from_hdf5(result, f)
                except ImportError:
                    with h5py.File(file_path, 'r') as f:
                        var_keys = [k for k in f.keys() if not k.startswith('#')]
                        total = len(var_keys)
                        for i, key in enumerate(var_keys):
                            try:
                                item = f[key]
                                if isinstance(item, h5py.Dataset):
                                    result[key] = self._process_hdf5_dataset(item)
                                elif isinstance(item, h5py.Group):
                                    result[key] = self._process_hdf5_group(item)
                            except Exception as e:
                                print(f"Error processing variable '{key}': {e}", file=sys.stderr)
                                result[key] = {'_type': 'error', 'error': str(e)}
                            _report_var_progress(i + 1, total)
            else:
                data = scipy.io.loadmat(file_path, simplify_cells=False,
                                       struct_as_record=False, squeeze_me=True)
                var_keys = [k for k in data.keys() if not (k.startswith('__') or k.startswith('#'))]
                total = len(var_keys)
                for i, key in enumerate(var_keys):
                    try:
                        result[key] = self._process_value(data[key], is_root=True)
                    except Exception as e:
                        print(f"Error processing variable '{key}': {e}", file=sys.stderr)
                        result[key] = {'_type': 'error', 'error': str(e)}
                    _report_var_progress(i + 1, total)

            if progress_callback:
                progress_callback(95, 'generating_preview')

            return {
                'success': True,
                'version': version,
                'file_path': file_path,
                'data': result
            }
        except MatParseError as e:
            return {
                'success': False,
                'error': e.message,
                'code': e.code,
                'file_path': file_path
            }
        except Exception as e:
            import traceback
            print(f"Error in parse_file: {e}", file=sys.stderr)
            traceback.print_exc(file=sys.stderr)
            return {
                'success': False,
                'error': str(e),
                'file_path': file_path
            }

    def load_slice(self, file_path: str, variable_name: str,
                   axis: int, index: int) -> Dict[str, Any]:
        try:
            # Response-level cache: revisiting a slice must not redo the
            # slice + statistics + base64 encode. Hit = dict lookup.
            stat = self._stat_key(file_path)
            resp_key = (stat + (variable_name, axis, index)) if stat else None
            if resp_key is not None:
                with self._cache_lock:
                    if resp_key in self._slice_resp_cache:
                        self._slice_resp_cache.move_to_end(resp_key)
                        return self._slice_resp_cache[resp_key]

            value = self._load_variable_for_slice(file_path, variable_name)

            if value is None:
                raise ValueError(f"Variable '{variable_name}' not found")

            if not isinstance(value, np.ndarray) or value.ndim < 3:
                raise ValueError("Variable must be at least 3D array")

            if axis >= value.ndim:
                raise ValueError(f"Axis {axis} out of bounds for {value.ndim}D array")

            if index < 0 or index >= value.shape[axis]:
                raise ValueError(f"Index {index} out of bounds for axis {axis} (size {value.shape[axis]})")

            slices = [slice(None)] * value.ndim
            slices[axis] = index
            slice_data = value[tuple(slices)]

            if slice_data.ndim > 2:
                # Flatten all leading axes into rows (row-major) and keep the
                # last axis as columns. The old code dropped a second axis by
                # index, which both discarded data and raised a reshape error
                # for most 4D+ inputs (any axis except the last one).
                rows = int(np.prod(slice_data.shape[:-1]))
                slice_data = slice_data.reshape(rows, slice_data.shape[-1])

            if slice_data.ndim < 2:
                slice_data = slice_data.reshape(slice_data.shape[0], -1)

            is_complex_slice = np.iscomplexobj(slice_data)
            if is_complex_slice:
                # Transfer interleaved [re, im] float32 pairs so the webview
                # can derive magnitude / phase / real / imag views locally.
                # Sending only np.abs() made the phase/real/imag view modes
                # show wrong (magnitude) data.
                inter = np.empty(slice_data.size * 2, dtype=np.float32)
                inter[0::2] = slice_data.real.ravel()
                inter[1::2] = slice_data.imag.ravel()
                raw_bytes = inter.tobytes()
                stats_source = np.abs(slice_data)
            else:
                raw_bytes = np.ascontiguousarray(slice_data, dtype=np.float32).tobytes()
                stats_source = slice_data

            encoded = base64.b64encode(raw_bytes).decode('ascii')

            result_data: Dict[str, Any] = {
                '_type': 'slice',
                'shape': list(slice_data.shape),
                'dtype': str(slice_data.dtype),
                'axis': axis,
                'index': index,
                'encoded_data': encoded,
                'statistics': self._get_stats(stats_source)
            }
            if is_complex_slice:
                result_data['complex'] = True
                result_data['note'] = ('Interleaved real/imag float32 pairs; '
                                       'webview derives magnitude/phase/real/imag views')

            response = {
                'success': True,
                'variable_name': variable_name,
                'data': result_data
            }

            if resp_key is not None:
                with self._cache_lock:
                    # A concurrent worker may have inserted the same key
                    # while we were building our response — reuse theirs.
                    existing = self._slice_resp_cache.get(resp_key)
                    if existing is not None:
                        self._slice_resp_cache.move_to_end(resp_key)
                        return existing
                    self._slice_resp_cache[resp_key] = response
                    self._slice_resp_bytes += len(encoded)
                    while (len(self._slice_resp_cache) > self.SLICE_RESPONSE_CACHE_MAX_ENTRIES
                            or self._slice_resp_bytes > self.SLICE_RESPONSE_CACHE_MAX_BYTES) \
                            and len(self._slice_resp_cache) > 1:
                        _, evicted = self._slice_resp_cache.popitem(last=False)
                        ev = evicted.get('data') or {}
                        enc = ev.get('encoded_data')
                        if enc:
                            self._slice_resp_bytes -= len(enc)

            return response
        except MatParseError as e:
            return {
                'success': False,
                'error': e.message,
                'code': e.code,
                'variable_name': variable_name
            }
        except Exception as e:
            return {
                'success': False,
                'error': str(e),
                'variable_name': variable_name
            }

    def export_hdf5(self, src_path: str, variable_name: str, dest_path: str) -> Dict[str, Any]:
        try:
            version = self._detect_version(src_path)
            value = None

            if version == 'v7.3':
                try:
                    import mat73
                    data = mat73.loadmat(src_path, only_include=variable_name, use_attrdict=True)
                    value = data.get(variable_name)
                except ImportError:
                    with h5py.File(src_path, 'r') as f:
                        if variable_name not in f:
                            raise ValueError(f"Variable '{variable_name}' not found")
                        ds = f[variable_name]
                        if isinstance(ds, h5py.Dataset):
                            value = ds[()]
                        else:
                            raise ValueError(f"Variable '{variable_name}' is not a dataset")
            else:
                data = scipy.io.loadmat(src_path, variable_names=[variable_name],
                                       simplify_cells=True, struct_as_record=False,
                                       squeeze_me=True)
                value = data.get(variable_name)

            if value is None:
                raise ValueError(f"Variable '{variable_name}' not found")

            if not isinstance(value, np.ndarray):
                value = np.array(value)

            with h5py.File(dest_path, 'w') as f:
                f.create_dataset(variable_name, data=value, compression='gzip', compression_opts=4)

            return {
                'success': True,
                'variable_name': variable_name,
                'dest_path': dest_path
            }
        except MatParseError as e:
            return {
                'success': False,
                'error': e.message,
                'code': e.code
            }
        except Exception as e:
            return {
                'success': False,
                'error': str(e)
            }

    def export_xlsx(self, src_path: str, variable_name: str, dest_path: str) -> Dict[str, Any]:
        try:
            try:
                import openpyxl
            except ImportError:
                return {
                    'success': False,
                    'error': 'openpyxl is not installed. Install it with: pip install openpyxl',
                    'code': 'DEPENDENCY_MISSING'
                }

            version = self._detect_version(src_path)
            value = None

            if version == 'v7.3':
                try:
                    import mat73
                    data = mat73.loadmat(src_path, only_include=variable_name, use_attrdict=True)
                    value = data.get(variable_name)
                except ImportError:
                    with h5py.File(src_path, 'r') as f:
                        if variable_name not in f:
                            raise ValueError(f"Variable '{variable_name}' not found")
                        ds = f[variable_name]
                        if isinstance(ds, h5py.Dataset):
                            value = ds[()]
                        else:
                            raise ValueError(f"Variable '{variable_name}' is not a dataset")
            else:
                data = scipy.io.loadmat(src_path, variable_names=[variable_name],
                                       simplify_cells=True, struct_as_record=False,
                                       squeeze_me=True)
                value = data.get(variable_name)

            if value is None:
                raise ValueError(f"Variable '{variable_name}' not found")

            if not isinstance(value, np.ndarray):
                value = np.array(value)

            # Excel sheet limits. Check up front: openpyxl in-memory cells
            # cost ~1KB each, so a 100M-element array would OOM the daemon
            # before the limit error ever surfaced.
            MAX_ROWS = 1_048_576
            MAX_COLS = 16_384

            def _cell_value(v):
                # openpyxl cannot serialize complex values or write NaN/Inf
                # as valid XML — map them to strings.
                if isinstance(v, complex) or np.iscomplexobj(v):
                    return str(v)
                if isinstance(v, (bool, np.bool_)):
                    return bool(v)
                if isinstance(v, (float, np.floating)):
                    f = float(v)
                    if f != f:
                        return 'NaN'
                    if f == float('inf'):
                        return 'Inf'
                    if f == float('-inf'):
                        return '-Inf'
                    return f
                if isinstance(v, (int, np.integer)):
                    return int(v)
                return str(v)

            # write_only mode streams rows to disk instead of holding every
            # cell object in memory — essential for large exports.
            wb = openpyxl.Workbook(write_only=True)
            ws = wb.create_sheet(variable_name[:31])

            if value.ndim == 1:
                if value.size > MAX_ROWS:
                    raise ValueError(
                        f"Array too large for xlsx: {value.size} values (max {MAX_ROWS} rows)")
                for v in value:
                    ws.append([_cell_value(v)])
            elif value.ndim == 2:
                rows, cols = value.shape
                if rows > MAX_ROWS or cols > MAX_COLS:
                    raise ValueError(
                        f"Array too large for xlsx: {rows}x{cols} (max {MAX_ROWS}x{MAX_COLS})")
                for row in value:
                    ws.append([_cell_value(v) for v in row])
            else:
                flat = value.flatten()
                n = min(flat.size, MAX_ROWS - 1)
                ws.append([f"Flattened {value.shape} array (showing first {n})"])
                for v in flat[:n]:
                    ws.append([_cell_value(v)])

            wb.save(dest_path)

            return {
                'success': True,
                'variable_name': variable_name,
                'dest_path': dest_path
            }
        except MatParseError as e:
            return {
                'success': False,
                'error': e.message,
                'code': e.code
            }
        except Exception as e:
            return {
                'success': False,
                'error': str(e)
            }

    def _fill_none_from_hdf5(self, result: Dict[str, Any], h5file: h5py.File) -> None:
        for key in list(result.keys()):
            val = result[key]
            if val is None and key in h5file:
                try:
                    item = h5file[key]
                    if isinstance(item, h5py.Dataset):
                        result[key] = self._process_hdf5_dataset(item)
                    elif isinstance(item, h5py.Group):
                        result[key] = self._process_hdf5_group(item)
                except Exception as e:
                    print(f"Error filling None for '{key}' via h5py: {e}", file=sys.stderr)
                    result[key] = {'_type': 'error', 'error': str(e)}
            elif isinstance(val, dict) and val.get('_type') == 'struct' and key in h5file:
                try:
                    item = h5file[key]
                    if isinstance(item, h5py.Group):
                        self._fill_none_in_struct(val, item)
                except Exception:
                    pass

    def _fill_none_in_struct(self, struct: Dict[str, Any], h5group: h5py.Group) -> None:
        for key in list(struct.keys()):
            if key == '_type':
                continue
            val = struct[key]
            if val is None and key in h5group:
                try:
                    item = h5group[key]
                    if isinstance(item, h5py.Dataset):
                        struct[key] = self._process_hdf5_dataset(item)
                    elif isinstance(item, h5py.Group):
                        struct[key] = self._process_hdf5_group(item)
                except Exception as e:
                    print(f"Error filling None for struct field '{key}': {e}", file=sys.stderr)
                    struct[key] = {'_type': 'error', 'error': str(e)}
            elif isinstance(val, dict) and val.get('_type') == 'struct' and key in h5group:
                try:
                    item = h5group[key]
                    if isinstance(item, h5py.Group):
                        self._fill_none_in_struct(val, item)
                except Exception:
                    pass

    def _process_hdf5_dataset(self, item: h5py.Dataset) -> Dict[str, Any]:
        result = {
            '_type': 'ndarray',
            'shape': list(item.shape),
            'dtype': str(item.dtype),
            'size': int(item.size)
        }

        # Read the data early so we can convert compound complex dtypes.
        data = np.array(item)

        # HDF5 stores complex numbers as compound dtype
        # [('real', '<f8'), ('imag', '<f8')]. Convert to complex128
        # so the rest of the pipeline handles them correctly.
        if data.dtype.names and set(data.dtype.names) == {'real', 'imag'}:
            real_part = data['real']
            imag_part = data['imag']
            data = real_part + 1j * imag_part
            result['dtype'] = 'complex128'
            result['complex'] = True

        if np.iscomplexobj(data):
            result['complex'] = True

        if item.size > self.MAX_ARRAY_ELEMENTS:
            result['data'] = None
            result['error'] = 'Array exceeds maximum size limit'
            result['statistics'] = None
            return result

        # Apply complex-specific preview threshold
        is_complex = np.iscomplexobj(data)
        if is_complex:
            preview_limit = min(self.max_preview_size, 10000)
        else:
            preview_limit = self.max_preview_size

        if item.size > preview_limit:
            result['data'] = None
            result['statistics'] = self._get_stats(data)
        else:
            if is_complex:
                result['complex'] = True
                result['data'] = self._convert_complex_array(data)
            else:
                result['data'] = self._convert_array(data)
            result['statistics'] = self._get_stats(data)

        return result

    def _process_hdf5_group(self, item: h5py.Group) -> Dict[str, Any]:
        result = {'_type': 'struct'}
        for key in item.keys():
            child = item[key]
            if isinstance(child, h5py.Dataset):
                result[key] = self._process_hdf5_dataset(child)
            elif isinstance(child, h5py.Group):
                result[key] = self._process_hdf5_group(child)
        return result

    def _process_value(self, value: Any, is_root: bool = False,
                      force_load: bool = False) -> Any:
        if value is None:
            return None
        # MATLAB sparse matrices arrive as scipy.sparse objects. Without
        # this branch they fall through to `str(value)`, producing a
        # multi-megabyte repr string that bloats the JSON response and
        # breaks the webview. Sparse data is serialized as metadata only;
        # the underlying values are NOT inlined (too large for typical
        # GROG/NUFFT operators which can have millions of nonzeros).
        if _HAS_SCIPY_SPARSE and sp.issparse(value):
            return self._process_sparse(value)
        if isinstance(value, np.ndarray):
            return self._process_array(value, force_load)
        elif isinstance(value, (np.integer,)):
            return int(value)
        elif isinstance(value, (np.floating,)):
            val = float(value)
            if np.isnan(val):
                return "NaN"
            elif np.isinf(val):
                return "Inf" if val > 0 else "-Inf"
            return val
        elif isinstance(value, (complex, np.complexfloating)):
            real_val = float(value.real)
            imag_val = float(value.imag)
            return {
                'real': "NaN" if np.isnan(real_val) else ("Inf" if np.isinf(real_val) and real_val > 0 else ("-Inf" if np.isinf(real_val) else real_val)),
                'imag': "NaN" if np.isnan(imag_val) else ("Inf" if np.isinf(imag_val) and imag_val > 0 else ("-Inf" if np.isinf(imag_val) else imag_val)),
                '_type': 'complex'
            }
        elif isinstance(value, np.bool_):
            return bool(value)
        elif isinstance(value, bytes):
            try:
                return value.decode('utf-8')
            except UnicodeDecodeError:
                return value.decode('latin-1', errors='replace')
        elif isinstance(value, dict):
            return {
                '_type': 'struct',
                **{k: self._process_value(v, is_root=False, force_load=force_load)
                   for k, v in value.items() if k != '_type'}
            }
        elif isinstance(value, (list, tuple)):
            # mat73 sometimes returns MATLAB cell arrays as plain Python
            # lists (not object ndarrays). Wrap as a 'cell' so the TS side
            # recognizes the type and can render indexable elements.
            return {
                '_type': 'cell',
                'shape': [len(value)],
                'size': len(value),
                'dtype': 'cell',
                'data': [self._process_value(v, is_root=False, force_load=force_load)
                         for v in value]
            }
        elif hasattr(value, '_fieldnames'):
            result = {'_type': 'struct'}
            for field in value._fieldnames:
                result[field] = self._process_value(
                    getattr(value, field),
                    is_root=False,
                    force_load=force_load
                )
            return result
        elif isinstance(value, float):
            if np.isnan(value):
                return "NaN"
            elif np.isinf(value):
                return "Inf" if value > 0 else "-Inf"
            return value
        elif isinstance(value, int):
            return value
        elif isinstance(value, str):
            return value
        else:
            return str(value)

    def _process_array(self, arr: np.ndarray, force_load: bool = False) -> Dict[str, Any]:
        # 0D arrays (scalars after squeeze_me=True) e.g. shape=() from
        # MATLAB 1x1 matrices. Normalize to shape=[1] so the webview can
        # render them properly (shape=[] causes display issues).
        if arr.ndim == 0:
            arr = arr.reshape(1)

        # MATLAB cell arrays arrive as object-dtype ndarrays. They cannot be
        # treated as numeric arrays (arr.tolist() would yield nested Python
        # objects, not numbers), so we serialize them as a dedicated 'cell'
        # type whose elements are recursively processed. This keeps the
        # tree/webview rendering consistent: a cell shows up as an indexable
        # node {1,2,...} rather than being mislabeled as a struct.
        if arr.dtype == object:
            return self._process_cell_array(arr)

        result = {
            '_type': 'ndarray',
            'shape': list(arr.shape),
            'dtype': str(arr.dtype),
            'size': int(arr.size)
        }

        if arr.size > self.MAX_ARRAY_ELEMENTS:
            result['data'] = None
            result['error'] = 'Array exceeds maximum size limit'
            result['statistics'] = None
            return result

        # Complex arrays are ~10x more expensive in JSON than real arrays
        # (each element becomes {real, imag, _type} ≈ 80 bytes vs ~8 bytes
        # for a real float). Use a tighter preview threshold for complex
        # arrays so a 107K-element complex64 (which is <1M real threshold)
        # does not blow up the JSON to tens of megabytes.
        is_complex = np.iscomplexobj(arr)
        if is_complex:
            preview_limit = min(self.max_preview_size, 10000)
        else:
            preview_limit = self.max_preview_size

        should_load = force_load or arr.size <= preview_limit

        if should_load:
            if is_complex:
                result['complex'] = True
                complex_data = self._convert_complex_array(arr)
                if complex_data is None:
                    result['data'] = None
                    result['error'] = 'Complex array exceeds preview limit'
                else:
                    result['data'] = complex_data
            else:
                result['data'] = self._convert_array(arr)
            result['statistics'] = self._get_stats(arr)
        else:
            result['data'] = None
            result['statistics'] = self._get_stats(arr)

        return result

    def _process_cell_array(self, arr: np.ndarray) -> Dict[str, Any]:
        """Serialize a MATLAB cell array (object-dtype ndarray).

        Cell arrays are returned as ``{_type: 'cell', shape, size, data}``
        where ``data`` is a flat list of recursively-processed elements in
        row-major order. We do not preserve the nested shape in ``data``
        because the tree view indexes by position; ``shape`` is kept so the
        UI can display the original dimensions.
        """
        size = int(arr.size)
        result: Dict[str, Any] = {
            '_type': 'cell',
            'shape': list(arr.shape),
            'size': size,
            'dtype': 'cell',
        }
        if size > self.MAX_ARRAY_ELEMENTS:
            result['data'] = None
            result['error'] = 'Cell array exceeds maximum size limit'
            return result
        # Flatten in row-major order; each element is recursively processed
        # so nested structs/ndarrays/cells get their own _type marker.
        flat = arr.flatten()
        result['data'] = [self._process_value(v) for v in flat]
        return result

    def _process_sparse(self, mat: Any) -> Dict[str, Any]:
        """Serialize a scipy.sparse matrix as metadata + optional small preview.

        Sparse matrices (e.g. GROG/NUFFT gridding operators) can have
        millions of nonzeros and must NOT be inlined as JSON. We serialize
        the shape, dtype, nnz, and format, and compute statistics over the
        nonzero values. For small sparse matrices (nnz <= 10000) we also
        inline COO triplets so the value can be round-tripped on save.
        """
        shape = list(mat.shape)
        dtype = str(mat.dtype)
        nnz = int(mat.nnz)
        fmt = mat.format if hasattr(mat, 'format') and mat.format else 'sparse'

        result: Dict[str, Any] = {
            '_type': 'sparse',
            'shape': shape,
            'dtype': dtype,
            'size': int(mat.size),
            'nnz': nnz,
            'format': fmt,
            'sparsity': 1.0 - (nnz / mat.size) if mat.size else 1.0,
        }

        # Statistics over nonzero values only.
        if nnz > 0:
            try:
                vals = mat.data
                result['statistics'] = self._get_stats(np.asarray(vals))
            except Exception as e:
                result['statistics'] = None
                result['error'] = f'stats error: {e}'
        else:
            result['statistics'] = None

        # Small sparse matrices: inline COO triplets so they can be
        # rebuilt on save. Large ones: data=None (lazy; cannot save).
        if nnz <= 10000 and mat.size <= 100000:
            coo = mat.tocoo()
            result['data'] = {
                'row': coo.row.tolist(),
                'col': coo.col.tolist(),
                'val': self._replace_nan_inf(coo.data.tolist())
                                   if np.issubdtype(coo.data.dtype, np.floating)
                                   else coo.data.tolist(),
            }
        else:
            result['data'] = None
            result['note'] = ('Sparse matrix too large to inline. '
                              'Use MATLAB/scipy to access full data.')

        return result

    def _convert_array(self, arr: np.ndarray) -> Any:
        if arr.size == 0:
            return []
        if not np.issubdtype(arr.dtype, np.floating):
            return arr.tolist()
        # Fast path: tolist() is a fast C-level conversion. The recursive
        # NaN/Inf replacement below is pure Python and costs ~1µs/element,
        # so only pay it when special values are actually present.
        if not np.isnan(arr).any() and not np.isinf(arr).any():
            return arr.tolist()
        data = arr.tolist()
        return self._replace_nan_inf(data)

    def _replace_nan_inf(self, data: Any) -> Any:
        if isinstance(data, list):
            return [self._replace_nan_inf(item) for item in data]
        elif isinstance(data, float):
            if np.isnan(data):
                return "NaN"
            elif np.isinf(data):
                return "Inf" if data > 0 else "-Inf"
        return data

    def _convert_complex_array(self, arr: np.ndarray) -> Any:
        if arr.size > 1000000:
            return None

        def _safe_component(val: float) -> Any:
            if np.isnan(val):
                return "NaN"
            elif np.isinf(val):
                return "Inf" if val > 0 else "-Inf"
            return val

        def convert_recursive(arr_slice):
            if arr_slice.ndim == 0:
                real_val = float(arr_slice.real)
                imag_val = float(arr_slice.imag)
                return {
                    'real': _safe_component(real_val),
                    'imag': _safe_component(imag_val),
                    '_type': 'complex'
                }
            elif arr_slice.ndim == 1:
                return [
                    {
                        'real': _safe_component(float(x.real)),
                        'imag': _safe_component(float(x.imag)),
                        '_type': 'complex'
                    }
                    for x in arr_slice
                ]
            else:
                return [convert_recursive(sub_arr) for sub_arr in arr_slice]

        return convert_recursive(arr)

    def _safe_float(self, val: Any) -> Optional[float]:
        if val is None:
            return None
        try:
            f = float(val)
            if np.isnan(f) or np.isinf(f):
                return None
            return f
        except (ValueError, TypeError):
            return None

    def _get_stats(self, arr: Any) -> Dict[str, Any]:
        try:
            if isinstance(arr, h5py.Dataset):
                return self._get_hdf5_stats(arr)

            if not isinstance(arr, np.ndarray):
                return {'min': None, 'max': None, 'mean': None, 'std': None}

            if not np.issubdtype(arr.dtype, np.number):
                return {'min': None, 'max': None, 'mean': None, 'std': None, 'note': 'Non-numeric array'}

            if arr.size == 0:
                return {'min': None, 'max': None, 'mean': None, 'std': None}

            # For very large arrays, computing exact nanpercentile / nanstd on
            # the full array is O(n) with large constants and can block the
            # daemon for seconds. Fall back to a deterministic random sample
            # (1M elements) which gives statistically equivalent estimates at
            # a fraction of the cost. memory_mb stays exact (it's just nbytes).
            SAMPLE_THRESHOLD = 10_000_000
            if arr.size > SAMPLE_THRESHOLD:
                return self._estimate_stats_from_sample(arr)

            # nanpercentile is by far the slowest stat (it sorts/partitions).
            # For big slices use a deterministic strided subsample — the
            # percentile estimates stay stable while cutting this pass ~25x.
            PERCENTILE_SAMPLE_ELEMENTS = 500_000
            p_arr = arr
            if arr.size > PERCENTILE_SAMPLE_ELEMENTS:
                flat = arr.ravel()
                step = max(1, flat.size // PERCENTILE_SAMPLE_ELEMENTS)
                p_arr = flat[::step]

            stats: Dict[str, Any] = {}

            if np.iscomplexobj(arr):
                abs_arr = np.abs(arr)
                stats['min'] = self._safe_float(np.nanmin(abs_arr))
                stats['max'] = self._safe_float(np.nanmax(abs_arr))
                stats['mean'] = self._safe_float(np.nanmean(abs_arr))
                stats['std'] = self._safe_float(np.nanstd(abs_arr))
                try:
                    percentiles = np.nanpercentile(np.abs(p_arr), [5, 25, 50, 75, 95])
                    stats['percentiles'] = {
                        'p5': self._safe_float(percentiles[0]),
                        'p25': self._safe_float(percentiles[1]),
                        'p50': self._safe_float(percentiles[2]),
                        'p75': self._safe_float(percentiles[3]),
                        'p95': self._safe_float(percentiles[4])
                    }
                except Exception:
                    stats['percentiles'] = None
                stats['nan_count'] = int(np.isnan(arr).sum())
                stats['inf_count'] = int(np.isinf(arr).sum())
            else:
                stats['min'] = self._safe_float(np.nanmin(arr))
                stats['max'] = self._safe_float(np.nanmax(arr))
                stats['mean'] = self._safe_float(np.nanmean(arr))
                stats['std'] = self._safe_float(np.nanstd(arr))

            if np.issubdtype(arr.dtype, np.floating):
                try:
                    percentiles = np.nanpercentile(p_arr, [5, 25, 50, 75, 95])
                    stats['percentiles'] = {
                        'p5': self._safe_float(percentiles[0]),
                        'p25': self._safe_float(percentiles[1]),
                        'p50': self._safe_float(percentiles[2]),
                        'p75': self._safe_float(percentiles[3]),
                        'p95': self._safe_float(percentiles[4])
                    }
                except Exception:
                    stats['percentiles'] = None
                stats['nan_count'] = int(np.isnan(arr).sum())
                stats['inf_count'] = int(np.isinf(arr).sum())
            else:
                try:
                    percentiles = np.percentile(p_arr, [5, 25, 50, 75, 95])
                    stats['percentiles'] = {
                        'p5': self._safe_float(percentiles[0]),
                        'p25': self._safe_float(percentiles[1]),
                        'p50': self._safe_float(percentiles[2]),
                        'p75': self._safe_float(percentiles[3]),
                        'p95': self._safe_float(percentiles[4])
                    }
                except Exception:
                    stats['percentiles'] = None
                stats['nan_count'] = 0
                stats['inf_count'] = 0

            # Use (size - count_nonzero) instead of count_nonzero(arr == 0)
            # to avoid materializing a temporary boolean array the same size
            # as arr. count_nonzero works directly on the original buffer.
            stats['sparsity'] = float((arr.size - np.count_nonzero(arr)) / arr.size)
            stats['memory_mb'] = float(arr.nbytes / 1e6)

            return stats
        except Exception as e:
            return {'min': None, 'max': None, 'mean': None, 'std': None, 'error': str(e)}

    def _estimate_stats_from_sample(self, arr: np.ndarray, max_sample: int = 1_000_000) -> Dict[str, Any]:
        """Estimate statistics from a deterministic random sample for arrays
        larger than 10M elements. Uses a fixed seed for reproducibility so
        repeated views of the same file yield stable numbers."""
        try:
            flat = arr.ravel()
            if flat.size <= max_sample:
                sample = flat
            else:
                rng = np.random.default_rng(42)
                indices = rng.choice(flat.size, size=max_sample, replace=False)
                sample = flat[indices]

            stats: Dict[str, Any] = {}

            if np.iscomplexobj(sample):
                abs_sample = np.abs(sample)
                stats['min'] = self._safe_float(np.nanmin(abs_sample))
                stats['max'] = self._safe_float(np.nanmax(abs_sample))
                stats['mean'] = self._safe_float(np.nanmean(abs_sample))
                stats['std'] = self._safe_float(np.nanstd(abs_sample))
            else:
                stats['min'] = self._safe_float(np.nanmin(sample))
                stats['max'] = self._safe_float(np.nanmax(sample))
                stats['mean'] = self._safe_float(np.nanmean(sample))
                stats['std'] = self._safe_float(np.nanstd(sample))

            if np.issubdtype(sample.dtype, np.floating):
                try:
                    percentiles = np.nanpercentile(sample, [5, 25, 50, 75, 95])
                    stats['percentiles'] = {
                        'p5': self._safe_float(percentiles[0]),
                        'p25': self._safe_float(percentiles[1]),
                        'p50': self._safe_float(percentiles[2]),
                        'p75': self._safe_float(percentiles[3]),
                        'p95': self._safe_float(percentiles[4])
                    }
                except Exception:
                    stats['percentiles'] = None
                stats['nan_count'] = int(np.isnan(sample).sum())
                stats['inf_count'] = int(np.isinf(sample).sum())
            else:
                stats['nan_count'] = 0
                stats['inf_count'] = 0

            stats['sparsity'] = float((sample.size - np.count_nonzero(sample)) / sample.size)
            # memory_mb is exact (nbytes), not estimated from sample.
            stats['memory_mb'] = float(arr.nbytes / 1e6)
            stats['note'] = 'Estimated from sample'
            return stats
        except Exception as e:
            return {'min': None, 'max': None, 'mean': None, 'std': None, 'error': str(e)}

    def _get_hdf5_stats(self, item: h5py.Dataset, max_sample: int = 100000) -> Dict[str, Any]:
        try:
            if not np.issubdtype(item.dtype, np.number):
                return {'min': None, 'max': None, 'mean': None, 'std': None, 'note': 'Non-numeric array'}

            stats: Dict[str, Any] = {}
            stats['memory_mb'] = float(int(item.size) * item.dtype.itemsize / 1e6)

            if item.size <= max_sample:
                data = item[()]
                return self._get_stats(data)

            slices = [slice(None, None, max(1, s // max_sample)) for s in item.shape]
            sample = item[tuple(slices)]

            if np.iscomplexobj(sample):
                abs_sample = np.abs(sample)
                stats['min'] = self._safe_float(np.nanmin(abs_sample))
                stats['max'] = self._safe_float(np.nanmax(abs_sample))
                stats['mean'] = self._safe_float(np.nanmean(abs_sample))
                stats['std'] = self._safe_float(np.nanstd(abs_sample))
            else:
                stats['min'] = self._safe_float(np.nanmin(sample))
                stats['max'] = self._safe_float(np.nanmax(sample))
                stats['mean'] = self._safe_float(np.nanmean(sample))
                stats['std'] = self._safe_float(np.nanstd(sample))

            if np.issubdtype(sample.dtype, np.floating):
                try:
                    percentiles = np.nanpercentile(sample, [5, 25, 50, 75, 95])
                    stats['percentiles'] = {
                        'p5': self._safe_float(percentiles[0]),
                        'p25': self._safe_float(percentiles[1]),
                        'p50': self._safe_float(percentiles[2]),
                        'p75': self._safe_float(percentiles[3]),
                        'p95': self._safe_float(percentiles[4])
                    }
                except Exception:
                    stats['percentiles'] = None
                stats['nan_count'] = int(np.isnan(sample).sum())
                stats['inf_count'] = int(np.isinf(sample).sum())
            else:
                try:
                    percentiles = np.percentile(sample, [5, 25, 50, 75, 95])
                    stats['percentiles'] = {
                        'p5': self._safe_float(percentiles[0]),
                        'p25': self._safe_float(percentiles[1]),
                        'p50': self._safe_float(percentiles[2]),
                        'p75': self._safe_float(percentiles[3]),
                        'p95': self._safe_float(percentiles[4])
                    }
                except Exception:
                    stats['percentiles'] = None
                stats['nan_count'] = 0
                stats['inf_count'] = 0

            stats['sparsity'] = float(np.count_nonzero(sample == 0) / sample.size)
            stats['note'] = 'Estimated from sample'

            return stats
        except Exception as e:
            return {'min': None, 'max': None, 'mean': None, 'std': None, 'error': str(e)}

    def compare_files(self, path1: str, path2: str) -> Dict[str, Any]:
        try:
            import os
            if not os.path.isfile(path1):
                raise MatParseError('FILE_NOT_FOUND', f'File not found: {path1}')
            if not os.path.isfile(path2):
                raise MatParseError('FILE_NOT_FOUND', f'File not found: {path2}')

            data1 = self._load_variable_info(path1)
            data2 = self._load_variable_info(path2)

            names1 = set(data1.keys())
            names2 = set(data2.keys())

            deleted = sorted(names1 - names2)
            added = sorted(names2 - names1)
            common = sorted(names1 & names2)

            modified: list = []
            unchanged: list = []

            for name in common:
                v1 = data1[name]
                v2 = data2[name]
                t1 = v1.get('_type', '')
                t2 = v2.get('_type', '')
                if t1 != t2:
                    modified.append(name)
                    continue
                if t1 == 'ndarray':
                    s1 = v1.get('shape', [])
                    s2 = v2.get('shape', [])
                    d1 = v1.get('dtype', '')
                    d2 = v2.get('dtype', '')
                    if s1 != s2 or d1 != d2:
                        modified.append(name)
                        continue
                    arr1 = v1.get('_raw_array')
                    arr2 = v2.get('_raw_array')
                    if arr1 is not None and arr2 is not None:
                        if np.array_equal(arr1, arr2):
                            unchanged.append(name)
                        else:
                            modified.append(name)
                    else:
                        modified.append(name)
                else:
                    modified.append(name)

            diff_details: Dict[str, Any] = {}
            for name in modified:
                v1 = data1.get(name, {})
                v2 = data2.get(name, {})
                t1 = v1.get('_type', '')
                t2 = v2.get('_type', '')
                if t1 == 'ndarray' and t2 == 'ndarray':
                    arr1 = v1.get('_raw_array')
                    arr2 = v2.get('_raw_array')
                    if arr1 is not None and arr2 is not None and arr1.shape == arr2.shape:
                        diff_arr = arr2.astype(np.float64) - arr1.astype(np.float64)
                        diff_details[name] = {
                            'shape': list(arr1.shape),
                            'dtype1': v1.get('dtype', ''),
                            'dtype2': v2.get('dtype', ''),
                            'diff_min': self._safe_float(np.nanmin(diff_arr)),
                            'diff_max': self._safe_float(np.nanmax(diff_arr)),
                            'diff_mean': self._safe_float(np.nanmean(diff_arr)),
                            'diff_std': self._safe_float(np.nanstd(diff_arr)),
                            'diff_abs_mean': self._safe_float(np.nanmean(np.abs(diff_arr))),
                            'diff_encoded_data': None,
                            'diff_shape': list(diff_arr.shape)
                        }
                        if diff_arr.size <= self.max_preview_size:
                            raw_bytes = np.ascontiguousarray(diff_arr, dtype=np.float32).tobytes()
                            diff_details[name]['diff_encoded_data'] = base64.b64encode(raw_bytes).decode('ascii')
                            diff_details[name]['diff_dtype'] = 'float32'
                    else:
                        diff_details[name] = {
                            'shape1': v1.get('shape', []),
                            'shape2': v2.get('shape', []),
                            'dtype1': v1.get('dtype', ''),
                            'dtype2': v2.get('dtype', ''),
                            'note': 'Shape or dtype mismatch, diff not computed'
                        }
                else:
                    diff_details[name] = {
                        'type1': t1,
                        'type2': t2,
                        'note': 'Type mismatch, diff not computed'
                    }

            return {
                'success': True,
                'path1': path1,
                'path2': path2,
                'deleted': deleted,
                'added': added,
                'modified': modified,
                'unchanged': unchanged,
                'diff_details': diff_details
            }
        except MatParseError as e:
            return {
                'success': False,
                'error': e.message,
                'code': e.code
            }
        except Exception as e:
            import traceback
            print(f"Error in compare_files: {e}", file=sys.stderr)
            traceback.print_exc(file=sys.stderr)
            return {
                'success': False,
                'error': str(e)
            }

    def _load_variable_info(self, file_path: str) -> Dict[str, Any]:
        version = self._detect_version(file_path)
        result: Dict[str, Any] = {}

        if version == 'v7.3':
            try:
                import mat73
                data = mat73.loadmat(file_path, use_attrdict=True)
                for key in data:
                    if key.startswith('#') or key.startswith('__'):
                        continue
                    try:
                        val = data[key]
                        if isinstance(val, np.ndarray):
                            result[key] = {
                                '_type': 'ndarray',
                                'shape': list(val.shape),
                                'dtype': str(val.dtype),
                                'size': int(val.size),
                                '_raw_array': val
                            }
                        else:
                            result[key] = self._process_value(val, is_root=True)
                    except Exception as e:
                        result[key] = {'_type': 'error', 'error': str(e)}
            except ImportError:
                with h5py.File(file_path, 'r') as f:
                    for key in f.keys():
                        if key.startswith('#'):
                            continue
                        try:
                            item = f[key]
                            if isinstance(item, h5py.Dataset):
                                arr = item[()]
                                result[key] = {
                                    '_type': 'ndarray',
                                    'shape': list(arr.shape),
                                    'dtype': str(arr.dtype),
                                    'size': int(arr.size),
                                    '_raw_array': arr
                                }
                            elif isinstance(item, h5py.Group):
                                result[key] = self._process_hdf5_group(item)
                        except Exception as e:
                            result[key] = {'_type': 'error', 'error': str(e)}
        else:
            data = scipy.io.loadmat(file_path, simplify_cells=False,
                                   struct_as_record=False, squeeze_me=True)
            for key, value in data.items():
                if not key.startswith('__') and not key.startswith('#'):
                    try:
                        if isinstance(value, np.ndarray):
                            result[key] = {
                                '_type': 'ndarray',
                                'shape': list(value.shape),
                                'dtype': str(value.dtype),
                                'size': int(value.size),
                                '_raw_array': value
                            }
                        else:
                            result[key] = self._process_value(value, is_root=True)
                    except Exception as e:
                        result[key] = {'_type': 'error', 'error': str(e)}

        return result

    def save_file(self, file_path: str, data: Dict[str, Any]) -> Dict[str, Any]:
        """Save a dictionary of variables back to a MAT file.

        Converts the JSON-serialized representation (with _type tags,
        "NaN"/"Inf" strings, complex as {real, imag}) back to numpy arrays
        and writes using scipy.io.savemat in v7 (Level-5) format with
        compression. This is a format downgrade for v7.3 files but is
        functionally correct for editing common array types.
        """
        try:
            mdict = {}
            for name, value in data.items():
                mdict[name] = self._json_to_matlab(value)

            scipy.io.savemat(file_path, mdict, do_compression=True, format='5')
            print(
                'WARNING: MatrixSpy saved in v5 (Level-5) format. '
                'If the original file was v7.3 (HDF5), some data types '
                'may not be preserved. Use scipy.io.savemat with format="7.3" '
                'for lossless round-tripping of v7.3 files.',
                file=sys.stderr
            )
            return {
                'success': True,
                'file_path': file_path,
                'variable_count': len(mdict)
            }
        except Exception as e:
            return {'success': False, 'error': str(e), 'code': 'SAVE_ERROR'}

    def _json_to_matlab(self, value: Any) -> Any:
        """Reverse of _process_value: convert JSON-serialized data back to
        Python/numpy objects suitable for scipy.io.savemat."""
        if value is None:
            return None
        if isinstance(value, (int, float, str, bool)):
            return value
        if not isinstance(value, dict):
            return value

        vtype = value.get('_type')

        if vtype == 'complex':
            return self._parse_complex_scalar(value)

        if vtype == 'ndarray':
            return self._json_to_ndarray(value)

        if vtype == 'cell':
            return self._json_to_cell(value)

        if vtype == 'sparse':
            return self._json_to_sparse(value)

        if vtype == 'struct' or (vtype is None and isinstance(value, dict)):
            result = {}
            for key, val in value.items():
                if key == '_type':
                    continue
                result[key] = self._json_to_matlab(val)
            return result

        return value

    def _parse_complex_scalar(self, value: Dict[str, Any]) -> complex:
        real = self._parse_numeric(value.get('real', 0))
        imag = self._parse_numeric(value.get('imag', 0))
        return complex(real, imag)

    def _parse_numeric(self, val: Any) -> float:
        """Parse a numeric value, handling "NaN"/"Inf"/"-Inf" strings."""
        if isinstance(val, str):
            if val == 'NaN':
                return float('nan')
            elif val == 'Inf':
                return float('inf')
            elif val == '-Inf':
                return float('-inf')
            try:
                return float(val)
            except ValueError:
                return 0.0
        return float(val)

    def _json_to_cell(self, value: Dict[str, Any]) -> np.ndarray:
        """Convert a JSON-serialized cell array back to an object ndarray.

        Each element of ``data`` is recursively rebuilt via
        :meth:`_json_to_matlab`, then reshaped to the original cell shape.
        """
        data = value.get('data') or []
        shape = value.get('shape') or [len(data)]
        elements = [self._json_to_matlab(v) for v in data]
        # Build an object ndarray and reshape; scipy.io.savemat writes
        # object ndarrays as MATLAB cell arrays.
        arr = np.empty(len(elements), dtype=object)
        for i, el in enumerate(elements):
            arr[i] = el
        try:
            arr = arr.reshape(shape)
        except ValueError:
            # Shape mismatch (e.g. user edited data); keep flat.
            arr = arr.reshape(-1)
        return arr

    def _json_to_sparse(self, value: Dict[str, Any]) -> Any:
        """Rebuild a scipy.sparse matrix from its JSON serialization.

        Only small sparse matrices (nnz <= 10000) were inlined with COO
        triplets; larger ones have ``data=None`` and cannot be rebuilt —
        in that case we raise so save_file surfaces a clear error rather
        than silently writing a zero matrix.
        """
        if not _HAS_SCIPY_SPARSE:
            raise RuntimeError('scipy.sparse not available; cannot rebuild sparse matrix')

        coo_data = value.get('data')
        if not isinstance(coo_data, dict) or 'row' not in coo_data:
            raise ValueError(
                'Cannot save sparse matrix: data was not inlined '
                '(too large or lazy-loaded). Load via scipy to preserve it.'
            )

        row = np.asarray(coo_data.get('row', []), dtype=np.int64)
        col = np.asarray(coo_data.get('col', []), dtype=np.int64)
        val = self._restore_nan_inf(coo_data.get('val', []))
        dtype_str = value.get('dtype', 'float64')

        # Map dtype string back to numpy dtype.
        dtype_map = {
            'float64': np.float64, 'float32': np.float32,
            'int64': np.int64, 'int32': np.int32, 'int16': np.int16, 'int8': np.int8,
            'uint64': np.uint64, 'uint32': np.uint32,
            'uint16': np.uint16, 'uint8': np.uint8,
            'complex128': np.complex128, 'complex64': np.complex64,
        }
        dt = dtype_map.get(dtype_str, np.float64)

        shape = tuple(value.get('shape', [0, 0]))
        sm = sp.coo_matrix((np.asarray(val, dtype=dt), (row, col)), shape=shape)
        fmt = value.get('format', 'coo')
        if fmt == 'csr':
            return sm.tocsr()
        elif fmt == 'csc':
            return sm.tocsc()
        return sm

    def _json_to_ndarray(self, value: Dict[str, Any]) -> np.ndarray:
        """Convert a JSON-serialized ndarray back to a numpy array."""
        data = value.get('data')
        is_complex = value.get('complex', False)
        dtype_str = value.get('dtype', '')

        # Lazy-loaded large arrays have data=None and cannot be reconstructed.
        if data is None:
            raise ValueError(
                'Cannot save array with no data (lazy-loaded). '
                'Load the full array before saving.'
            )

        if is_complex:
            return self._json_to_complex_array(data)

        data = self._restore_nan_inf(data)
        # Rebuild with the original dtype instead of defaulting everything to
        # float64/int64/uint64: JSON numbers carry exact float32/int32/...-valued
        # doubles (they came from arr.tolist()), so narrowing back is lossless
        # and keeps saved files the same size and type as the original.
        # uint64 values above 2^53 lose precision in JSON — unavoidable there.
        dtype_map = {
            'float16': np.float16, 'float32': np.float32, 'float64': np.float64,
            'int8': np.int8, 'int16': np.int16, 'int32': np.int32, 'int64': np.int64,
            'uint8': np.uint8, 'uint16': np.uint16, 'uint32': np.uint32, 'uint64': np.uint64,
            'bool': np.bool_,
        }
        target = dtype_map.get(dtype_str)
        if target is None and dtype_str.startswith('float'):
            target = np.float64
        elif target is None and dtype_str.startswith('int'):
            target = np.int64
        elif target is None and dtype_str.startswith('uint'):
            target = np.uint64
        if target is not None:
            arr = np.array(data, dtype=target)
        else:
            arr = np.array(data)
        return arr

    def _json_to_complex_array(self, data: Any) -> np.ndarray:
        """Convert a nested list of {real, imag, _type: complex} objects
        back to a complex numpy array."""

        def convert(item):
            if isinstance(item, list):
                return [convert(x) for x in item]
            elif isinstance(item, dict) and item.get('_type') == 'complex':
                real = self._parse_numeric(item.get('real', 0))
                imag = self._parse_numeric(item.get('imag', 0))
                return complex(real, imag)
            return item

        return np.array(convert(data), dtype=np.complex128)

    def _restore_nan_inf(self, data: Any) -> Any:
        """Reverse of _replace_nan_inf: convert "NaN"/"Inf"/"-Inf" strings
        back to actual float values."""
        if isinstance(data, list):
            return [self._restore_nan_inf(item) for item in data]
        elif isinstance(data, str):
            if data == 'NaN':
                return float('nan')
            elif data == 'Inf':
                return float('inf')
            elif data == '-Inf':
                return float('-inf')
            return data
        return data

    def _stat_key(self, file_path: str) -> Optional[tuple]:
        """Identity key for cache entries: path + mtime_ns + size. Returns
        None when the file cannot be stat'd (uncacheable)."""
        import os
        try:
            st = os.stat(file_path)
            return (file_path, st.st_mtime_ns, st.st_size)
        except OSError:
            return None

    def _load_variable_for_slice(self, file_path: str, variable_name: str) -> Optional[np.ndarray]:
        """Load (and cache) the raw ndarray backing a slice request.

        Slice navigation requests the same variable many times in a row (the
        slider fires one request per index). Re-parsing the file / HDF5 tree
        per click dominated latency for big variables, so loaded variables
        are cached here keyed by (path, variable, mtime_ns, size). The cache
        is bounded in count and bytes; files modified on disk miss naturally
        via the mtime/size key parts.
        """
        stat = self._stat_key(file_path)
        cache_key = (stat + (variable_name,)) if stat else None

        if cache_key is not None:
            with self._cache_lock:
                if cache_key in self._slice_cache:
                    self._slice_cache.move_to_end(cache_key)
                    return self._slice_cache[cache_key]

        if self._detect_version(file_path) == 'v7.3':
            value = self._load_v73_variable(file_path, variable_name)
        else:
            value = self._load_v5_variable(file_path, variable_name)

        if (cache_key is not None and isinstance(value, np.ndarray)
                and value.dtype != object and value.size > 0):
            with self._cache_lock:
                existing = self._slice_cache.get(cache_key)
                if existing is not None:
                    return existing
                self._slice_cache[cache_key] = value
                self._slice_cache_bytes += int(value.nbytes)
                while (len(self._slice_cache) > self.SLICE_CACHE_MAX_ENTRIES
                        or self._slice_cache_bytes > self.SLICE_CACHE_MAX_BYTES) \
                        and self._slice_cache:
                    _, evicted = self._slice_cache.popitem(last=False)
                    self._slice_cache_bytes -= int(evicted.nbytes)

        return value

    def _load_v5_variable(self, file_path: str, variable_name: str) -> Optional[np.ndarray]:
        """Load a variable from a v5/v7 MAT file by dotted path or leaf name.

        The webview sends dotted paths for arrays nested inside structs
        (e.g. ``top.deep``). scipy.io.loadmat can only fetch top-level
        variables by name, so we load the top-level root and navigate the
        remaining parts through mat-struct objects and cell/object arrays.
        ``{N}`` segments address 1-based cell elements.
        """
        parts = variable_name.split('.')
        root_name = parts[0]
        try:
            data = scipy.io.loadmat(file_path, variable_names=[root_name],
                                    simplify_cells=False, struct_as_record=False,
                                    squeeze_me=True)
        except Exception:
            return None
        current = data.get(root_name)
        if current is None:
            return None

        for part in parts[1:]:
            m = re.match(r'^\{(\d+)\}$', part)
            if m:
                idx = int(m.group(1)) - 1
                if isinstance(current, np.ndarray) and current.dtype == object:
                    flat = current.flatten()
                    if 0 <= idx < flat.size:
                        current = flat[idx]
                        continue
                return None
            if isinstance(current, np.ndarray) and current.dtype == object:
                # Cell array: find the first element exposing this field.
                match = None
                for el in current.flatten():
                    if hasattr(el, '_fieldnames') and part in el._fieldnames:
                        match = getattr(el, part)
                        break
                if match is None:
                    return None
                current = match
            elif hasattr(current, '_fieldnames') and part in current._fieldnames:
                current = getattr(current, part)
            else:
                return None

        return current if isinstance(current, np.ndarray) else None

    def _load_v73_variable(self, file_path: str, variable_name: str) -> Optional[np.ndarray]:
        """Load a variable from a v7.3 (HDF5) MAT file by dot-path or leaf name.

        The webview sends variable names using dot-separated paths that mirror
        the variable tree (e.g. ``scalar_K1.lrImages``). HDF5 uses ``/`` as
        separator (``scalar_K1/lrImages``). This method:

        1. Tries the full HDF5 path (dot → slash conversion)
        2. Falls back to leaf-name matching across the entire h5py tree
        3. For object-dtype datasets, falls back to mat73 full-load search
        """
        import h5py

        # Convert webview dot-path to HDF5 slash-path
        hdf5_path = variable_name.replace('.', '/')
        leaf_name = variable_name.split('.')[-1]

        # Detect and strip trailing cell-index segment (e.g. "lrImages.{1}"
        # → "lrImages") so we look up the parent cell container.
        cell_index = None
        import re
        m = re.match(r'^\{(\d+)\}$', leaf_name)
        if m:
            cell_index = int(m.group(1))
            # Remove the .{N} suffix from both paths
            parts = variable_name.split('.')
            if len(parts) >= 2:
                variable_name = '.'.join(parts[:-1])
                hdf5_path = '/'.join(variable_name.split('.'))
                leaf_name = variable_name.split('.')[-1]

        # Step 1: Try direct HDF5 path access first (most precise).
        with h5py.File(file_path, 'r') as f:
            if hdf5_path in f:
                obj = f[hdf5_path]
                if isinstance(obj, h5py.Dataset) and obj.dtype != object:
                    return self._read_hdf5_dataset(obj)
                # Object dtype means this is an HDF5 reference wrapping
                # a cell array. Fall through to mat73 which can resolve it.

        # Step 2: Try mat73, first with the full nested path so nested
        # variables (e.g. 'D/fa') load only their own subtree instead of
        # falling through to a whole-tree leaf search.
        try:
            import mat73
            for include in (hdf5_path, leaf_name):
                try:
                    data = mat73.loadmat(file_path, only_include=[include],
                                         use_attrdict=True)
                except Exception:
                    continue
                value = data.get(include) if include == leaf_name else None
                if value is None:
                    value = self._find_nested(data, leaf_name)
                if value is not None:
                    arr = self._hdf5_to_ndarray(value)
                    if arr is not None:
                        return arr
        except ImportError:
            pass

        # Step 3: Search h5py tree for matching leaf name.
        with h5py.File(file_path, 'r') as f:
            matches: list = []
            exact: list = []
            def _visitor(name, obj):
                if name.split('/')[-1] == leaf_name and isinstance(obj, h5py.Dataset):
                    # Rank matches: 1) full HDF5 path equals the requested
                    # dot-path (the unambiguous one), 2) non-object dataset
                    # (actual data), 3) object references (cell wrappers).
                    if name.replace('/', '.') == variable_name:
                        exact.append(obj)
                    elif obj.dtype != object:
                        matches.insert(0, obj)
                    else:
                        matches.append(obj)
            f.visititems(_visitor)

            ordered = exact + matches
            if not ordered:
                return None

            ds = ordered[0]
            # If the best match is an object-dtype dataset (an HDF5
            # reference wrapping a cell array), fall back to mat73 which
            # can resolve references.
            if ds.dtype == object:
                return self._load_v73_via_mat73(file_path, variable_name, cell_index)

            return self._read_hdf5_dataset(ds)

    def _load_v73_via_mat73(self, file_path: str, variable_name: str,
                             cell_index: Optional[int] = None) -> Optional[np.ndarray]:
        """Load a variable via mat73 by navigating the dot-path.

        For HDF5 object-dtype datasets (cell-array wrappers), mat73 can
        resolve the internal references. We navigate the full dot-path
        (e.g. ``scalar_K1.lrImages``) through the mat73-loaded structure.
        If ``cell_index`` is provided, we extract that 1-based element
        from the resulting cell array.
        """
        import mat73
        # Load everything and navigate the dot-path.
        full = mat73.loadmat(file_path, use_attrdict=True)

        # Navigate dot-path segments through the loaded data.
        parts = variable_name.split('.')
        current = full
        for part in parts:
            if isinstance(current, dict):
                current = current.get(part)
            elif isinstance(current, np.ndarray) and current.dtype == object:
                # Object array (cell/struct) — try indexing
                if part.isdigit():
                    idx = int(part)
                    flat = current.flatten()
                    if 0 <= idx < len(flat):
                        current = flat[idx]
                    else:
                        return None
                else:
                    # Struct field access on object array
                    found = None
                    for el in current.flatten():
                        if isinstance(el, dict) and part in el:
                            found = el[part]
                            break
                    current = found
            else:
                return None

            if current is None:
                return None

        # If a cell index was specified (e.g. .{1}), extract that element.
        if cell_index is not None and isinstance(current, (list, np.ndarray)):
            idx = cell_index - 1  # 1-based to 0-based
            if isinstance(current, np.ndarray) and current.dtype == object:
                flat = current.flatten()
                if 0 <= idx < len(flat):
                    current = flat[idx]
            elif isinstance(current, list):
                if 0 <= idx < len(current):
                    current = current[idx]

        if isinstance(current, np.ndarray):
            return current
        return None

    def _find_nested(self, obj, name: str) -> Any:
        """Recursively search a mat73-loaded structure for a leaf name."""
        if isinstance(obj, np.ndarray) and obj.dtype == object:
            # Cell array or struct — check elements
            for el in obj.flatten():
                found = self._find_nested(el, name)
                if found is not None:
                    return found
        elif isinstance(obj, dict):
            if name in obj:
                val = obj[name]
                if isinstance(val, np.ndarray):
                    return val
            for k, v in obj.items():
                found = self._find_nested(v, name)
                if found is not None:
                    return found
        elif isinstance(obj, list):
            for item in obj[:20]:  # limit depth
                found = self._find_nested(item, name)
                if found is not None:
                    return found
        return None

    def _read_hdf5_dataset(self, ds) -> np.ndarray:
        """Read an HDF5 dataset, handling compound complex dtypes."""
        data = ds[()]
        # Compound dtype for complex: [('real', '<f8'), ('imag', '<f8')]
        if data.dtype.names and set(data.dtype.names) == {'real', 'imag'}:
            real = data['real']
            imag = data['imag']
            return real + 1j * imag
        return np.asarray(data)

    def _hdf5_to_ndarray(self, value) -> Optional[np.ndarray]:
        """Ensure a mat73-loaded value is a proper ndarray."""
        if isinstance(value, np.ndarray):
            return value
        return None

    def _detect_version(self, file_path: str) -> str:
        with open(file_path, 'rb') as f:
            header = f.read(128)

        if header[:8] == b'\x89HDF\r\n\x1a\n':
            return 'v7.3'

        header_str = header.decode('ascii', errors='ignore')
        if 'MATLAB 7.3 MAT-file' in header_str:
            return 'v7.3'
        elif 'MATLAB 7.0 MAT-file' in header_str:
            return 'v7'
        elif 'MATLAB 5.0 MAT-file' in header_str:
            return 'v5'
        else:
            return 'v4'


def daemon_main() -> None:
    import threading
    from concurrent.futures import ThreadPoolExecutor

    parser = HighPerfMatParser()
    stdin = sys.stdin
    stdout = sys.stdout
    stdout_lock = threading.Lock()
    # Concurrent request processing: load_file / load_slice / export / compare
    # are dispatched to a thread pool so that a long-running parse on one file
    # does not block a slice request for another. HighPerfMatParser is stateless
    # (each call opens its own file), so concurrent access is safe. stdout
    # writes are serialized by stdout_lock to keep response lines intact.
    executor = ThreadPoolExecutor(max_workers=4)

    def _respond(obj, request_id=None):
        """Send a JSON response line. Wrapped in try/except so a serialization
        failure or broken pipe never crashes the daemon loop. Thread-safe via
        stdout_lock so concurrent worker threads never interleave lines."""
        try:
            if request_id is not None:
                obj['_request_id'] = request_id
            # Compact separators: the response lines are megabytes for large
            # previews; dropping whitespace cuts payload ~10% and speeds up
            # both the dump and the webview's JSON.parse.
            line = json.dumps(obj, separators=(',', ':'), allow_nan=False) + '\n'
            with stdout_lock:
                stdout.write(line)
                stdout.flush()
        except Exception as exc:
            try:
                with stdout_lock:
                    # Keep _request_id on the fallback too: without it the
                    # host drops the line and the request hangs until its
                    # timeout instead of failing fast.
                    stdout.write(json.dumps({
                        '_request_id': request_id,
                        'success': False,
                        'error': f'Daemon response serialization failed: {exc}',
                        'code': 'SERIALIZE_ERROR'
                    }) + '\n')
                    stdout.flush()
            except Exception:
                pass

    def handle_request(request, request_id, action):
        """Process a single request. Runs in a worker thread for non-trivial
        actions. Ping/shutdown stay on the main thread for immediacy."""
        try:
            if action == 'load_file':
                req = LoadFileRequest(
                    action='load_file',
                    path=request.get('path', ''),
                    _request_id=request_id or ''
                )
                def on_progress(pct, stage):
                    _respond({'progress': pct, 'stage': stage}, request_id)
                result = parser.parse_file(req.path, progress_callback=on_progress)
                _respond(result, request_id)
            elif action == 'load_slice':
                req = LoadSliceRequest(
                    action='load_slice',
                    path=request.get('path', ''),
                    variable=request.get('variable', ''),
                    axis=request.get('axis', 0),
                    index=request.get('index', 0),
                    _request_id=request_id or ''
                )
                result = parser.load_slice(req.path, req.variable, req.axis, req.index)
                _respond(result, request_id)
            elif action == 'export_hdf5':
                src_path = request.get('path', '')
                variable = request.get('variable', '')
                dest_path = request.get('dest_path', '')
                if not src_path or not variable or not dest_path:
                    _respond({'error': 'Missing required fields: path, variable, dest_path', 'code': 'VALIDATION_ERROR'}, request_id)
                    return
                result = parser.export_hdf5(src_path, variable, dest_path)
                _respond(result, request_id)
            elif action == 'compare_files':
                path1 = request.get('path1', '')
                path2 = request.get('path2', '')
                if not path1 or not path2:
                    _respond({'success': False, 'error': 'Missing required fields: path1, path2', 'code': 'VALIDATION_ERROR'}, request_id)
                    return
                result = parser.compare_files(path1, path2)
                _respond(result, request_id)
            elif action == 'export_xlsx':
                src_path = request.get('path', '')
                variable = request.get('variable', '')
                dest_path = request.get('dest_path', '')
                if not src_path or not variable or not dest_path:
                    _respond({'error': 'Missing required fields: path, variable, dest_path', 'code': 'VALIDATION_ERROR'}, request_id)
                    return
                result = parser.export_xlsx(src_path, variable, dest_path)
                _respond(result, request_id)
            elif action == 'save_file':
                save_path = request.get('path', '')
                save_data = request.get('data', {})
                if not save_path:
                    _respond({'success': False, 'error': 'Missing required field: path', 'code': 'VALIDATION_ERROR'}, request_id)
                    return
                result = parser.save_file(save_path, save_data)
                _respond(result, request_id)
            else:
                _respond({'error': f'Unknown action: {action}', 'code': 'UNKNOWN_ACTION'}, request_id)
        except (ValueError, TypeError) as e:
            _respond({'error': str(e), 'code': 'VALIDATION_ERROR'}, request_id)
        except Exception as e:
            _respond({'error': str(e), 'code': 'INTERNAL_ERROR'}, request_id)

    # Emit a ready handshake so the host can resolve the startup promise
    # deterministically instead of waiting for arbitrary stdout data.
    _respond({'action': 'ready'})

    while True:
        line = stdin.readline()
        # Guard against unbounded buffer growth from malformed peers.
        if len(line) > 64 * 1024 * 1024:
            _respond({'error': 'Request line too long', 'code': 'REQUEST_TOO_LARGE'})
            continue
        if not line:
            break
        line = line.strip()
        if not line:
            continue

        try:
            request = json.loads(line)
        except json.JSONDecodeError:
            with stdout_lock:
                stdout.write(json.dumps({'error': 'Invalid JSON'}) + '\n')
                stdout.flush()
            continue

        request_id = request.get('_request_id')
        action = request.get('action')

        # ping and shutdown stay on the main thread for immediacy; everything
        # else is dispatched to the pool so concurrent requests don't queue.
        if action == 'ping':
            _respond({'action': 'pong'}, request_id)
        elif action == 'shutdown':
            _respond({'action': 'shutdown_ack'}, request_id)
            break
        else:
            executor.submit(handle_request, request, request_id, action)

    # Clean shutdown: wait for in-flight workers before exiting.
    executor.shutdown(wait=True)


def main() -> None:
    if '--daemon' in sys.argv:
        daemon_main()
        return

    if len(sys.argv) < 2:
        print("Usage: python high_perf_parser.py <file.mat> [--slice <name> <axis> <index>]", file=sys.stderr)
        sys.exit(1)

    file_path = sys.argv[1]

    if file_path in ('--help', '-h'):
        print("Usage: python high_perf_parser.py <file.mat> [--slice <name> <axis> <index>]", file=sys.stderr)
        sys.exit(0)

    import os
    if not os.path.isfile(file_path):
        print(json.dumps({'success': False, 'error': f'File not found: {file_path}'}))
        sys.exit(1)

    parser = HighPerfMatParser()

    if '--slice' in sys.argv:
        idx = sys.argv.index('--slice')
        if idx + 3 >= len(sys.argv):
            print(json.dumps({'success': False, 'error': 'Missing arguments for --slice: <name> <axis> <index>'}))
            sys.exit(1)
        var_name = sys.argv[idx + 1]
        try:
            axis = int(sys.argv[idx + 2])
            slice_idx = int(sys.argv[idx + 3])
        except ValueError:
            print(json.dumps({'success': False, 'error': 'Invalid axis or index: must be integers'}))
            sys.exit(1)
        result = parser.load_slice(file_path, var_name, axis, slice_idx)
    else:
        result = parser.parse_file(file_path)

    print(json.dumps(result))


if __name__ == '__main__':
    main()
