# Contributing to MatrixSpy

Thank you for your interest in contributing to MatrixSpy! This guide will help you get started.

## Development Environment

Use Node.js 22, Python 3.11 or 3.13, and VS Code 1.85 or later. Start in the project root.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r extension/python/requirements.txt -r tests/requirements-ci.txt
python -m pytest tests
ruff check extension/python
mypy --ignore-missing-imports --check-untyped-defs extension/python/high_perf_parser.py
(cd extension && npm ci && npm run compile && npm run lint && npm test -- --runInBand && npm run package)
node tests/native/verify_bridge.cjs tests/native/fixtures "$(command -v python)"
python tests/roundtrip/verify.py
```

Run the [webview checks](../tests/webview/README.md) after UI changes. See the [round-trip instructions](../tests/roundtrip/README.md) for optional MATLAB verification. Launch the extension development host from VS Code to debug. On Linux CI, the VSIX is also tested in a separate VS Code profile under Xvfb.

## Commit Convention

Follow [Conventional Commits](https://www.conventionalcommits.org/):

- `feat:` New feature
- `fix:` Bug fix
- `perf:` Performance improvement
- `docs:` Documentation change
- `refactor:` Code refactoring
- `test:` Test addition or modification
- `chore:` Build or tooling change

## Pull Request Process

1. Fork the repository and create a feature branch
2. Make your changes with clear commit messages
3. Ensure `npm run compile` passes without errors
4. Submit a pull request with a description of the changes

## Code Style

- TypeScript: Follow existing patterns in the codebase
- Python: Follow PEP 8, use type annotations
- No unnecessary comments — keep code self-documenting
