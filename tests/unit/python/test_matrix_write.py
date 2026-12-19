"""Read back actual staged exports. Never write fixtures outside tmp_path."""
import csv
from concurrent.futures import ThreadPoolExecutor
import json
import struct
import zlib

import h5py
import numpy as np
import pytest
import scipy.io as sio
import scipy.sparse as sp

import matrix_write as write


def save(src, edits, dest=None, **kwargs):
    target = dest or src
    return write.handle_write({
        'action': 'save_file', 'source_path': str(src), 'path': str(target),
        'edits': edits, 'fingerprint': write.fingerprint(src),
        'dest_fingerprint': write.fingerprint(target) if target.exists() else None,
        **kwargs,
    })


def export(src, fmt, variable='x', dest=None, **options):
    target = dest or src.with_suffix('.' + fmt)
    return write.handle_write({
        'action': 'export_data', 'format': fmt, 'path': str(src), 'variable': variable,
        'dest_path': str(target), 'fingerprint': write.fingerprint(src),
        'dest_fingerprint': write.fingerprint(target) if target.exists() else None,
        **options,
    })


def rename(old='x', new='renamed'):
    return {'op': 'rename', 'oldName': old, 'newName': new}


@pytest.mark.parametrize('compression', [True, False])
def test_mat_records_preserve_class_exact_values_and_long_fields(tmp_path, compression):
    file = tmp_path / 'values.mat'
    payload = {
        'x': np.arange(256 * 256, dtype='float32').reshape(256, 256),
        'long': {'a'*32: np.int16(3)},
        'col': np.arange(3).reshape(3, 1),
        'mask': np.eye(2, dtype=bool),
        'cube': np.ones((2, 1, 3, 4)),
        'empty': np.empty((0, 5), dtype=np.float32),
        'complex': np.array([[1+2j, 3-4j]], dtype='complex64'),
        'nan': np.nan,
        'big': np.array([[2**53+1, 2**64-1]], dtype=np.uint64),
    }
    sio.savemat(file, payload, do_compression=compression, long_field_names=True)
    expected = [('renamed' if k == 'x' else k, s, t) for k, s, t in sio.whosmat(file)]
    original = sio.loadmat(file)
    result = save(file, [rename()])
    assert result['success'], result
    assert result['fingerprint'] == write.fingerprint(file)
    assert sio.whosmat(file) == expected
    loaded = sio.loadmat(file)
    for key in payload:
        if key != 'long':
            after = loaded['renamed' if key == 'x' else key]
            assert after.dtype == original[key].dtype
            np.testing.assert_array_equal(after, original[key])
    assert loaded['long']['a'*32].item().item() == 3


def test_mixed_operations_repeated_save_and_undo_from_snapshot(tmp_path):
    snapshot, target = tmp_path / 'original.mat', tmp_path / 'working.mat'
    sio.savemat(snapshot, {'x': np.arange(3), 'y': 2})
    edits = [rename('x', 'longName'), {'op': 'delete', 'name': 'y'},
             {'op': 'add', 'name': 'mask', 'value': 0}, rename('longName', 'z')]
    assert save(snapshot, edits, target)['success']
    assert [v[0] for v in sio.whosmat(target)] == ['z', 'mask']
    assert save(snapshot, [], target)['success']
    assert snapshot.read_bytes() == target.read_bytes()


def test_level4_transfers_exact_records(tmp_path):
    file = tmp_path / 'v4.mat'
    sio.savemat(file, {'x': np.arange(6).reshape(2, 3), 'y': np.eye(5)}, format='4')
    assert save(file, [rename()])['success']
    assert sio.matlab.matfile_version(file)[0] == 0
    np.testing.assert_array_equal(sio.loadmat(file)['renamed'], np.arange(6).reshape(2, 3))


def test_h5_preserves_userblock_refs_and_identity(tmp_path):
    file = tmp_path / 'hdf.mat'
    with h5py.File(file, 'w', userblock_size=512) as base:
        item = base.create_dataset('x', data=np.arange(3))
        item.attrs['MATLAB_class'] = np.bytes_('double')
        cells = base.create_dataset('cells', (1, 1), dtype=h5py.ref_dtype)
        cells[0, 0] = item.ref
    with open(file, 'r+b') as f:
        f.write(b'MATLAB 7.3 MAT-file')
    result = save(file, [rename(), {'op': 'add', 'name': 'text', 'value': ''}])
    assert result['success'], result
    assert file.read_bytes().startswith(b'MATLAB 7.3 MAT-file')
    with h5py.File(file) as actual:
        assert actual[actual['cells'][0, 0]].id == actual['renamed'].id
        assert actual['renamed'].attrs['MATLAB_class'] == b'double'
        assert actual['text'].attrs['MATLAB_class'] == b'char'


@pytest.mark.parametrize('name', ['_hidden', 'if', '9invalid', 'a'*64, 'y'])
def test_invalid_target_never_touches_original(tmp_path, name):
    file = tmp_path / 'workspace.mat'
    sio.savemat(file, {'x': 3, 'y': 2})
    before = file.read_bytes()
    assert not save(file, [rename('x', name)])['success']
    assert before == file.read_bytes()
    assert list(tmp_path.iterdir()) == [file]


@pytest.mark.parametrize('failure', ['cancel', 'disk', 'conflict', 'verify', 'preview'])
def test_staged_errors_are_atomic(tmp_path, failure, monkeypatch):
    file = tmp_path / 'workspace.mat'
    sio.savemat(file, {'x': 3, 'y': 2})
    before = file.read_bytes()
    if failure == 'cancel':
        result = save(file, [rename()], _cancelled=lambda: True)
    elif failure == 'disk':
        def fail(*args):
            raise OSError('disk full')
        monkeypatch.setattr(write.os, 'fsync', fail)
        result = save(file, [rename()])
    elif failure == 'conflict':
        result = save(file, [rename()], fingerprint='previous file')
    elif failure == 'verify':
        original = sio.whosmat
        monkeypatch.setattr(sio, 'whosmat', lambda path, **kw: [] if str(path).endswith('.tmp') else original(path, **kw))
        result = save(file, [rename()])
    else:
        result = write.handle_write({'action': 'save_file', 'path': str(file), 'data': {'x': 5}})
    assert not result['success']
    assert before == file.read_bytes()
    assert list(tmp_path.iterdir()) == [file]


def test_competing_writes_have_one_winner(tmp_path):
    file = tmp_path / 'workspace.mat'
    sio.savemat(file, {'x': 3, 'y': 2})
    version = write.fingerprint(file)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda new: save(file, [rename('x', new)], fingerprint=version,
                                                 dest_fingerprint=version), ('a', 'b')))
    assert sum(bool(r['success']) for r in results) == 1
    assert any(r.get('code') == 'FILE_CHANGED' for r in results)


def test_export_never_overwrites_source_or_alias(tmp_path):
    file, alias = tmp_path / 'data.mat', tmp_path / 'alias.h5'
    sio.savemat(file, {'x': np.arange(3)})
    before = file.read_bytes()
    alias.hardlink_to(file)
    for destination in (file, alias):
        assert not export(file, 'hdf5', dest=destination)['success']
    assert file.read_bytes() == before


@pytest.mark.parametrize('dtype', ['float32', 'bool', 'int16', 'complex64', 'uint64'])
@pytest.mark.parametrize('fmt', ['hdf5', 'npy'])
def test_binary_export_dtype_shape_and_precision(tmp_path, dtype, fmt):
    src = tmp_path / 'values.mat'
    values = np.arange(24).reshape(2, 1, 3, 4).astype(dtype)
    if dtype == 'complex64':
        values += 2j
    if dtype == 'uint64':
        values += 2**53
    sio.savemat(src, {'x': values})
    result = export(src, fmt)
    assert result['success'], result
    if fmt == 'npy':
        actual = np.load(src.with_suffix('.npy'), allow_pickle=False)
    else:
        with h5py.File(src.with_suffix('.hdf5')) as f:
            actual = f['x'][()]
    assert actual.dtype == values.dtype
    np.testing.assert_array_equal(actual, values)


def test_scalar_hdf5_export_no_compression_and_existing_output_safe(tmp_path):
    src = tmp_path / 'values.mat'
    dest = src.with_suffix('.hdf5')
    with h5py.File(src, 'w') as f:
        f['x'] = 42
    with h5py.File(dest, 'w') as f:
        f['original'] = 25
    before = dest.read_bytes()
    assert not export(src, 'hdf5', 'absent')['success']
    assert before == dest.read_bytes()
    assert export(src, 'hdf5')['success']
    with h5py.File(dest) as f:
        assert f['x'].shape == () and f['x'][()] == 42


def test_json_complete_metadata_sparse_and_special_values(tmp_path):
    src = tmp_path / 'values.mat'
    sio.savemat(src, {'x': np.arange(65536, dtype=np.float32).reshape(256, 256),
                      'big': np.uint64(2**53 + 1), 'nan': np.array([np.nan, np.inf, -np.inf]),
                      's': sp.csc_matrix([[0, 2j]])})
    assert export(src, 'json', '')['success']
    values = json.loads(src.with_suffix('.json').read_text())
    assert values['x']['data'][255][255] == 65535
    assert values['big']['data'] == [[str(2**53+1)]]
    assert values['nan']['data'] == [['NaN', 'Inf', '-Inf']]
    assert values['s']['data']['val'][0]['imag'] == 2
    assert export(src, 'json', '', metadata_only=True)['success']
    assert all('data' not in v for v in json.loads(src.with_suffix('.json').read_text()).values())


def test_csv_and_xlsx_preserve_orientation_and_integer_precision(tmp_path):
    src = tmp_path / 'row.mat'
    sio.savemat(src, {'x': np.array([[2**53+1, 3]], dtype='uint64')})
    assert export(src, 'csv')['success']
    with open(src.with_suffix('.csv'), newline='') as f:
        assert list(csv.reader(f)) == [[str(2**53+1), '3']]
    openpyxl = pytest.importorskip('openpyxl')
    assert export(src, 'xlsx')['success']
    book = openpyxl.load_workbook(src.with_suffix('.xlsx'), read_only=True)
    try:
        assert list(book.active.values) == [(str(2**53+1), 3)]
    finally:
        book.close()


def test_hdf5_logical_axes_partial_slice_and_tables(tmp_path):
    src = tmp_path / 'native.mat'
    values = np.arange(60).reshape(3, 4, 5)
    with h5py.File(src, 'w') as f:
        f.create_dataset('x', data=values.T).attrs['MATLAB_class'] = np.bytes_('double')
        f.create_dataset('col', data=np.array([[1, 2, 3]])).attrs['MATLAB_class'] = np.bytes_('double')
    assert export(src, 'csv', 'col')['success']
    assert src.with_suffix('.csv').read_text().splitlines() == ['1.0', '2.0', '3.0']
    assert not export(src, 'csv')['success']
    view = {'axes': [2, 0], 'indices': [0, 2, 0], 'region': [1, 1, 3, 2]}
    assert export(src, 'npy', view=view)['success']
    actual = np.load(src.with_suffix('.npy'))
    np.testing.assert_array_equal(actual, values[1:, 2, 1:4].T)
    assert actual.dtype == np.float64


def test_png_requires_mode_and_plane_and_encodes_window(tmp_path):
    src = tmp_path / 'complex.mat'
    values = np.array([[0j, 3 + 4j], [10j, 6j]])
    sio.savemat(src, {'x': values, 'vol': np.stack([values, values], axis=2)})
    assert not export(src, 'png')['success']
    assert not export(src, 'png', 'vol')['success']
    assert export(src, 'png', view={'mode': 'magnitude', 'window': [0, 10]})['success']
    blob = src.with_suffix('.png').read_bytes()
    assert blob.startswith(b'\x89PNG\r\n\x1a\n')
    length, = struct.unpack('>I', blob[33:37])
    raw = zlib.decompress(blob[41:41+length])
    assert list(raw) == [0, 0, 0, 0, 128, 128, 128, 0, 255, 255, 255, 153, 153, 153]


def test_dangling_hdf5_reference_is_blocked(tmp_path):
    src = tmp_path / 'refs.mat'
    with h5py.File(src, 'w') as f:
        obj = f.create_dataset('x', data=[3.0])
        f.create_dataset('cell', (1, 1), dtype=h5py.ref_dtype)[0, 0] = obj.ref
    before = src.read_bytes()
    result = save(src, [{'op': 'delete', 'name': 'x'}])
    assert not result['success'] and 'references' in result['error']
    assert before == src.read_bytes()


@pytest.mark.parametrize('compression', [True, False])
def test_large_renamed_variable_crosses_chunks(tmp_path, compression):
    src = tmp_path / 'large.mat'
    x = np.random.default_rng(1024).normal(size=(2048, 256)).astype(np.float64)
    sio.savemat(src, {'x': x}, do_compression=compression)
    result = save(src, [rename()])
    assert result['success'], result
    np.testing.assert_array_equal(x, sio.loadmat(src)['renamed'])


def test_staged_payload_corruption_fails_independent_verification(tmp_path, monkeypatch):
    src = tmp_path / 'corrupt.mat'
    sio.savemat(src, {'x': np.arange(70, dtype=np.float64)})
    before = src.read_bytes()
    original = write._write_level5

    def broken_writer(source, out, old, new):
        original(source, out, old, new)
        out.seek(-1, 1)
        out.write(b'\xff')
    monkeypatch.setattr(write, '_write_level5', broken_writer)
    result = save(src, [rename()])
    assert not result['success'] and 'payload' in result['error']
    assert before == src.read_bytes()


def test_export_never_replaces_a_different_mat_file(tmp_path):
    src = tmp_path / 'original.mat'
    dest = tmp_path / 'unrelated.MAT'
    sio.savemat(src, {'x': 1})
    sio.savemat(dest, {'unrelated': 2})
    before = dest.read_bytes()
    result = export(src, 'json', dest=dest)
    assert not result['success'] and 'MAT file' in result['error']
    assert dest.read_bytes() == before
