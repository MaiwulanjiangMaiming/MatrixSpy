"""Small deterministic inputs for the headless plane and comparison tests."""

from pathlib import Path
import sys

import numpy as np
from scipy.io import savemat


def generate(folder: Path):
    y, x = np.mgrid[-1:1:96j, -1:1:128j]
    volume = np.zeros((96, 128, 7, 4), dtype=np.complex64)
    for k in range(7):
        for t in range(4):
            amplitude = np.exp(-2 * (x**2 + y**2)) * np.cos(
                20 * (x**2 + y**2) + 0.38 * k - np.pi * t / 4
            )
            volume[:, :, k, t] = amplitude * np.exp(1j * (3 * np.pi * x + 4 * y))
    image = np.arange(640 * 512).reshape((640, 512)).astype("float64")
    data = {
        "signal": volume,
        "image": image,
        "vector": np.sin(np.arange(120) / 7),
        "uint": np.array(
            [[9007199254740993, 9007199254740994], [1, 2]], dtype="uint64"
        ),
        "info": {"weights": np.array([1, 2, 3])},
    }
    savemat(folder / "scan.mat", data)
    volume[17, 51, 3, 1] = np.nan
    volume[55:67, 34:46, 4, 2] += 2j
    volume[61, 41, 4, 2] += 4j
    savemat(folder / "repeat.mat", data)


if __name__ == "__main__":
    generate(Path(sys.argv[1]))
