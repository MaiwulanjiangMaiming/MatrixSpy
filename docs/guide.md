# MatrixSpy reference

[Quick start](../README.md) · [中文参考](guide.zh-CN.md)

## Start here

1. In a trusted workspace, run **Test Python Environment**. Use VS Code 1.85+ and Python 3.10+ with NumPy, SciPy and h5py. Excel requires openpyxl. Python 3.11 and 3.13 have been tested.
2. Select a Python executable with `matrixspy.pythonPath` or choose a dedicated environment in the setup wizard. The wizard verifies the selected interpreter after installation and saves it in workspace settings, or user settings when there is no workspace.
3. Open a MAT file from Explorer or press `Ctrl+Alt+M`. On macOS use `Cmd` in place of `Ctrl` throughout.

## Inspect a variable

Choose a variable in the classic Variables sidebar. Expand Analysis to use FFT, line profiles, window locking or 2D axis controls. Vectors open in Grid. Choose Chart for a line plot or press T for the orientation-preserving table.

Cards describe the displayed plane. Percentiles use up to 65,536 finite samples, with estimated results labeled. Card values are rounded for display. Use the cursor or the table for the original value.

Search by name or `type:complex`. Expand structs and cells. Cell indices follow MATLAB column-major order. Pick two axes and set the remaining coordinates using 1-based indices. Use arrow keys for frames, Space to play, T for the table, I for the image, +/− to zoom, 0 to fit and C to cycle palettes.

Choose magnitude, phase, real or imaginary components. Inspect native values, draw a rectangular ROI or line profile, adjust the display range, or apply centered FFT/IFFT. Transforms operate on the full plane and allow up to 4,194,304 samples. Phase near zero magnitude can be unstable.

Large arrays open as sampled previews. Inspect an original-resolution region for exact values. Table queries include `>=1`, `<=1` and `== NaN`. Check the scope and sample count next to statistics. Whole-variable scans count nonfinite values in blocks.

## Compare

Press `Ctrl+Alt+D` and select a second file. A is the reference. Shape and type differences are reported directly. Compatible numeric arrays share axes, zoom, intensity limits and cursor position. Navigate to a maximum difference or nonfinite mismatch. Choose absolute, relative or thresholded differences. An element exceeds tolerance when `|B − A| > atol + rtol × |A|`. Both tolerances default to zero. Matching NaNs are equal by default. Complex distances use both original components. Relative error is undefined for a nonzero difference at a zero reference.

## Edit safely

Use the VS Code Variables view to rename, add or delete top-level variables. Undo, redo, Save As, Revert File and backup recovery are supported. Editing individual array elements is outside the scope of this editor.

The first edit creates a private snapshot. Writes use a temporary file in the destination directory and check the result before replacement. Allow disk space for both copies. If the original changed, save your edits to a different file or refresh with `Ctrl+Alt+R` to discard changes. Keep separate backups of important files.

Level-4 additions must be numeric and the workspace cannot be emptied. Unsafe rewrites of big-endian records, subsystems, ambiguous names, symbolic link targets and deletions that would break HDF5 references are rejected. Use MATLAB for specialized objects.

## Export or reproduce

Save changes first. Use **Export Data** (`Ctrl+Alt+E`). Select original values or a plane with its axes, coordinates, region and transform. Numeric exports preserve complex components. PNG uses the display settings.

| Format | Scope |
| --- | --- |
| NPY and HDF5 | Numeric arrays with native type and logical shape |
| CSV and XLSX | One table or plane. Precision-sensitive values are text in XLSX. Oversized sheets are rejected. |
| JSON | Full values or metadata only. Integers beyond the safe JS range are decimal strings. |
| PNG | Rendered plane with component, palette and intensity limits. Up to 16,777,216 pixels. |

**Generate Python or MATLAB Code** recreates the current view. Python plots use Matplotlib. Generated scripts may load the top-level variable before selecting a plane. For larger data use the extension's on-demand reader and block exports.

## Settings

`matrixspy.maxFileSizeMB` defaults to 100 MiB and accepts 1–4096. The older `maxDataSize` setting remains a fallback. This is a file size limit. Compressed Level-5 variables can require substantially more memory.

`matrixspy.customColormaps` accepts RGB control points such as `{"myMap":[[0,0,0,0],[1,255,255,255]]}`. Recent file names are stored in local VS Code state. MatrixSpy sends no usage telemetry.

## Large arrays

Numeric v7.3 datasets support direct reads of selected regions. Compressed Level-5 variables can require a full decode.

**In version 2.0.1**, the viewer loads larger matrices on selection. Background workers handle large image statistics, coloring and value searches. Switching variables cancels outstanding reads and scans for that selection.

Version 2.0.1 can seek into regular top-level Level-5 arrays. Eligible compressed variables with a decoded size of 128–512 MiB need an initial full scan to build an in-memory index. Closing the file or evicting the index can require another scan. Nested or unusual layouts can still require full variable decoding. For repeated cross sections through very large arrays, consider v7.3 chunks aligned with the axes you use most.

## Build and verify

Run these commands from the repository root with Python 3.11 or 3.13 and Node.js 22.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r extension/python/requirements.txt -r tests/requirements-ci.txt
python -m pytest tests
(cd extension && npm ci && npm run compile && npm run lint && npm test -- --runInBand && npm run package)
node tests/native/verify_bridge.cjs tests/native/fixtures "$(command -v python)"
python tests/roundtrip/verify.py
```

[MATLAB fixtures](../tests/native/README.md) · [Round trips and exports](../tests/roundtrip/README.md) · [Webview checks](../tests/webview/README.md)
