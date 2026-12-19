# Native MATLAB read regression

Use an empty output folder. With the repository root as the current directory, create the synthetic fixtures in MATLAB by running `addpath('tests/native'); create_cases('path/to/samples')`. The four synthetic source files are checked in under `tests/native/fixtures`. Verification only reads these files.

Compile the extension and run the Node check from the project root. Supply the full path to a Python interpreter with the extension dependencies installed.

```sh
npm --prefix extension run compile
node tests/native/verify_bridge.cjs tests/native/fixtures /path/to/python
```

An optional third argument selects a separate compiled output directory. The check uses the compiled PythonBridge and real Python daemon, with a stand-in for the VS Code configuration API. It tests the Level 4 matrix and row/column orientation, 81 planes across v6, v7 and v7.3, missing paths, and two comparisons of 11 variables each. It exits nonzero on the first mismatch.
