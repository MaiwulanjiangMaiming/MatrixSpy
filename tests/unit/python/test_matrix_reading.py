"""Regression coverage for logical axes, bounded reads, precision, and the actual daemon."""

import base64
import contextlib
import io
import json
from pathlib import Path
import threading
from unittest.mock import patch

import h5py
import numpy as np
import pytest
import scipy.io as sio
import scipy.sparse as sparse

import high_perf_parser as backend
from matrix_read import load_variable
from matrix_write import fingerprint


def _decoded(result):
    assert result["success"], result.get("error")
    data = result["data"]
    dtype = np.dtype(data["encoding"]).newbyteorder("<")
    raw = np.frombuffer(base64.b64decode(data["encoded_data"]), dtype=dtype)
    if data["complex"]:
        raw = raw.view("<c8" if dtype.itemsize == 4 else "<c16")
    return raw.reshape(data["shape"])


@pytest.mark.parametrize("version", ["plain_hdf5", "matlab_hdf5", "level5", "compressed"])
@pytest.mark.parametrize("complex_data", [False, True])
def test_native_planes_and_columns(parser, tmp_path, version, complex_data):
    path = str(tmp_path / "test.mat")
    array = np.arange(31 * 41 * 43, dtype=np.float32).reshape((31, 41, 43))
    if complex_data:
        array = array + 1j * (array + 10)
    if version in ("level5", "compressed"):
        sio.savemat(path, {"D": {"vol": array}}, do_compression=version == "compressed")
    else:
        with h5py.File(path, "w") as f:
            if version == "matlab_hdf5":
                data = array.T
                if complex_data:
                    data = np.empty(array.T.shape, dtype=[("real", "<f4"), ("imag", "<f4")])
                    data["real"], data["imag"] = array.real.T, array.imag.T
                f.create_dataset("D/vol", data=data).attrs["MATLAB_class"] = np.bytes_("single")
            else:
                f.create_dataset("D/vol", data=array)
    d = parser.parse_file(path)["data"]["D"]["vol"]
    assert d["shape"] == list(array.shape)
    assert d["complex"] == complex_data
    assert d["data"] is None
    for axis, length in enumerate(array.shape):
        for index in (0, 1, length - 1):
            plane = _decoded(parser.load_slice(path, "D.vol", axis, index))
            np.testing.assert_equal(plane, array.take(index, axis=axis))
    assert not parser.load_slice(path, "missing.vol", 0, 0)["success"]


def test_hdf5_selection_size_and_empty(parser, tmp_path, monkeypatch):
    path = str(tmp_path / "data.mat")
    with h5py.File(path, "w") as f:
        f.create_dataset("x", (192, 160, 256), "f4", chunks=(1, 160, 256)).attrs["MATLAB_class"] = (
            np.bytes_("single")
        )
        ds = f.create_dataset("empty", data=np.array([0, 5], dtype="uint64"))
        ds.attrs.update(MATLAB_empty=1, MATLAB_class=np.bytes_("double"))
        es = f.create_dataset("emptyStruct", data=np.array([1, 1], dtype="uint64"))
        es.attrs.update(MATLAB_empty=1, MATLAB_class=np.bytes_("struct"))
    sizes = []
    original = h5py.Dataset.__getitem__

    def count(ds, key, *a, **kw):
        arr = original(ds, key, *a, **kw)
        if ds.name == "/x":
            sizes.append(arr.nbytes)
        return arr

    monkeypatch.setattr(h5py.Dataset, "__getitem__", count)
    data = parser.parse_file(path)["data"]
    assert data["empty"]["shape"] == [0, 5] and data["empty"]["data"] == []
    assert data["emptyStruct"] == {"_type": "struct"}
    assert data["x"]["shape"] == [256, 160, 192]
    assert not sizes
    assert _decoded(parser.load_slice(path, "x", 2, 0)).shape == (256, 160)
    assert _decoded(parser.load_slice(path, "x", 2, 0)).shape == (256, 160)
    assert sizes == [163840]
    parser.close_file(path)
    _decoded(parser.load_slice(path, "x", 2, 0))
    assert sizes == [163840, 163840]


def test_cell_linear_indices_and_nested_reference(parser, tmp_path):
    path = str(tmp_path / "cells.mat")
    with h5py.File(path, "w") as f:
        cells = f.create_dataset("cells", (2, 2), dtype=h5py.ref_dtype)
        cells.attrs["MATLAB_class"] = np.bytes_("cell")
        for i in range(4):
            child = f.create_dataset(f"#refs#/{i}", data=np.full((3, 4, 5), i))
            child.attrs["MATLAB_class"] = np.bytes_("int64")
            cells[i // 2, i % 2] = child.ref
        nested = f.create_dataset("nested", (1, 1), dtype=h5py.ref_dtype)
        nested.attrs["MATLAB_class"] = np.bytes_("cell")
        nested[0, 0] = cells.ref
    data = parser.parse_file(path)["data"]
    assert data["cells"]["shape"] == [2, 2]
    assert data["cells"]["data"][1]["data"][0][0][0] == 1
    assert np.all(_decoded(parser.load_slice(path, "nested.{1}.{3}", 0, 0)) == 2)
    assert not parser.load_slice(path, "nested.{1}.{5}", 0, 0)["success"]


def test_precise_2d_and_4d_planes(parser, tmp_path):
    path = str(tmp_path / "data.mat")
    matrix = np.full((256, 256), 2**24 + 1, dtype=np.int32)
    volume = np.arange(5 * 1 * 6 * 7, dtype=np.uint64).reshape((5, 1, 6, 7)) + 2**53 + 1
    sio.savemat(path, {"image": matrix, "volume": volume, "row": matrix[0:1], "col": matrix[:, :1]})
    preview = parser.parse_file(path)["data"]
    assert preview["image"]["data"] is None
    assert preview["volume"]["shape"] == [5, 1, 6, 7]
    assert preview["volume"]["data"][0][0][0][0] == "9007199254740993"
    assert preview["col"]["original_shape"] == [256, 1]
    assert preview["row"]["original_shape"] == [1, 256]
    assert _decoded(parser.load_slice(path, "col", 0, 0)).shape == (256, 1)
    image = parser.load_slice(path, "image", 0, 0, precision="native", region=[3, 4, 20, 30], stride=2)
    np.testing.assert_equal(_decoded(image), matrix[3:23:2, 4:34:2])
    plane = parser.load_slice(
        path, "volume", 2, 5, axes=[3, 0], indices=[0, 0, 5, 0], precision="native", region=[2, 0, 4, 3]
    )
    np.testing.assert_equal(_decoded(plane), volume[:, 0, 5, :].T[2:6, :3])
    wrong = parser.load_slice(path, "volume", 0, 0, axes=[1, 1])
    assert not wrong["success"]


def test_fft_then_crop(parser, tmp_path):
    path = str(tmp_path / "fft.mat")
    x = np.arange(5 * 6, dtype=np.float64).reshape(5, 6)
    sio.savemat(path, {"x": x})
    for mode, op in (("fft", np.fft.fft2), ("ifft", np.fft.ifft2)):
        plane = parser.load_slice(
            path, "x", 0, 0, precision="native", transform=mode, region=[1, 2, 3, 3]
        )
        expected = np.fft.fftshift(op(np.fft.ifftshift(x)))
        np.testing.assert_allclose(_decoded(plane), expected[1:4, 2:5], atol=1e-12)


def test_level5_preserves_matlab_types_and_cells(parser, tmp_path):
    path = str(tmp_path / "data.mat")
    cell = np.array([[11, 12], [21, 22]], dtype=object)
    z = np.ones((3, 1), dtype=np.complex64) * (2 + 1j)
    sio.savemat(
        path,
        {
            "c": cell,
            "s": {"z": z, "flag": np.array([[False, True]])},
            "a": np.int16(5),
            "f": np.float32(1.5),
            "empty": np.empty((0, 5)),
        },
    )
    result = parser.parse_file(path)
    assert result["data"]["c"]["data"] == [11, 21, 12, 22]
    assert result["metadata"]["a"]["dtype"] == "int16"
    assert result["metadata"]["f"]["matlab_class"] == "single"
    assert result["data"]["empty"]["shape"] == [0, 5]
    assert load_variable(path, "s.flag").dtype == bool
    np.testing.assert_equal(load_variable(path, "s.z"), z)
    assert load_variable(path, "c.{2}").item() == 21


def test_sparse_and_complex_counts(parser, tmp_path):
    path = str(tmp_path / "sparse.mat")
    matrix = sparse.eye(10, format="csc", dtype=np.complex64) * (2 + 3j)
    sio.savemat(path, {"s": matrix})
    response = parser.parse_file(path)
    item = response["data"]["s"]
    assert item["size"] == 100 and item["nnz"] == 10 and item["sparsity"] == 0.9
    assert item["data"]["val"][0] == {"real": 2, "imag": 3, "_type": "complex"}
    json.dumps(response, allow_nan=False)
    stats = parser._get_stats(np.array([1 + 2j, complex(np.nan, 2), complex(np.inf, 1)]))
    assert stats["nan_count"] == stats["inf_count"] == 1
    periodic = parser._get_stats(np.tile([0.0, 1.0], 500000))
    assert periodic["percentiles"]["p50"] == 0.5 and periodic["percentiles"]["p95"] == 1
    vals = np.full(10_000_001, np.nan, dtype=np.float32)
    assert parser._get_stats(vals)["nan_count"] == len(vals)


def test_compare_values_and_tolerance(parser, tmp_path):
    first, second = (str(tmp_path / p) for p in ("a.mat", "b.mat"))
    x = np.array([2**63 + 1, 2**63 + 3], dtype=np.uint64)
    data = {
        "scalar": 1,
        "s": {"val": 1},
        "v": np.arange(3),
        "n": np.array([1.0, np.nan]),
        "u": x,
        "c": np.array([2 + 1j, 1 + 2j]),
        "empty": np.empty((0, 3)),
        "t": np.array([1.0, 2.0]),
        "message": "hello",
    }
    sio.savemat(first, data)
    sio.savemat(
        second,
        {
            **data,
            "v": np.arange(3).reshape(3, 1),
            "u": x + np.array([0, 1], dtype=np.uint64),
            "c": data["c"] + 10j,
            "t": data["t"] + 1e-6,
            "empty": np.empty((0, 3), dtype=np.uint8),
        },
    )
    result = parser.compare_files(first, second)
    assert result["modified"] == ["c", "empty", "t", "u", "v"]
    assert result["unchanged"] == ["message", "n", "s", "scalar"]
    details = result["diff_details"]
    assert details["u"]["diff_abs_max"] == 1
    assert details["u"]["max_index"] == [0, 1] and details["u"]["mismatch_count"] == 1
    assert details["c"]["diff_abs_mean"] == 10
    tolerant = parser.compare_files(first, second, atol=2e-6, equal_nan=False)
    assert "t" in tolerant["unchanged"] and "n" in tolerant["modified"]


def test_cache_concurrency_and_invalidation(parser, tmp_path):
    path = str(tmp_path / "data.mat")
    sio.savemat(path, {"v": np.ones((2, 3, 4))})
    old = fingerprint(path)
    requests = "".join(
        json.dumps(
            {
                "action": "load_slice",
                "path": path,
                "variable": "v",
                "axis": 0,
                "index": 0,
                "_request_id": i,
            }
        )
        + "\n"
        for i in (101, 102)
    )
    barrier = threading.Barrier(2, timeout=10)
    encode = json.dumps

    def concurrent(obj, *args, **kw):
        if obj.get("data", {}).get("_type") == "slice":
            barrier.wait()
        return encode(obj, *args, **kw)

    output = io.StringIO()
    with (
        patch.object(backend.sys, "stdin", io.StringIO(requests)),
        patch.object(backend.json, "dumps", concurrent),
        contextlib.redirect_stdout(output),
    ):
        backend.daemon_main()
    responses = [json.loads(line) for line in output.getvalue().splitlines()]
    assert sorted(r["_request_id"] for r in responses if r.get("success")) == [101, 102]
    assert _decoded(parser.load_slice(path, "v", 0, 0, fingerprint=old))[0, 0] == 1
    replacement = tmp_path / "update.mat"
    sio.savemat(replacement, {"v": np.full((2, 3, 4), 2)})
    replacement.replace(Path(path))
    assert parser.load_slice(path, "v", 0, 0, fingerprint=old)["code"] == "FILE_CHANGED"
    assert _decoded(parser.load_slice(path, "v", 0, 0))[0, 0] == 2


def test_large_integer_statistics_and_logical_sparse(parser, tmp_path):
    path = str(tmp_path / "precise.mat")
    values = np.array([2**63 + 1, 2**63 + 3], dtype=np.uint64)
    sio.savemat(path, {"values": values, "s": sparse.eye(4, dtype=bool)})
    result = parser.parse_file(path)
    assert result["data"]["s"]["matlab_class"] == "logical"
    stats = result["data"]["values"]["statistics"]
    assert stats["min"] == str(2**63 + 1)
    assert stats["max"] == str(2**63 + 3)
    assert stats["mean"] == str(2**63 + 2)
    assert stats["percentiles"]["p50"] == str(2**63 + 2)
    assert stats["std"] == 1


def test_daemon_request_limits_and_invalid_messages(monkeypatch):
    monkeypatch.setattr(backend, "MAX_REQUEST", 120)
    lines = [
        "[]",
        "malformed",
        json.dumps({"action": "ping", "filler": "x" * 240, "_request_id": 123}),
        json.dumps({"action": "ping", "_request_id": 124}),
    ]
    output = io.StringIO()
    with (
        patch.object(backend.sys, "stdin", io.StringIO("\n".join(lines) + "\n")),
        contextlib.redirect_stdout(output),
    ):
        backend.daemon_main()
    results = [json.loads(line) for line in output.getvalue().splitlines()]
    assert results[1]["code"] == results[2]["code"] == "VALIDATION_ERROR"
    assert results[3]["_request_id"] == 123 and results[3]["code"] == "REQUEST_TOO_LARGE"
    assert results[4] == {"_request_id": 124, "action": "pong"}


def test_small_variables_read_once_large_values_deferred(parser, tmp_path, monkeypatch):
    path = str(tmp_path / "many.mat")
    values = {f"n{i}": np.int16(i) for i in range(100)}
    values["image"] = np.ones((256, 256), dtype=np.float64)
    sio.savemat(path, values, do_compression=True)
    requested = []
    original = sio.loadmat

    def observe(*args, **kwargs):
        requested.append(kwargs.get("variable_names"))
        return original(*args, **kwargs)

    monkeypatch.setattr(sio, "loadmat", observe)
    data = parser.parse_file(path)["data"]
    assert data["n99"] == 99 and data["image"]["data"] is None
    assert len(requested) == 1 and "image" not in requested[0]


def test_nested_preview_respects_budget(parser, tmp_path, monkeypatch):
    monkeypatch.setattr(backend, "PREVIEW_BUDGET", 40_000)
    path = str(tmp_path / "nested.mat")
    with h5py.File(path, "w") as f:
        entry = f.create_dataset("#refs#/a", data=np.arange(1000).reshape((10, 100)))
        entry.attrs["MATLAB_class"] = np.bytes_("int64")
        cells = f.create_dataset("C", (3, 1), dtype=h5py.ref_dtype)
        cells.attrs["MATLAB_class"] = np.bytes_("cell")
        for i in range(3):
            cells[i, 0] = entry.ref
    items = parser.parse_file(path)["data"]["C"]["data"]
    assert items[0]["data"] is not None
    assert items[1]["data"] is items[2]["data"] is None
    np.testing.assert_equal(
        _decoded(parser.load_slice(path, "C.{3}", 0, 0)), np.arange(1000).reshape(10, 100).T
    )


@pytest.mark.parametrize("matlab", [True, False])
def test_compressed_neighbors_use_bounded_logical_window(parser, tmp_path, monkeypatch, matlab):
    path = str(tmp_path / "volume.mat")
    source = np.arange(72 * 19 * 31, dtype=np.float32).reshape(72, 19, 31)

    def write(file, data):
        with h5py.File(file, "w") as f:
            ds = f.create_dataset(
                "vol",
                data=data.T if matlab else data,
                chunks=(1, 19, 16) if matlab else (16, 19, 1),
                compression="gzip",
            )
            if matlab:
                ds.attrs["MATLAB_class"] = np.bytes_("single")

    write(path, source)
    # Force a four-frame window, substantially smaller than a compressed chunk.
    frame_bytes = source[0].nbytes
    monkeypatch.setattr(parser, "SLAB_MAX_BYTES", 4 * frame_bytes)
    reads = []
    read = h5py.Dataset.__getitem__

    def observe(ds, key, *args, **kwargs):
        values = read(ds, key, *args, **kwargs)
        reads.append(values.nbytes)
        return values

    monkeypatch.setattr(h5py.Dataset, "__getitem__", observe)
    for i in (0, 1, 2, 3, 4):
        np.testing.assert_equal(_decoded(parser.load_slice(path, "vol", 0, i)), source[i])
    assert reads == [frame_bytes, 4 * frame_bytes]
    # Different orientation and precision can still use the same raw window.
    rotated = parser.load_slice(path, "vol", 0, 0, axes=[2, 1], indices=[2, 0, 0], precision="native")
    np.testing.assert_equal(_decoded(rotated), source[2].T)
    assert len(reads) == 2
    # A partial selection must read precisely the requested subset.
    cropped = parser.load_slice(path, "vol", 0, 3, region=[2, 3, 8, 10], stride=2)
    np.testing.assert_equal(_decoded(cropped), source[3, 2:10:2, 3:13:2])
    assert reads[-1] == 4 * 5 * source.itemsize
    # Do not cross chunk boundaries or prefetch on a random jump.
    for i in (13, 14, 15, 21, 20, 19):
        np.testing.assert_equal(_decoded(parser.load_slice(path, "vol", 0, i)), source[i])
    assert reads[-4:] == [frame_bytes, 2 * frame_bytes, frame_bytes, 4 * frame_bytes]
    assert (
        sum(block.nbytes for _, _, block in parser._slabs.values() if block is not None)
        <= parser.SLAB_MAX_BYTES
    )
    replacement = tmp_path / "next.mat"
    write(replacement, source + 1)
    replacement.replace(path)
    np.testing.assert_equal(_decoded(parser.load_slice(path, "vol", 0, 18)), source[18] + 1)
    assert reads[-1] == frame_bytes
    parser.close_file(path)
    assert not parser._slabs and not parser._slice_cache and not parser._slice_resp_cache


def test_compressed_singleton_chunks_never_read_ahead(parser, tmp_path, monkeypatch):
    path = str(tmp_path / "thin.mat")
    with h5py.File(path, "w") as file:
        file.create_dataset("vol", shape=(8, 32, 32), dtype="f4", chunks=(1, 32, 32), compression="gzip")
    for i in range(3):
        assert _decoded(parser.load_slice(path, "vol", 0, i)).shape == (32, 32)
    assert not parser._slabs
