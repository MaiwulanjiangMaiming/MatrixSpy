"""Validate compiled TypeScript, daemon, original-data exports and generated scripts."""
import argparse
import contextlib
import csv
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

import h5py
import numpy as np
import openpyxl
from PIL import Image
import scipy.io as sio

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
BIG = np.array([[2**53 + 1, 2**64 - 1]], dtype=np.uint64)


def seed(folder):
    for version in (4, 6, 7, 73):
        fixture = f'native{version}.mat'
        shutil.copyfile(HERE.parent / 'native' / 'fixtures' / fixture, folder / fixture)
    sio.savemat(folder / 'nativeexact.mat', {
        'row': np.arange(3).reshape(1, 3), 'col': np.arange(3).reshape(3, 1),
        'long': {'a' * 32: np.int16(3)}, 'nanScalar': np.nan, 'big': BIG,
        'C': np.array([[1+1j, 2-4j]], dtype=np.complex64),
        'mask': np.eye(2, dtype=bool), 'empty': np.empty((0, 5), dtype=np.float32),
    }, long_field_names=True, do_compression=True)


def spreadsheet(file):
    book = openpyxl.load_workbook(file, read_only=True)
    try:
        return list(book.active.values)
    finally:
        book.close()


def verify_files(folder):
    # Independent coordinate oracle for tests/native/create_cases.m.
    x, y, z = np.ogrid[:31, :41, :43]
    vol = x*1763 + y*43 + z
    echo = (vol + 1j * (vol + 10)).astype(np.complex64)
    selected = echo[2:15, 7, 1:11].T
    gray = np.floor(np.hypot(selected.real.astype(float), selected.imag.astype(float)) / 40000 * 255 + .5)
    expected_png = np.repeat(gray[:, :, None], 3, axis=2).astype('uint8')
    for label in ('6', '7', '73'):
        def output(fmt):
            return folder / f'export{label}.{fmt}'

        np.testing.assert_array_equal(np.load(output('npy')), selected)
        with h5py.File(output('hdf5')) as f:
            assert f['echo'].dtype == np.dtype('complex64')
            np.testing.assert_array_equal(f['echo'][()], echo)
        with Image.open(output('png')) as picture:
            np.testing.assert_array_equal(np.asarray(picture), expected_png)
        with output('csv').open(newline='') as file:
            np.testing.assert_array_equal(np.array(list(csv.reader(file)), dtype=float), selected.real)
        data = json.loads(output('json').read_text())
        np.testing.assert_array_equal(data['D']['vol']['data'], vol)
        assert data['echo']['data'][2][7][1]['imag'] == selected[0, 0].imag
        assert data['cells']['data'][1]['data'] == [[21]]
        assert spreadsheet(output('xlsx')) == [(1, 2, 3)]
    assert h5py.is_hdf5(folder / 'saved73.mat')
    assert sio.matlab.matfile_version(folder / 'saved4.mat')[0] == 0
    np.testing.assert_array_equal(np.load(folder / 'exportexact.npy'), BIG)
    assert spreadsheet(folder / 'exportexact.xlsx') == [tuple(map(str, BIG[0]))]
    exact = json.loads((folder / 'exportexact.json').read_text())
    assert exact['big']['data'] == [[str(v) for v in BIG[0]]]
    assert exact['nanScalar']['data'] == [['NaN']]
    print('Read back all six formats, including every exported image pixel and uint64 above 2^53.')
    return selected


def run_python(folder, selected):
    import matplotlib.pyplot as plt
    scripts = json.loads((folder / 'scripts.json').read_text())
    for item in scripts:
        script = folder / (item['stem'] + '.py')
        namespace = {}
        with contextlib.redirect_stdout(io.StringIO()):
            exec(compile(script.read_text(), str(script), 'exec'), namespace)
        if item['variable'] == 'echo':
            if namespace['view']['transform'] == 'none':
                np.testing.assert_array_equal(namespace['plane'], selected)
            else:
                assert namespace['plane'].shape == (10, 13)
                assert np.isfinite(namespace['image']).all()
        if item['variable'] == 'cells.{2}':
            assert namespace['data'].item() == 21
        if item['variable'] == 'mask':
            assert namespace['data'].dtype == np.dtype(bool)
        plt.close('all')
    print(f'Generated Python scripts executed without a display: {len(scripts)}.')


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--out', type=Path, default=ROOT / 'extension' / 'out')
    cli.add_argument('--matlab', help='Optional path to MATLAB executable. Runs with -batch -nodisplay -nojvm.')
    args = cli.parse_args()
    output = args.out.resolve()
    if not (output / 'commands/generateCode.js').exists():
        cli.error('Compile the extension before running this test.')
    with tempfile.TemporaryDirectory(prefix='matrixspy-roundtrip-') as temp:
        folder = Path(temp)
        os.environ.update(MPLBACKEND='Agg', MPLCONFIGDIR=str(folder / 'mpl'), PYTHONDONTWRITEBYTECODE='1')
        seed(folder)
        subprocess.run(['node', str(HERE / 'bridge.cjs'), str(output), sys.executable],
                       cwd=folder, check=True, timeout=180)
        selected = verify_files(folder)
        run_python(folder, selected)
        if args.matlab:
            shutil.copyfile(HERE / 'verify_matlab.m', folder / 'verify_matlab.m')
            subprocess.run([args.matlab, '-batch', 'verify_matlab', '-nodisplay', '-nosplash', '-nojvm'],
                           cwd=folder, check=True, timeout=180)


if __name__ == '__main__':
    main()
