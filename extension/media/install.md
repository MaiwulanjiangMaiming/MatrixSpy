# Python environment

Use Python 3.10 or later. Select **MatrixSpy → Test Python Environment** to see the interpreter, its version, missing packages and Excel support.

Use **Install Python Dependencies** to create a dedicated environment or select an existing interpreter. The wizard waits for installation and verifies imports before saving the path.

For manual installation, run this in the Python environment you want to use.

```bash
python -m pip install numpy scipy h5py openpyxl
```

Set `matrixspy.pythonPath` to its Python executable. Only Excel exports need openpyxl.
