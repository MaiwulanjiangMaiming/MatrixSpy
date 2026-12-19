"""Reproducible local synthetic HDF5 benchmark. No GUI or user data."""
import argparse
import base64
import json
import resource
import sys
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

import h5py
import numpy as np

arguments = argparse.ArgumentParser()
arguments.add_argument("--backend", type=Path, default=Path(__file__).resolve().parents[2] / "extension/python")
arguments.add_argument("--legacy", action="store_true", help="Map the pre-2.0 reader's reversed axes")
options = arguments.parse_args()
sys.path.insert(0, str(options.backend))
from high_perf_parser import HighPerfMatParser


def timed(call):
    start = time.perf_counter()
    result = call()
    assert result["success"], result
    return result, (time.perf_counter() - start) * 1000


def run(directory, compression):
    file = str(directory / "synth.mat")
    rng = np.random.default_rng(42)
    with h5py.File(file, "w", userblock_size=512) as f:
        ds = f.create_dataset("vol", shape=(192, 160, 256), dtype="float32",
                              chunks=(1, 160, 256), compression=compression)
        ds.attrs["MATLAB_class"] = np.bytes_("single")
        for i in range(192):
            ds[i] = rng.random((160, 256), dtype=np.float32)
    with open(file, "r+b") as f:
        f.write(b"MATLAB 7.3 MAT-file, HDF5 schema 1.00 .".ljust(116, b" ")+bytes(8)+b"\x00\x02IM")
    orig = h5py.Dataset.__getitem__
    reads = []

    def count(ds, key, *args, **kwargs):
        result = orig(ds, key, *args, **kwargs)
        if ds.name == "/vol":
            reads.append(result.nbytes)
        return result

    for axis in (2, 1, 0):
        parser = HighPerfMatParser()
        _, elapsed = timed(lambda: parser.parse_file(file))
        query = lambda i: parser.load_slice(file, "vol", 2-axis if options.legacy else axis, i)
        reads.clear()
        with patch.object(h5py.Dataset, "__getitem__", count):
            frame, first = timed(lambda: query(0))
        data = frame["data"]
        values = np.frombuffer(base64.b64decode(data["encoded_data"]), dtype="float32").reshape(data["shape"])
        with h5py.File(file) as f:
            wanted = f["vol"][tuple(0 if i == 2-axis else slice(None) for i in range(3))]
        np.testing.assert_array_equal(values if options.legacy else values.T, wanted)
        latencies = [timed(lambda: query(i))[1] for i in range(1, 24)]
        _, cached = timed(lambda: query(23))
        if hasattr(parser, "close_file"):
            parser.close_file(file)
            assert not parser._slice_cache and not parser._slice_resp_cache
        print(json.dumps({
            "legacy": options.legacy, "compression": compression, "axis": axis,
            "open_ms": round(elapsed, 3), "first_ms": round(first, 3),
            "first_array_bytes": sum(reads), "actual_plane_bytes": wanted.nbytes,
            "next_worst_ms": round(max(latencies), 3), "next_p50_ms": round(float(np.median(latencies)), 3),
            "next_p95_ms": round(float(np.percentile(latencies, 95)), 3),
            "cached_ms": round(cached, 3),
            "process_peak_mib": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss /
                                      (2**20 if sys.platform == "darwin" else 1024), 1)
        }), flush=True)


with tempfile.TemporaryDirectory() as tmp:
    for codec in (None, "gzip"):
        run(Path(tmp), codec)
