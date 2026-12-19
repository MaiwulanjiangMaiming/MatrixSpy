"""Isolated release smoke test. Run under xvfb on Linux CI with VS Code installed."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import zipfile

import numpy as np
from scipy.io import savemat


def prepare(root, package):
    with zipfile.ZipFile(package) as archive:
        archive.extractall(root)
    profile = root / "profile/User"
    profile.mkdir(parents=True)
    (root / "extensions").mkdir()
    settings = {
        "telemetry.telemetryLevel": "off", "update.mode": "none",
        "extensions.autoUpdate": False, "extensions.autoCheckUpdates": False,
        "workbench.startupEditor": "none", "window.restoreWindows": "none",
        "window.title": "MatrixSpy 2 · QA", "matrixspy.pythonPath": sys.executable,
        "workbench.editor.enablePreview": False, "chat.disableAIFeatures": True,
        "workbench.secondarySideBar.defaultVisibility": "hidden",
    }
    (profile / "settings.json").write_text(json.dumps(settings))
    shutil.copyfile(Path(__file__).with_suffix(".js"), root / "smoke.js")
    savemat(root / "smoke.mat", {"demo": np.arange(24).reshape(2, 3, 4)})
    savemat(root / "other.mat", {"x": 42.0})


def main():
    if not sys.platform.startswith("linux"):
        raise SystemExit("This CI launcher requires a Linux virtual display.")
    with tempfile.TemporaryDirectory(prefix="matrixspy-host-") as tmp:
        root = Path(tmp)
        prepare(root, sys.argv[1])
        subprocess.run([
            "code", "--new-window", f"--user-data-dir={root}/profile", f"--extensions-dir={root}/extensions",
            "--skip-welcome", "--skip-release-notes", "--disable-telemetry", "--disable-updates", "--disable-gpu",
            f"--extensionDevelopmentPath={root}/extension", f"--extensionTestsPath={root}/smoke.js", "--wait",
        ], cwd=root, check=True, timeout=180)
        result = json.loads((root / "result.json").read_text())
        print(result)
        assert result["passed"]


if __name__ == "__main__":
    main()
