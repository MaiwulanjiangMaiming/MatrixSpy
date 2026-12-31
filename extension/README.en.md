<h1 align="center">
  <img src="https://raw.githubusercontent.com/MaiwulanjiangMaiming/MatrixSpy/main/extension/resources/Plugin.png" alt="MatrixSpy Logo" width="104" />
  <br />
  MatrixSpy
</h1>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=MaiwulanjiangMaiming.matrixspy"><img src="https://img.shields.io/badge/VS%20Code-Marketplace-007ACC" alt="VS Code Marketplace" height="20" /></a>
  <a href="https://open-vsx.org/extension/maiwulanjiangmaiming/matrixspy"><img src="https://img.shields.io/open-vsx/v/maiwulanjiangmaiming/matrixspy?label=Open%20VSX&amp;color=5B4397" alt="Open VSX version" height="20" /></a>
  <a href="https://github.com/MaiwulanjiangMaiming/MatrixSpy"><img src="https://img.shields.io/badge/GitHub-MatrixSpy-181717?logo=github" alt="GitHub repository" height="20" /></a>
  <a href="https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-red.svg" alt="License: MITNC-1.0" height="20" /></a>
</p>

<p align="center"><a href="https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/main/extension/README.md">中文指南</a></p>

**Open MATLAB `.mat` files in VS Code without MATLAB.** Explore nested variables, step through a multidimensional array and compare two runs down to the element that changed.

![MatrixSpy displaying the magnitude of a complex wave field with the Viridis colormap and a list of MAT variables](https://raw.githubusercontent.com/MaiwulanjiangMaiming/MatrixSpy/main/docs/images/matrixspy-viewer.png)

## Open your first MAT file

1. Install **MatrixSpy** in VS Code 1.85 or later. In a trusted workspace, run **Test Python Environment** from the Command Palette.
2. If dependencies are missing, choose **Show Setup Wizard → Install packages** to create a dedicated environment, or set `matrixspy.pythonPath` to a Python 3.10+ interpreter with NumPy, SciPy and h5py.
3. Open a `.mat` file in Explorer and select a variable in **Variables**. Try `type:complex` in the search box, then switch between **Magnitude** and **Phase**.

MatrixSpy reads MAT v4, Level-5 (including v6 and v7) and v7.3. The default file limit is **100 MiB**. Change it in `matrixspy.maxFileSizeMB`.

| To do this | Use |
| --- | --- |
| Inspect a nested value | Expand a struct or cell. Indices start at 1, as in MATLAB. |
| Switch between numbers and an image | Press **T** for the table or **I** for the image. Choose **Chart** for a vector. |
| Explore a stack | Select the row and column axes. Use the arrow keys to step through frames or **Space** to play. |
| Check a region | Draw a rectangle for local statistics or choose **Analysis → Profile** and draw a line. |
| Inspect frequencies | Under **Analysis**, select the centered FFT or IFFT of the current plane. |
| Zoom or change colors | Press **+** or **−** to zoom, **0** to fit and **C** to cycle palettes. |

For large arrays, a sampled preview may appear first. Inspect an original-resolution region for exact values. The statistics cards describe the displayed plane.

## Find what changed between runs

Open the reference file **A** and press **Ctrl+Alt+D** (**⌘+Option+D** on macOS) to choose **B**. Select **View Diff** for a variable, then **Go to maximum** to locate its largest difference.

![Two synthetic wave fields and their absolute difference, with the largest change marked in all three panels](https://raw.githubusercontent.com/MaiwulanjiangMaiming/MatrixSpy/main/docs/images/matrixspy-diff.png)

The two wave fields look nearly identical. The difference map on the right reveals two local changes. Set absolute and relative tolerances to filter out small numerical differences.

## Edit, export or reproduce

- **Edit variables.** In the VS Code Variables view, add, rename or remove top-level variables. Use **Save As** to keep the original. Individual array elements are read-only.
- **Export data.** Save edits, then run **Export Data**. Choose NPY or HDF5 for arrays, CSV or XLSX for tables, JSON for values or metadata, and PNG for the current rendering. XLSX requires `openpyxl`.
- **Repeat the analysis.** Run **Generate Python or MATLAB Code** to recreate the selected view in a script.

[Formats, limits and settings](https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/main/docs/guide.md) · [Large arrays](https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/main/docs/guide.md#large-arrays) · [Release notes](https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/main/CHANGELOG.md) · [Report an issue](https://github.com/MaiwulanjiangMaiming/MatrixSpy/issues)

## More extensions by Maiwulanjiang Maiming

| Extension | When to use it | Install |
| --- | --- | --- |
| [NiftiSpy](https://github.com/MaiwulanjiangMaiming/NiftiSpy) | Open a real-valued 3D or 4D `.npy` export in three linked views and compare it with a NIfTI scan. | [VS Code](https://marketplace.visualstudio.com/items?itemName=MaiwulanjiangMaiming.niftispy) · [Open VSX](https://open-vsx.org/extension/maiwulanjiangmaiming/niftispy) |
| [Project Manager X Pro](https://github.com/MaiwulanjiangMaiming/Project-Manager-X) | Switch between experiments and save the next step with each workspace. | [VS Code](https://marketplace.visualstudio.com/items?itemName=MaiwulanjiangMaiming.project-manager-x) · [Open VSX](https://open-vsx.org/extension/maiwulanjiangmaiming/project-manager-x) |

## License

Original work in this project is available under [MIT + NO CLAUDE (MITNC-1.0)](https://github.com/the-shop/mitnc/blob/v1.0/LICENSE). This license grants no rights to Anthropic, its affiliates or other excluded parties defined in Section 2. Independent users may choose their own tools for their own purposes.

[Earlier releases](https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/edfed57bc9eedab52c049c9753b1b8b885d573e7/LICENSE) retain their original terms. Third-party components keep their own licenses.

[Full license](https://github.com/MaiwulanjiangMaiming/MatrixSpy/blob/main/LICENSE) · Maiwulanjiang Maiming
