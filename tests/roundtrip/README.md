# MAT round-trip check

From the repository root, install the dependencies listed in `tests/requirements-ci.txt` in a Python environment, then run

```sh
(cd extension && npm ci && npm run compile)
python3 -B tests/roundtrip/verify.py
```

To check the generated MATLAB examples and independently verify MAT class, dimensions, complex values and sparse data with MATLAB, run

```sh
python3 -B tests/roundtrip/verify.py --matlab /Applications/MATLAB_R2024a.app/bin/matlab
```

A custom TypeScript output directory can be selected with `--out`. The harness copies synthetic fixtures into a unique temporary directory, generates a precision fixture, runs the real PythonBridge and daemon, verifies saved files, undoes and repeats edits, and checks rejected writes. It reads back all six export formats, including the RGB pixels from PNG, and executes generated scripts. Python uses the noninteractive Agg backend. MATLAB runs in batch mode without a display or JVM. All generated MAT files, scripts and exports are temporary.
