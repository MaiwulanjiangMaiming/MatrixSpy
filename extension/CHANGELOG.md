# Changelog

All notable changes to MatrixSpy will be documented in this file.

## Versioning Convention

- **Bug fixes**: z + 1 (e.g., 1.2.1 → 1.2.2)
- **New features**: y + 1, z = 0 (e.g., 1.2.1 → 1.3.0)
- **Major updates**: x + 1, y = z = 0 (e.g., 1.x.x → 2.0.0)

## [Unreleased]

- Apply MIT + NO CLAUDE (MITNC-1.0) to original project material. Earlier releases and third-party components keep their existing licenses.
- Restore the logo and store badges in both README languages.

## [2.0.0] - 2026-12-18

- Rescale extreme finite values when computing standard deviation in the viewer, selected regions and Python statistics.
- 2026-12-19 rebuild: restore the 1.5.13 welcome screen, variable tree, preview cards, grid, image toolbar, settings drawer and comparison overview. Keep the 2.0 data and save paths. Expand Analysis for additional plane tools.

- Save top-level MAT edits from a verified original snapshot. Detect external changes, validate staged data and restore backups.
- Preserve MATLAB axes, native types, vector orientation, sparse counts and nonfinite values. Read v7.3 planes on demand.
- Add arbitrary display axes, playback, native table values, centered transforms, ROI measurements and line profiles.
- Compare linked planes with tolerance controls, complex distances and navigation to maximum or nonfinite differences.
- Export original values or selected planes in six formats. Generate Python and MATLAB examples.
- Use Python 3.10+ with NumPy, SciPy and h5py. Excel also needs openpyxl. Remove the runtime dependency on mat73, telemetry and vscode-nls.
- Test the VSIX in an isolated extension host. Open VSX publication now requires an explicit matching version tag.

## [1.5.15] - 2026-08-26

### Changed

- **Contact Me opens Gmail compose** — Previously the button sent a `mailto:` link, which dead-ends on systems whose `mailto` scheme is routed to a browser (e.g. macOS handing `mailto` to Chrome, opening Google instead of an email compose window). The button now opens a pre-filled Gmail compose page (`mail.google.com/mail/?view=cm&fs=1&to=mawlan.momin@gmail.com&su=MatrixSpy Feedback`), which reliably reaches the inbox on every platform.
- **Contact Me label** — The support button now reads "Contact Me (中/EN)".

## [1.5.14] - 2026-07-09

### Fixed

- **v7.3 nested variable slice loading with dot-path** — The webview sends dot-separated paths (e.g. `scalar_K1.lrImages`) but `_load_v73_variable` only matched leaf names against HDF5 `/`-separated paths. Now Step 1 converts `.` → `/` for direct h5py path access, giving precise matches even when multiple structs share a leaf name (e.g. `scalar_K1/lrImages` vs `scalar_K10/lrImages`).
- **HDF5 object-dtype (cell) references** — When Step 1 finds an object-dtype dataset (HDF5 reference wrapping a cell array), it no longer skips it silently. Instead it falls through to `_load_v73_via_mat73` which navigates the full dot-path through mat73-loaded data, correctly resolving cell-array wrappers (e.g. `scalar_K1.lrImages` which is a 1×1 cell containing a 256×256×5 complex128 array).
- **Cell-indexed slice paths** — Webview paths ending in `.{N}` (e.g. `scalar_K1.lrImages.{1}`) are now parsed: the `{N}` suffix is stripped, and the 1-based index is used to extract the corresponding element from the resolved cell array before slicing.
- **AppError propagation in slice error path** — `PythonBridge.loadSlice` throws `AppError` objects (plain objects with `message`, `code`, etc.) on failure, but `CustomEditorProvider`'s catch block used `error instanceof Error` which returns false for plain objects, causing `String(error)` → `"[object Object]"`. Now checks for `'message' in error` before falling back to `String()`.

## [1.5.13] - 2026-07-09

### Fixed

- **v7.3 nested variable slice loading** — Variables nested inside HDF5 groups (e.g. `scalar_K1/lrImages` in MRF pipeline results) could not be loaded as slices because `load_slice` only searched top-level keys, not the full HDF5 path tree. Added `_load_v73_variable` which searches the entire h5py tree for leaf-name matches (prioritizing non-object datasets over cell-array references), with a mat73 fallback for object-dtype datasets via `_load_v73_via_mat73` / `_find_nested`. Slice loading now works for any variable regardless of nesting depth.
- **0D scalar arrays** — MATLAB 1×1 matrices loaded by `scipy.io.loadmat(squeeze_me=True)` become 0D ndarrays (`shape=()`, `size=1`, data is bare float). The webview's `formatType` rendered these with empty shape strings. Now `_process_array` normalizes 0D arrays to `shape=[1]` before serialization.
- **HDF5 compound dtype complex** — v7.3 files store complex numbers in HDF5 as compound dtype `[('real', '<f8'), ('imag', '<f8')]` rather than native complex128. `_process_hdf5_dataset` now detects this pattern and converts to `complex128` early, so the downstream pipeline handles them as regular complex arrays (correct dtype, complex preview threshold, proper JSON serialization). Previously they were serialized as raw compound objects, producing garbled data or errors.
- **Complex slice visualization** — `load_slice` previously cast complex slices to float32 (`np.ascontiguousarray(slice_data, dtype=np.float32)`) which triggered `ComplexWarning` and discarded the imaginary part entirely. Complex slices now send the magnitude (`np.abs`) as the visualized data while preserving the original complex statistics; the webview receives `dtype: 'complex128'` + `complex: true` + `note` field.
- **Slice error display** — When `load_slice` fails, the error response was an object (`{success:false, error:"...", code:"..."}`) but the webview called `toString()` on it, showing `"Error loading slice: [object Object]"`. Now checks `typeof message.error === 'object'` and JSON-stringifies it.

## [1.5.12] - 2026-07-09

### Added

- **Writable MAT editor** — `MatFileEditorProvider` is upgraded from `CustomReadonlyEditorProvider` to `CustomEditorProvider<MatEditableDocument>`. MAT files can now be edited, saved (`Ctrl+S`), saved-as, and reverted. A new `MatEditableDocument` class implements `vscode.CustomDocument` with full edit history (undo/redo via `CustomDocumentEditEvent`), so VS Code's native `Ctrl+Z` / `Ctrl+Y` work for variable operations. `backupCustomDocument` writes a hot-exit backup so unsaved edits survive a window crash.
- **Variable rename / delete / add commands** — three new commands registered on the Variables tree:
  - `matrixspy.renameVariable` (right-click a top-level variable → "Rename Variable") prompts for a new name via `InputBox`, validates the MATLAB identifier rules, and applies a reversible rename.
  - `matrixspy.deleteVariable` (right-click a top-level variable → "Delete Variable") asks for modal confirmation, then removes the variable.
  - `matrixspy.addVariable` (toolbar `+` button in the Variables view) prompts for a name and offers a `QuickPick` of initial values (scalar 0, empty string, 1×1 zeros array, empty struct).
  All three fire `CustomDocumentEditEvent`s so the editor's dirty indicator, save, and undo/redo are wired up automatically. Edits also refresh the sidebar tree and the active webview in real time.
- **MAT file writing (Python)** — `HighPerfMatParser.save_file` serializes the in-memory variable tree back to a MAT v7 (Level-5) file via `scipy.io.savemat(do_compression=True)`. A full reverse-conversion pipeline (`_json_to_matlab` → `_json_to_ndarray` / `_json_to_complex_array` / `_restore_nan_inf` / `_parse_numeric`) undoes the `_process_value` transformations: it rebuilds `numpy.ndarray`s with the correct dtype, shape, and complex kind, restores `"NaN"` / `"Inf"` / `"-Inf"` strings to floats, and reconstructs nested structs. The daemon's `handle_request` dispatches a new `save_file` action.
- **`PythonBridge.saveFile`** — TypeScript bridge method that sends `{action:'save_file', path, data}` to the daemon and returns the result.
- **MATLAB cell array support** — MATLAB cell arrays (v7.3 object-dtype datasets and the plain Python lists that `mat73` returns) were previously serialized as bare JSON arrays with no `_type` marker, which made the Variables tree mislabel them as `struct (N)` and index their elements by numeric string keys (`"0"`, `"1"`, …) instead of MATLAB cell notation. Cell arrays are now serialized as `{_type: 'cell', shape, size, data: [...]}` where `data` is a flat list of recursively-processed elements (so a cell-of-structs renders each struct with its own fields). The tree view exposes children as `{1}`, `{2}`, … with a dedicated `symbols` icon and a tooltip summarizing element types (e.g. `7× struct`). The webview renders a dedicated cell-array preview listing each element with its index and type. `selectTreeItem` resolves `{N}` path segments by indexing into `value.data`. The save pipeline rebuilds cell arrays as object-dtype ndarrays (reshaped to the original shape) so `scipy.io.savemat` writes them back as MATLAB cell arrays. Verified by round-tripping `demos/ecgrog_comparison_results.mat` (7-element cell of structs with 256×256 `img` arrays) — all fields, shapes, dtypes, and string/float values are preserved through parse → save → reload.
- **Sparse matrix support** — MATLAB sparse matrices (returned by `scipy.io.loadmat` as `scipy.sparse` objects, e.g. GROG/NUFFT gridding operators like `rad2cart` with 920K nonzeros) were previously serialized via `str(value)`, producing a multi-megabyte repr string that broke the JSON response and the webview. Sparse matrices are now serialized as `{_type: 'sparse', shape, dtype, nnz, format, sparsity, statistics, data}` where `statistics` are computed over nonzero values only and `data` is either COO triplets `{row, col, val}` (for small sparse matrices with nnz ≤ 10000) or `null` (lazy-loaded, for large sparse matrices). The tree view shows a `diff` icon with a rich tooltip (nnz, density, nonzero min/max/mean). The webview renders a dedicated sparse-matrix preview. The save pipeline rebuilds sparse matrices via `_json_to_sparse` (COO → CSR/CSC based on format). Small sparse round-trip verified. Large sparse matrices with `data=null` raise a clear error on save (cannot rebuild without inlined data).
- **Complex array preview threshold** — Complex arrays were inlined at the same 1M-element threshold as real arrays, but each complex element expands to ~80 bytes of JSON (`{real, imag, _type}`) vs ~8 bytes for a real float — a 10× expansion. A 107K-element complex64 array (e.g. `Dict_r2c`) produced ~8.6 MB of JSON alone. Complex arrays now use a tighter 10000-element preview threshold; larger complex arrays are lazy-loaded with `data=null` but still carry full statistics.
- **Preview threshold reduction (1M → 50K)** — The default `max_preview_size` was reduced from 1,000,000 to 50,000 elements. The old 1M threshold allowed 256×256 image arrays (65536 elements, common in MRI) to be fully inlined, and files with many such arrays (e.g. `push_50db_results.mat` with ~50 result structs) ballooned to 31 MB of JSON from a 10 MB MAT file. At 50K, 256×256 arrays become lazy-loaded (data=null with statistics); users can still load 2D slices on demand for visualization. This reduced total JSON across the 18-file GROG_Spiral_Package_mini test suite from **168 MB to 0.39 MB** (430× reduction), with `sc_grog_validation_results.mat` alone going from 68 MB to 0.03 MB of JSON.

### Changed

- **`onDidChangeCustomDocument` typed with `MatEditableDocument`** — the `CustomEditorProvider` contract requires `Event<CustomDocumentEditEvent<MatEditableDocument>>`; the previous untyped `CustomDocumentEditEvent` failed to compile. Both the provider's emitter and the document's own `onDidChange` are now generic.
- **Static document registry** — `MatFileEditorProvider.documents` (`Map<filePath, MatEditableDocument>`) lets the rename/delete/add commands look up the active document by file path without reaching into provider internals.

## [1.5.11] - 2026-06-28

### Added

- **Rich tree tooltips** — Hovering a variable in the sidebar now shows a Markdown tooltip with the full statistics block (min / max / mean / std / sparsity / NaN count) for arrays, field list for structs, and value for scalars. Previously the tooltip was a single-line plain string with only shape and dtype.
- **Extension public API** — `activate()` now returns a `MatrixSpyAPI` object so other extensions can call `parseMatFile(uri)` to parse a MAT file programmatically (returns the variable tree without opening an editor) and `openMatFile(uri)` to open a file in the MatrixSpy editor. Accessed via `vscode.extensions.getExtension<MatrixSpyAPI>(...)`.
- **Copy Variable Summary command** — Right-click any variable in the sidebar tree → "Copy Variable Summary" copies a formatted text summary (name, type, shape, dtype, full statistics block) to the clipboard. Registered as `matrixspy.copySummary` with a `view/item/context` menu contribution on the Variables view.

## [1.5.10] - 2026-06-28

### Added

- **exportData test suite** — `src/__tests__/exportData.test.ts` with 32 tests covering the real `convertToCSV` / `formatCSVValue` / `convertToNPY` / `convertToPNG` functions (previously `core.test.ts` tested local duplicate copies, not the production code). Covers CSV escaping (comma/quote/newline), complex number formatting (±imaginary, Inf), NaN/Inf pass-through, NPY magic/header/dtype/shape, 3D+ and complex rejection, PNG signature/IHDR dimensions, grayscale normalization, and uniform-value fallback.
- **PythonBridge protocol test suite** — `src/__tests__/pythonBridge.test.ts` with 12 white-box tests for the stdout protocol parser: ready handshake recognition, per-requestId response routing, per-requestId progress routing (no crosstalk), progress stage defaulting, final-response cleanup, partial-line buffering across chunks, multi-line chunk parsing, unparseable-line skipping, empty-line handling, unknown-requestId drop, and stdout buffer truncation (partial-tail preservation + no-newline drop).
- **CI pytest job** — `.github/workflows/ci.yml` now runs `pytest tests/ -v` in a dedicated `python-test` job. Previously CI only ran ruff + mypy on the Python code; the 40-test pytest suite was never exercised in CI.
- **CI cross-platform matrix** — the `typescript-compile` job now runs on ubuntu/macos/windows (`fail-fast: false`) instead of ubuntu-only, catching platform-specific issues in the Python-path fallback logic and module resolution.

### Fixed

- **NPY header length field** — `convertToNPY` wrote `10 + headerLen + padding` (including the 10-byte preamble) into the 2-byte header length field, but the NPY v1 spec requires just the header *string* length (`headerLen + padding`). NumPy readers would skip 10 bytes into the data section, corrupting every exported NPY file. The buffer allocation is also tightened to `10 + headerStrLen + data` (was 8 bytes too large with harmless trailing zeros). Exposed by the new exportData test suite.

### Changed

- **Pure export functions exported** — `convertToCSV`, `formatCSVValue`, `convertToNPY`, `convertToPNG` are now `export function` so they can be tested directly instead of via duplicate local copies.
- **core.test.ts deduplicated** — removed the local `convertToNPY` / `encodeGrayscalePNG` / `createChunk` copies (which contained the same NPY header-length bug) now that the real functions are tested in `exportData.test.ts`. Only the Message-types tests remain.
- **Dead STORAGE_KEYS removed** — `constants.ts` exported a `STORAGE_KEYS` map with `matViewer*` key names that was never imported anywhere and was stale after the v1.5.9 migration to `vscode.getState/setState` (which uses short keys like `displayMode`).

## [1.5.9] - 2026-06-28

### Changed

- **Unified webview state persistence** — all 26 `localStorage` reads/writes in the webview are migrated to `vscode.getState()` / `vscode.setState()` via `readState` / `persistState` helpers. `localStorage` is not scoped to the workspace and does not survive a panel dispose/reopen cycle; `vscode.setState` is the documented webview API for persisting state across hide/show. Persisted keys: `displayMode`, `viewMode`, `axis`, `slice`, `colormap`, `sidebarCollapsed`, `viewMode1D`, `theme`, plus the previously-migrated `showCount1D` / `showRows2D` / `showCols2D`.
- **Single colormap constant** — the built-in colormap name list existed twice (`BUILTIN_COLORMAP_NAMES` and `COLORMAP_LIST`) with identical contents. `COLORMAP_LIST` is removed; `getNextColormap` now cycles through `BUILTIN_COLORMAP_NAMES`. The duplicated `<option>` HTML in `render2DArray` and `renderNDArray` is extracted into a single `renderColormapOptions()` helper (built-in labels via `COLORMAP_LABELS` + custom colormaps from `COLORMAPS`).

### Fixed

- **Focus loss on control interaction** — `refreshPreview` now saves the active element's id and selection range before re-rendering and restores focus afterward. Previously, changing colormap / view mode / slice in table mode rebuilt the entire `mainContent.innerHTML`, dropping focus from the slider or select the user was still interacting with.

## [1.5.8] - 2026-06-28

### Changed

- **Daemon thread pool** — `daemon_main` now dispatches `load_file` / `load_slice` / `export_*` / `compare_files` to a `ThreadPoolExecutor` (4 workers) instead of processing sequentially. A long-running parse on one file no longer blocks a slice request for another. `HighPerfMatParser` is stateless (each call opens its own file), so concurrent access is safe. stdout writes are serialized by a `threading.Lock` so response lines never interleave. `ping` / `shutdown` stay on the main thread for immediacy.
- **Large-array statistics sampling** — arrays with >10M elements now use a deterministic 1M-element random sample (fixed seed for reproducibility) instead of computing exact `nanpercentile` / `nanstd` on the full array. This reduces blocking time from seconds to milliseconds for very large arrays. `memory_mb` stays exact (it's just `nbytes`). The result includes `note: 'Estimated from sample'` so the UI can indicate the estimate.
- **Sparsity without temporary array** — `_get_stats` now computes sparsity as `(arr.size - np.count_nonzero(arr)) / arr.size` instead of `np.count_nonzero(arr == 0) / arr.size`. This avoids materializing a temporary boolean array the same size as the input, halving peak memory for sparsity computation on large arrays.

### Fixed

- **Stale test assertions** — `test_serializer.py` expected NaN/Inf to be serialized as `None`, but the serializer returns `"NaN"` / `"Inf"` / `"-Inf"` strings (since v1.5.6). Tests updated to match actual behavior.
- **Daemon tests missed ready handshake** — `test_daemon.py` fixtures now consume the `{"action":"ready"}` handshake before yielding, and `read_result` skips progress messages to reach the final response. Previously the first `read_response` captured the ready signal and failed with `KeyError: 'success'`.

### Added

- **Statistics test suite** — `tests/unit/python/test_stats.py` with 12 tests covering sparsity correctness (all-zero, all-nonzero, mixed, integer, NaN handling), sampling path threshold, reproducibility, accuracy tolerance, complex arrays, and JSON serializability.

## [1.5.7] - 2026-06-28

### Changed

- **Per-requestId progress routing** — `PythonBridge` now keys progress callbacks by `requestId` in a `Map` instead of a single `onProgressCallback` field. Concurrent `load_file` calls (e.g. opening two MAT files at once) no longer deliver each other's progress events to the wrong webview. The public `setProgressCallback` method is removed; `parseFile` now accepts an optional `progressCallback` parameter.
- **Idle-only heartbeat** — the 30s heartbeat now skips its ping when there are pending requests, so a daemon busy parsing a large file is no longer killed by a false 5s heartbeat timeout. The request's own timeout is the liveness proof while busy; the ping only runs when the daemon is idle.
- **Dynamic request timeout** — `load_file` timeout is now `60s + 2s/MB` (capped at 300s) based on file size, instead of a flat 60s. `load_slice` uses 30s. This prevents false timeouts on large v7.3 files while keeping fast failure for stuck slice requests.
- **Safe stdout buffer truncation** — when the stdout buffer exceeds 64MB it now keeps the tail after the last newline (preserving the most recent in-progress response) instead of clearing everything, which previously caused large `load_file` responses to be lost mid-stream.
- **Tab switch refreshes sidebar & status bar** — `onDidChangeViewState` now restores the variable tree and status bar from `fileDataCache` for the newly-active file, so switching tabs no longer leaves the sidebar showing the previous file's variables.
- **Single-source tree data** — `MatVariableTreeDataProvider` no longer keeps a module-level `currentData` shadowing its instance `this.data`. The `setCurrentData` export is removed; `updateTreeData` now calls `setData` directly. This eliminates the state-inconsistency risk where `setData` updated the instance but `setCurrentData` updated the module global.

## [1.5.6] - 2026-06-28

### Fixed

- **Status bar memory display** — `varInfo.memory_mb` was always `null` because the webview read `value.stats` while the Python backend returns the field as `value.statistics`. Now checks both names so memory usage shows correctly in the status bar.
- **Wrong config key in error hint** — the "file too large" error suggested increasing `matrixspy.maxArrayElements`, which does not exist. Corrected to `matrixspy.maxFileSizeMB`.
- **Mypy CI bypass** — removed `|| true` from the mypy step so type-check failures actually block CI.

### Changed

- **True LRU slice cache** — `sliceCache` rewritten from a plain object (FIFO eviction) to a `Map` with delete-and-re-insert on access, so frequently viewed slices survive eviction instead of being dropped in insertion order.
- **Windows Python interpreter fallback** — `checkDependencies` now tries the configured path, then platform-appropriate candidates (`python`, `py`, `python3` on Windows; `python3`, `python` elsewhere). The `PythonBridge.pythonPath` getter also maps the default `python3` to `python` on Windows so the daemon starts with the right interpreter. This eliminates the misleading "Python not found" error for Windows users who never touched the setting.
- **CI runs tests and lint** — the `typescript-compile` job now executes `npm run lint` and `npm test` in addition to `tsc`, so regressions are caught before packaging.
- **Tighter `.vscodeignore`** — excludes `tsconfig.eslint.json`, `jest.config.js`, `webview-dist/**`, and `__tests__/**` from the packaged VSIX to reduce extension size.

### Added

- **Web Worker cleanup on unload** — the render Worker is now `terminate()`d on `window.unload`, preventing Worker leaks when MAT file panels are repeatedly opened and closed with `retainContextWhenHidden: false`.

## [1.5.5] - 2026-06-22

### Security

- **CSP nonce for Setup Wizard and Compare Panel webviews** — prevents XSS attacks from injected scripts/styles.
- **Hardened shell argument quoting** — platform-specific quoting (POSIX vs cmd.exe) that rejects embedded metacharacters to prevent command injection.

### Correctness

- **PythonBridge config hot-reload** — `pythonPath` now read from config on each call; daemon auto-restarts when interpreter changes.
- **Multi-editor message listeners** — `CustomEditorProvider` now uses `Map<filePath, Disposable>` so each open MAT file keeps its own listener; fixes multi-tab slice loading.
- **exportAll sentinel detection** — uses `exportAll === true` instead of fragile label string matching.
- **New `maxFileSizeMB` setting** — range 1–4096 MB; `maxDataSize` deprecated with migration message.
- **Deprecate `enableImage`** — setting never read by code; marked deprecated to avoid user confusion.

### UX

- **Status bar command dynamic switching** — opens file when environment ready, Setup Wizard when not.
- **Keybinding conflict avoidance** — changed from `Cmd/Ctrl+Shift+E/D/R/M` to `Cmd/Ctrl+Alt+E/D/R/M`.
- **Command palette coverage** — `openRecent`, `compareFiles`, etc. now appear in command palette menu.
- **Export format memory** — placeholder shows last-used format hint after first export.
- **Webview toolbar Export button** — 📤 button in header triggers unified export flow.
- **Setup Wizard auto-test** — environment auto-tested after install terminal closes; status updates automatically.

### i18n

- **Localized generateCode, compareFiles, walkthroughCommands, Setup Wizard** — all user-facing strings now use `localize()`.

### Cleanup

- **Non-blocking activation** — `checkAndShowWelcome` runs fire-and-forget; Python check no longer delays command/view availability.
- **Removed dead code** — 6 unused per-format export functions, 6 dead NLS entries, 2 unused `WebviewMessage`/`WebviewResponse` types.
- **Fixed CHANGELOG telemetry default** — corrected "default: enabled" to "default: disabled".
- **Fixed walkthrough keybinding reference** — updated from `Shift+E` to `Alt+E`.

## [1.5.4] - 2026-06-08

### Added

- **Recent files history**: `MatrixSpy: Open Recent MAT File` command shows last 10 opened files.
- **Full-size interactive histogram**: Expand Histogram button opens SVG histogram with adjustable bins, log Y axis, hover tooltips, and median line.
- **Mini histogram SVG rewrite**: Distribution preview now uses SVG instead of Canvas for crisp Retina rendering.

### Fixed

- **Histogram blur**: Both mini and full histograms rewritten from Canvas to SVG for sharp rendering on all displays.
- **Expand Histogram button**: Fixed `state.currentStats` not being stored, causing the button to do nothing.

## [1.5.3] - 2026-06-08

### Added

- **Matrix value search**: click 🔍 in toolbar to search by condition (`> 1e6`, `== NaN`, `< 0`, `Inf`, etc.). Matches are highlighted on heatmap (yellow dots) and table (yellow cells).
- **Global keybindings**: `Cmd/Ctrl+Shift+M` open file, `Cmd/Ctrl+Shift+E` export CSV, `Cmd/Ctrl+Shift+R` refresh, `Cmd/Ctrl+Shift+D` compare files.

## [1.5.2] - 2026-06-08

### Added

- **Heatmap pixel tooltip**: hover over any pixel in the heatmap to see row, column, and value. NaN/Inf/complex values are properly displayed.
- **Right-click copy menu (Table)**: copy cell value, current row, current column, or entire table as CSV.
- **Right-click copy menu (Heatmap)**: copy pixel value or position with value.

## [1.5.1] - 2026-06-05

### Changed

- **1D Chart: SVG rewrite** — replaced Canvas-based line chart with SVG rendering. The chart is now vector-based, auto-adapts to any DPI, and visually integrates with the VS Code webview. Added gradient area fill, dashed grid lines, and hover tooltip.
- **Theme switching** — added Light / Dark / Auto theme buttons in the Settings panel (below Version info). Switching themes smoothly transitions all UI colors with 0.4s cubic-bezier animation. Theme buttons feature hover lift, active glow, and icon pop animations.

## [1.5.0] - 2026-06-03

### Added

- **MAT File Diff/Compare** — new `matrixspy.compareFiles` command (right-click a .mat file → "Compare with...") to compare two .mat files side by side. Shows variable-level additions, deletions, modifications, and unchanged entries. For modified numeric arrays, computes the difference matrix (second − first) and renders it with an RdBu diverging colormap. Diff statistics (min, max, mean, std, abs mean) are displayed alongside the visual diff.
- **i18n Internationalization** — added multi-language support using `vscode-nls`. All command titles and configuration descriptions in `package.json` now use `%key%` references resolved via `package.nls.json` (English) and `package.nls.zh-cn.json` (Chinese). User-facing messages in `extension.ts`, `exportData.ts`, and `CustomEditorProvider.ts` are localized through `vscode-nls` message bundles.

## [1.4.2] - 2026-06-03

### Added

- Optional anonymous telemetry — uses `@vscode/extension-telemetry` to send anonymized usage events (file loaded, variable selected, export completed, errors). Controlled by the `matrixspy.enableTelemetry` setting (default: disabled). No data is sent unless the user explicitly opts in.
- Centralized state management Store — new `MatViewerStore` class wraps webview state with `get`/`set`/`subscribe`/`snapshot`/`undo`/`redo`/`persist`/`restore` methods. State is persisted via `vscode.setState()` and automatically synced with the existing `state` object.
- Undo/Redo keyboard shortcuts — `Ctrl+Z` / `Cmd+Z` to undo, `Ctrl+Shift+Z` / `Cmd+Shift+Z` to redo view state changes (display mode, colormap, axis, variable selection). Up to 50 history entries.

## [1.4.1] - 2026-06-03

### Added

- Web Worker canvas rendering — moves heavy colormap LUT application and pixel computation to an inline Web Worker (Blob URL) for matrices with >500K elements, keeping the main thread responsive. Falls back to main-thread rendering if Worker creation fails.
- ROI Selection Measurement — new ROI button (⬚) in the image toolbar toggles region-of-interest mode. Drag on the canvas to draw a selection rectangle; on release, a floating stats panel shows Mean, Std, Min, Max, and Count for the selected region. Press Escape or click the ROI button again to dismiss.

## [1.4.0] - 2026-06-03

### Added

- 1D Line Chart View — new Canvas 2D line chart for 1D arrays with X/Y axes, grid lines, mouse hover tooltip, zoom (scroll wheel), and pan (drag). Toggle between Grid and Chart views via tabs.
- Table Virtual Scrolling — virtual scrolling for 2D and 3D tables with >200 rows, rendering only visible rows ± buffer for smooth performance on large matrices. Fixed header row preserved.
- Breadcrumb Navigation — breadcrumb path bar shown at top when navigating into nested structs. Each segment is clickable to navigate back.

## [1.3.19] - 2026-06-01

### Added

- Generate Python Code command — select a variable and generate a ready-to-run Python script with `scipy.io.loadmat` + `matplotlib` visualization code, opened in a new editor tab

## [1.3.18] - 2026-06-01

### Added

- Excel (.xlsx) export command — export any variable to Excel format via `matrixspy.exportXLSX` command (requires `openpyxl` Python package; shows install prompt if missing)

## [1.3.17] - 2026-05-30

### Fixed

- Critical bug: `builtInNames` variable was undefined in `renderNDArray`, causing 3D+ tensor views to crash — now extracted as global `BUILTIN_COLORMAP_NAMES`
- Critical bug: `_process_value(None)` returned string `"None"` instead of `null`, causing v7.3 HDF5 struct fields to display as "None" — now returns `null` so h5py fallback can correctly fill the data

### Changed

- Improved mini-histogram: bars now use colormap colors instead of confusing percentile lines; only median line shown as dashed; added "Distribution" title and min/max axis labels
- Improved colorbar: cleaner border style, wider label area
- Removed ROI selection feature (not essential)

## [1.3.16] - 2026-05-30

### Added

- Custom colormap support — define your own colormaps in VS Code settings (`matrixspy.customColormaps`) as key-point arrays; they appear in the colormap selector alongside built-in options
- Fixed duplicate colormap options in the selector dropdown

## [1.3.15] - 2026-05-30

### Added

- Direction-aware slice prefetching — detects forward/backward scroll direction and prefetches 3 slices in the scroll direction + 1 in the opposite direction, improving cache hit rate during sequential browsing
- Contributing guide (`.github/CONTRIBUTING.md`) and GitHub Issue templates (bug report + feature request)

## [1.3.14] - 2026-05-30

### Added

- Slice drag real-time refresh — removed debounce for arrays with data (instant rendering), added LRU slice cache (10 entries) and prefetch mechanism (±2 adjacent slices) for large files without data
- HDF5 export command — export any variable to HDF5 format with gzip compression via `matrixspy.exportHDF5` command

## [1.3.13] - 2026-05-30

### Added

- Colorbar display next to image canvas — shows colormap gradient with min/max/mid value labels
- Mini histogram in statistics panel — estimated distribution from percentile data with percentile markers

## [1.3.12] - 2026-05-30

### Added

- ARIA accessibility attributes for sidebar tree (`role="tree"`, `role="treeitem"`, `aria-expanded`), canvas (`role="img"`), range inputs (`aria-label`), and toolbar buttons
- Actionable error hints in webview — when Python is missing, packages are not installed, or file is too large, the error message now includes specific fix instructions

## [1.3.11] - 2026-05-30

### Fixed

- Fixed v7.3 nested HDF5 groups showing "None" for child datasets — added recursive `_fill_none_from_hdf5` / `_fill_none_in_struct` to replace all None values with h5py direct reads
- Fixed content still not being copyable in webview — changed to `user-select: text` on `.main-content *` with exclusions for canvas/buttons

## [1.3.10] - 2026-05-30

### Fixed

- Fixed v7.3 HDF5 files with non-standard MATLAB types (float32, int64, etc.) showing "None" — now falls back to h5py direct read when mat73 returns None
- Fixed webview content not being selectable/copyable — added `user-select: text` to main content area

## [1.3.9] - 2026-05-30

### Added

- CI auto-publish to Open VSX on push to main branch (requires `OPEN_VSX_TOKEN` secret in GitHub repo settings)

## [1.3.8] - 2026-05-30

### Fixed

- Fixed 4D+ tensor images not rendering — replaced `get3DSlice` with `getNDSlice` that supports arbitrary dimensionality via recursive slice extraction and automatic flattening to 2D
- Removed axis selector limit of 4 — all dimensions are now visible in the dropdown

## [1.3.7] - 2026-05-30

### Added

- TypeScript unit tests with Jest — 10 test cases covering NPY encoding, PNG encoding, and message type validation

## [1.3.6] - 2026-05-30

### Added

- Loading progress feedback for large files — Python daemon sends progress events (detecting format → parsing structure → loading variables → generating preview) and webview displays an animated progress bar with stage labels

## [1.3.5] - 2026-05-30

### Changed

- Typed `CustomEditorProvider.createMessageHandler` with `WebviewToExtension` discriminated union from `types/messages.ts`
- Typed `postMessage` calls with `ExtensionToWebview` union type for compile-time message safety

## [1.3.4] - 2026-05-30

### Added

- Python input validation with `dataclass` for daemon requests (`LoadFileRequest`, `LoadSliceRequest`) — invalid requests now return `VALIDATION_ERROR` code
- `MatParseError` exception class with error codes (`FILE_NOT_FOUND`, `DEPENDENCY_MISSING`, `MEMORY_LIMIT`, `INVALID_FORMAT`) for structured error handling

## [1.3.3] - 2026-05-30

### Changed

- Refactored `handleMessage()` into separate handler functions (`handleFileLoaded`, `handleSliceLoaded`, `handleShowVariable`, `handleError`) for better readability
- Added `types/messages.ts` with discriminated union type definitions for webview-extension communication

## [1.3.2] - 2026-05-30

### Fixed

- Fixed `require('zlib')` runtime imports in exportData.ts — moved to top-level `import * as zlib from 'zlib'`
- Added `enablement` condition to `refreshVariables` command — only enabled when a MAT file is active
- Replaced `var` with `const`/`let` in `buildLUT()` function for code consistency

## [1.3.1] - 2026-05-30

### Fixed

- Fixed version fallback in CustomEditorProvider from '1.2.1' to '1.3.1'
- Fixed canvas transform state (rotation/flip) not resetting when loading a new file
- Fixed Window/Level sliders not resetting to defaults when loading a new file

## [1.3.0] - 2026-05-24

### Added

- **9 new colormaps**: Hot, Jet, Turbo, Coolwarm, RdBu — in addition to existing Grayscale, Viridis, Inferno, Plasma. All precomputed as LUT for zero performance cost
- **Keyboard shortcuts**: Arrow keys / `[` `]` for slice navigation, `+` `-` `0` for zoom, `T`/`I` for view mode toggle, `C`/`Shift+C` for colormap cycling
- **Status bar integration**: Displays current file name, variable count, active variable name, shape, dtype, and memory usage in the VS Code status bar
- **Variable search & filter**: Search box in the sidebar with fuzzy name matching and `type:` prefix filtering (e.g., `type:struct`). Matching text is highlighted
- **Image enhancement controls**: Window/Level sliders for contrast stretching, rotate left/right buttons (90° increments), horizontal/vertical flip buttons
- **New export formats**: NumPy `.npy` (binary) and `.png` (grayscale image) export, in addition to existing CSV and JSON

### Changed

- Export commands now support 4 formats: CSV, JSON, NPY, PNG
- Sidebar tree items highlight matched search terms with `<mark>` styling

## [1.2.1] - 2026-05-15

### Architecture

- **Persistent Python Daemon**: Replaced per-request process spawning with a single persistent daemon process communicating via stdin/stdout JSON-RPC. Slice loading time reduced from ~500ms to ~20ms
- **Heartbeat mechanism**: 30s ping/pong keepalive with automatic daemon restart on crash
- **Graceful shutdown**: `dispose()` sends `shutdown` signal before process termination

### Security

- **Python injection prevention**: All IPC now uses stdin JSON-RPC instead of command-line arguments, eliminating shell injection risk
- **CSP nonce hardening**: Replaced `unsafe-inline` with per-request nonce-based Content Security Policy
- **Resource limits**: Added `MAX_ARRAY_ELEMENTS = 100,000,000` check to prevent memory exhaustion from malicious MAT files

### Features

- **Enhanced statistics panel**: Added percentiles (P5/P25/P50/P75/P95), NaN count, Inf count, sparsity ratio, and memory usage (MB)
- **VS Code native theme support**: Replaced all custom CSS variables with VS Code native CSS variables, ensuring correct appearance in all themes (dark/light/high contrast) without manual switching

### Engineering

- **Python unit tests**: 28 pytest tests covering v5 parsing, HDF5 parsing, NaN/Inf serialization, and daemon JSON-RPC communication
- **GitHub Actions CI**: Automated pipeline with Python 3.10/3.11/3.12 matrix, ruff linting, TypeScript compilation, and VSIX packaging
- **Python linting**: Added type annotations, ruff checks pass, removed unused variables
- **Daemon bug fix**: Changed `for line in stdin:` to `while True: line = stdin.readline()` — the iterator's read-ahead buffer blocks on pipes

### Removed

- Manual theme switching UI (Dark/Light/Auto buttons) — now uses VS Code native theme
- All hardcoded CSS color values — replaced with VS Code CSS variables
- `test_output.json` debug artifact deleted and added to `.gitignore`

## [1.2.0] - 2026-05-15

### Security

- Fixed XSS vulnerability: all user data (variable names, string values, struct field names) is now HTML-escaped before insertion into the DOM
- Added Content-Security-Policy (CSP) meta tag to the webview

### Fixed

- Fixed critical memory leak: `onDidReceiveMessage` was re-registered on every file retry
- Fixed export commands (CSV/JSON) not working in custom editor context
- Fixed infinite retry loop on timeout errors — now limited to 3 retries with exponential backoff
- Fixed missing `selectSidebarVariable` function causing click errors in the sidebar
- Fixed `refreshVariables` command not actually refreshing data
- Fixed `loadSlice` process leak: timeout now properly kills the Python subprocess
- Fixed GitHub link in webview not working due to CSP restrictions — now opens in external browser
- Fixed `simplify_cells=True` losing cell array structure — changed to `False`
- Fixed NaN/Inf values causing JSON serialization failures
- Fixed HDF5 large dataset stats loading entire array into memory — now uses sampling
- Fixed 4D+ tensors displaying raw JSON instead of proper visualization
- Fixed empty arrays showing blank content
- Fixed ESLint configuration with duplicate parserOptions/plugins entries

### Performance

- Canvas rendering now uses `requestAnimationFrame` instead of `setTimeout(..., 0)`
- Added `scheduleCanvasRender` with dirty flag to prevent duplicate renders
- Slice slider now debounced at 50ms to avoid excessive Python process spawning
- Sidebar tree preserves `expandedPaths` state across re-renders
- Image viewer now has `overflow: auto` with `max-height: 600px`
- HDF5 stats use sampling for datasets > 1M elements

### Added

- **Image zoom controls**: +/- buttons and 1:1 reset for tensor visualization
- **Adaptive image sizing**: small tensors auto-upscaled to min 200px, large tensors fit container
- **Zoom persistence**: zoom level is preserved when switching slices/axis/view mode
- **4D+ tensor support**: proper visualization for any dimensionality (not just 3D)
- **Cross-platform venv support**: Windows `Scripts/activate` vs Unix `bin/activate`
- **Python CLI argument validation**: `--help`, file existence checks, parameter completeness
- **Complete type definitions**: `SliceResult`, `WebviewMessage`, `WebviewResponse`, `ErrorCode`
- **Constants module**: `COMMANDS`, `CONFIG_KEYS`, `STORAGE_KEYS`, `DATA_TYPES`, `VIEW_MODES`
- **Retry utility**: `withRetry()` with exponential backoff support

### Changed

- Python process management: SIGTERM → 3s timeout → SIGKILL (was immediate SIGKILL)
- `PythonBridge` now implements `Disposable` with proper cleanup
- `errorHandler` completely rewritten with typed errors and retry logic
- `MatVariableTreeDataProvider` no longer relies on module-level mutable state
- `exportData` commands simplified — removed unused `pythonBridge` parameter
- Webview HTML uses `vscode.postMessage` + `vscode.env.openExternal` for external links
- CSS: `.app` flex direction unified to `row` (removed duplicate definition)

### Removed

- Deleted unused files: `mat_parser.py`, `scipy_parser.py`, `hdf5_parser.py`, `json_serializer.py`, `lazy_loader.py`, `mri_tools.py`, `fileHelper.ts`
- Removed unused npm dependency: `await-lock`
- Removed empty directories: `python/parsers/`, `python/serializers/`, `python/utils/`
- Removed all `console.log`/`console.warn`/`console.error` from production webview code

## [1.1.2] - 2026-04-24

### Fixed

- Fixed v7.3 (HDF5) MAT file parsing failure — now uses h5py directly instead of mat73
- Fixed NaN/Inf JSON serialization errors in edge case files
- Fixed HDF5 version detection for binary file headers
- Fixed `_get_stats` returning NaN values that broke JSON output

### Changed

- Modernized webview architecture with modular CSS/JS/HTML
- Removed redundant TreeDataProvider and unused webviewMessageHelper
- Added colormap support, histograms, and sparkline visualizations

## [1.1.1] - 2026-04-20

- Welcome page with dependency check
- Auto-detect Python and required packages
- Simplified project structure

## [1.1.0] - 2026-04-07

### Added

- Multi-level Tree Navigation: expandable/collapsible tree structure for nested structs
- Lazy Loading for 3D Tensors: on-demand slice loading for large arrays
- v7.3 MAT File Support: full HDF5 format support

### Fixed

- Fixed 3D tensor visualization showing black canvas
- Fixed HTML structure corruption due to duplicate `<script>` tags
- Fixed `acquireVsCodeApi()` not being initialized
- Fixed parsing errors for struct variables with mixed-type arrays
- Fixed `_get_stats` failing on non-numeric arrays
- Fixed empty data causing frontend crashes

### Performance

- Reduced initial load time and JSON payload size
- Slice loading optimized

## [1.0.1] - 2026-04-05

- Fixed configuration namespace from 'matViewer' to 'matrixspy'
- Updated terminology from 'MRI data' to 'image mat data'
- Improved extension description

## [1.0.0] - 2026-04-05

- Initial release
