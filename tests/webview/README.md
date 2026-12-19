# MatrixSpy Webview checks

The default Jest suite loads the generated viewer HTML in jsdom and checks the
message protocol, cache invalidation, array indexing, search and precision.
Run it from the repository root with the extension's dependencies installed.

```sh
npm --prefix extension test -- --runInBand --runTestsByPath src/__tests__/webview.test.ts
```

The optional smoke test runs Chromium's headless shell at 680 × 1120,
380 × 820 and 1240 × 900. It substitutes the VS Code message channel and
theme variables. It uses the compiled viewer, comparison panel, PythonBridge
and Python daemon. Each run reads the MATLAB-generated examples under
`tests/native/fixtures`, creates additional synthetic MAT files in a fresh
temporary directory and removes the temporary files when done. It checks
one cell's raw value, path and coordinates on each of the 81 planes covered
by `tests/native/verify_bridge.cjs`. No user files or VS Code windows are needed.

Use Node 20+ and a Python environment containing
`extension/python/requirements.txt`. The commands below install Playwright
outside the project and save screenshots under the temporary directory.

```sh
npm --prefix extension run compile
scratch="$(mktemp -d)"
npm install --prefix "$scratch" --ignore-scripts --no-audit --no-fund playwright-core@1.66.0
"$scratch/node_modules/.bin/playwright-core" install chromium --only-shell
NODE_PATH="$scratch/node_modules" node tests/webview/smoke.cjs "$(command -v python3)" "$scratch/screens"
```

Omit the screenshots argument for a run without saved images. To check a
packaged build, append the extracted VSIX `extension/` path after the
screenshots argument. A failed assertion, browser error or CSP violation
returns a nonzero exit code.
