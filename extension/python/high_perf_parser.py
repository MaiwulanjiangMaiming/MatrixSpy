"""MatrixSpy's MAT reader, bounded preview and JSON-lines daemon."""

from __future__ import annotations

from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
import json
import math
import os
import re
import sys
import threading
from typing import Any

import h5py
import numpy as np
import scipy.sparse as sparse

import matrix_compare
from matrix_plane import read_plane
from matrix_read import (
    MAT_TYPES,
    class_for,
    dataset_dtype,
    dataset_shape,
    directory,
    load_variable,
    matlab_class,
    read_dataset,
    read_level5,
    read_node,
    resolve_hdf5,
    small_values,
)
from matrix_stats import array_stats, empty_stats, hdf_stats
import matrix_write

# The host accepts at most 64 MiB per line, including the request envelope.
MAX_RESPONSE = 56 * 1024 * 1024
MAX_REQUEST = 64 * 1024 * 1024
PREVIEW_BUDGET = 24 * 1024 * 1024
WRITE_ACTIONS = {"save_file", "export_data", "export_hdf5", "export_xlsx"}
PLANE_KEYS = ("axes", "indices", "region", "stride", "precision", "transform")
JS_SAFE_INTEGER = 2**53 - 1


class MatParseError(Exception):
    def __init__(self, code: str, message: str):
        self.code = code
        super().__init__(message)


def _error(exc, **fields):
    code = "FILE_NOT_FOUND" if isinstance(exc, FileNotFoundError) else "PARSE_ERROR"
    if isinstance(exc, MatParseError):
        code = exc.code
    elif isinstance(exc, (ValueError, TypeError, IndexError, KeyError)):
        code = "VALIDATION_ERROR"
    return {"success": False, "error": str(exc), "code": code, **fields}


def _check_version(path, expected):
    if expected != matrix_write.fingerprint(path):
        raise MatParseError("FILE_CHANGED", "File changed on disk. Reload before continuing.")


def _number(value):
    if isinstance(value, (np.bool_, bool)):
        return bool(value)
    if isinstance(value, (int, np.integer)):
        n = int(value)
        return str(n) if abs(n) > JS_SAFE_INTEGER else n
    x = float(value)
    if math.isnan(x):
        return "NaN"
    return x if math.isfinite(x) else ("Inf" if x > 0 else "-Inf")


def _complex(value):
    return {"_type": "complex", "real": _number(value.real), "imag": _number(value.imag)}


def _layout(shape, dtype):
    # Keep the original orientation even when the vector UI uses a flat list.
    size = math.prod(shape)
    vector = len(shape) == 2 and 1 in shape and size > 0
    display = [size] if vector or not shape else list(shape)
    return {
        "_type": "ndarray",
        "shape": display,
        "original_shape": list(shape),
        "dtype": dtype.name,
        "matlab_class": class_for(dtype),
        "size": size,
        "complex": dtype.kind == "c",
        "memory_mb": size * dtype.itemsize / 1e6,
    }


class HighPerfMatParser:
    SLICE_CACHE_MAX_ENTRIES = 4
    SLICE_CACHE_MAX_BYTES = 192 * 1024 * 1024
    # All compressed HDF5 lookahead shares this budget across every open file.
    SLAB_MAX_BYTES = 12 * 1024 * 1024
    SLAB_MAX_FRAMES = 32
    SLICE_RESPONSE_CACHE_MAX_ENTRIES = 48
    SLICE_RESPONSE_CACHE_MAX_BYTES = 96 * 1024 * 1024

    def __init__(self, max_preview_size: int = 50000):
        self.max_preview_size = max_preview_size
        self._cache_lock = threading.Lock()
        self._load_locks = [threading.Lock() for _ in range(8)]
        self._slice_cache: OrderedDict[tuple, np.ndarray] = OrderedDict()
        self._slice_resp_cache: OrderedDict[tuple, dict] = OrderedDict()
        # (path, version, variable, axis) -> (last index, window start, decoded window)
        self._slabs: OrderedDict[tuple, tuple[int, int, np.ndarray | None]] = OrderedDict()
        self._context = threading.local()

    def _check(self):
        event = getattr(self._context, "cancel", None)
        if event is not None and event.is_set():
            raise MatParseError("CANCELLED", "Request cancelled")

    def close_file(self, path):
        with self._cache_lock:
            for cache in (self._slice_cache, self._slice_resp_cache, self._slabs):
                for key in list(cache):
                    if key[0] == path:
                        del cache[key]

    def _cache_get(self, cache, key):
        with self._cache_lock:
            if key in cache:
                cache.move_to_end(key)
                return cache[key]
        return None

    def _cache_put(self, cache, key, value):
        raw = cache is self._slice_cache
        limit = self.SLICE_CACHE_MAX_BYTES if raw else self.SLICE_RESPONSE_CACHE_MAX_BYTES
        count = self.SLICE_CACHE_MAX_ENTRIES if raw else self.SLICE_RESPONSE_CACHE_MAX_ENTRIES

        def weight(item):
            return item.nbytes if raw else len(item["data"]["encoded_data"]) + 2048

        if weight(value) > limit:
            return
        with self._cache_lock:
            self._check()
            cache[key] = value
            cache.move_to_end(key)
            while len(cache) > count or sum(map(weight, cache.values())) > limit:
                cache.popitem(last=False)

    def _max_preview(self, dtype):
        return min(self.max_preview_size, 10_000) if dtype.kind == "c" else self.max_preview_size

    @staticmethod
    def _preview_cost(size, dtype):
        return size * (110 if dtype.kind == "c" else 32)

    def _inline(self, size, dtype):
        return size <= self._max_preview(dtype) and self._preview_cost(size, dtype) <= getattr(
            self._context, "budget", MAX_RESPONSE
        )

    def _reserve(self, size):
        # Charge nested values as we visit them. Waiting for the complete
        # enclosing cell or struct to serialize permits unbounded expansion.
        if hasattr(self._context, "budget"):
            self._context.budget = max(0, self._context.budget - size)

    def _catalog_value(self, path, name, entry, version):
        if not entry.sparse and entry.cls in MAT_TYPES and version != "v4":
            meta = _layout(entry.shape, entry.dtype)
            if not self._inline(meta["size"], entry.dtype):
                return {**meta, "data": None, "statistics": None}, meta
        raw = read_level5(path, name, entry)
        return self._preview(raw, entry.cls)

    def _preview(self, value, cls=None):
        if isinstance(value, h5py.Dataset):
            meta = _layout(dataset_shape(value), dataset_dtype(value))
        elif isinstance(value, np.ndarray) and value.dtype != object:
            meta = _layout(value.shape, value.dtype)
        else:
            meta = {"matlab_class": cls or "struct"}
        view = self._process_value(value)
        if isinstance(view, dict):
            meta.update(
                {
                    k: view[k]
                    for k in ("_type", "shape", "size", "dtype", "matlab_class", "complex")
                    if k in view and view.get("_type") != "struct"
                }
            )
        if isinstance(value, str):
            meta.update(matlab_class="char", original_shape=[1, len(value)])
        return view, meta

    def parse_file(self, file_path: str, progress_callback=None) -> dict[str, Any]:
        try:
            self._check()
            if not os.path.isfile(file_path):
                raise MatParseError("FILE_NOT_FOUND", "File not found")
            version_key = matrix_write.fingerprint(file_path)
            if progress_callback:
                progress_callback(5, "detecting_format")
            version = self._detect_version(file_path)
            data = {}
            metadata = {}
            self._context.budget = PREVIEW_BUDGET

            def process(names, get):
                for i, name in enumerate(names):
                    self._check()
                    try:
                        available = self._context.budget
                        item, meta = get(name)
                        # Check each value in isolation. A failed variable must not
                        # poison all other data when the final frame is serialized.
                        cost = len(json.dumps(item, allow_nan=False, separators=(",", ":")))
                        if cost > available:
                            if isinstance(item, dict) and item.get("_type") in ("ndarray", "sparse"):
                                item["data"] = None
                            else:
                                raise ValueError("Variable exceeds the preview budget")
                        self._context.budget = max(0, available - cost)
                        data[name], metadata[name] = item, meta
                    except MatParseError:
                        raise
                    except (
                        OSError,
                        ValueError,
                        TypeError,
                        RuntimeError,
                        KeyError,
                        IndexError,
                        OverflowError,
                        NotImplementedError,
                    ) as exc:
                        data[name] = {"_type": "error", "error": str(exc)}
                    if progress_callback:
                        progress_callback(15 + int(70 * (i + 1) / len(names)), "loading_variables")

            if version == "v7.3":
                with h5py.File(file_path, "r") as f:
                    names = [k for k in f if not k.startswith("#")]
                    process(names, lambda k: self._preview(read_node(resolve_hdf5(f, k), lazy=True)))
            else:
                entries = directory(file_path)
                values = small_values(file_path, entries, self.max_preview_size)
                process(
                    list(entries),
                    lambda k: self._preview(values.pop(k), entries[k].cls)
                    if k in values
                    else self._catalog_value(file_path, k, entries[k], version),
                )
            if progress_callback:
                progress_callback(95, "generating_preview")
            self._check()
            _check_version(file_path, version_key)
            return {
                "success": True,
                "version": version,
                "file_path": file_path,
                "data": data,
                "metadata": metadata,
                "fingerprint": version_key,
            }
        except Exception as exc:
            return _error(exc, file_path=file_path)
        finally:
            self._context.budget = PREVIEW_BUDGET

    def _process_value(self, value, is_root=False, force_load=False):
        self._check()
        if isinstance(value, h5py.Dataset):
            return self._process_hdf5_dataset(value)
        if sparse.issparse(value):
            return self._process_sparse(value)
        if isinstance(value, np.ndarray):
            return self._process_array(value, force_load)
        if isinstance(value, (complex, np.complexfloating)):
            return _complex(value)
        if isinstance(value, (int, float, np.number, np.bool_)):
            return _number(value)
        if isinstance(value, bytes):
            return value.decode("utf-8", errors="replace")
        if isinstance(value, dict):
            return {
                "_type": "struct",
                **{k: self._process_value(v) for k, v in value.items() if k != "_type"},
            }
        if isinstance(value, (list, tuple)):
            return self._process_cell_array(np.asarray(value, dtype=object))
        return value

    def _process_array(self, arr, force_load=False):
        if arr.dtype == object:
            return self._process_cell_array(arr)
        if arr.size == 1 and arr.ndim <= 2:
            return self._process_value(arr.item())
        result = _layout(arr.shape, arr.dtype)
        if force_load or self._inline(arr.size, arr.dtype):
            self._reserve(self._preview_cost(arr.size, arr.dtype) + 512)
            values = arr.reshape(result["shape"])
            result["data"] = (
                self._convert_complex_array(values) if result["complex"] else self._convert_array(values)
            )
            result["statistics"] = self._get_stats(arr)
        else:
            result.update(data=None, statistics=None)
        return result

    def _process_hdf5_dataset(self, item):
        shape, dtype = dataset_shape(item), dataset_dtype(item)
        meta = _layout(shape, dtype)
        if self._inline(meta["size"], dtype):
            return self._process_array(read_dataset(item))
        # No payload reads during directory enumeration. Explicit slice/stat
        # requests populate statistics after the tree has become usable.
        return {**meta, "data": None, "statistics": {**empty_stats(), "note": "Deferred"}}

    def _process_hdf5_group(self, item):
        return self._process_value(read_node(item, lazy=True))

    def _process_cell_array(self, arr):
        result = {
            "_type": "cell",
            "shape": list(arr.shape),
            "size": int(arr.size),
            "matlab_class": "cell",
            "dtype": "cell",
        }
        result["data"] = [self._process_value(v) for v in arr.ravel(order="F")]
        return result

    def _process_sparse(self, mat):
        stored = int(mat.nnz)
        coo = mat.tocoo(copy=True)
        coo.sum_duplicates()
        coo.eliminate_zeros()
        nnz = int(coo.nnz)
        size = math.prod(mat.shape)
        result = {
            "_type": "sparse",
            "shape": list(mat.shape),
            "dtype": mat.dtype.name,
            "size": size,
            "nnz": nnz,
            "stored_entries": stored,
            "format": mat.format,
            "matlab_class": class_for(mat.dtype),
            "complex": np.iscomplexobj(mat.data),
            "sparsity": 1.0 - nnz / size if size else 1.0,
            "statistics": self._get_stats(coo.data) if nnz else None,
            "data": None,
        }
        if nnz <= 10_000 and self._inline(nnz, coo.data.dtype):
            self._reserve(self._preview_cost(nnz, coo.data.dtype) + nnz * 20)
            values = (
                self._convert_complex_array(coo.data)
                if result["complex"]
                else self._convert_array(coo.data)
            )
            result["data"] = {"row": coo.row.tolist(), "col": coo.col.tolist(), "val": values}
        return result

    def _convert_array(self, arr):
        if not arr.size:
            return []
        if arr.dtype.kind == "f" and not np.isfinite(arr).all():
            return self._replace_nan_inf(arr.tolist())
        if arr.dtype.kind in "iu" and arr.itemsize >= 8:
            if int(arr.min()) < -JS_SAFE_INTEGER or int(arr.max()) > JS_SAFE_INTEGER:
                return self._replace_nan_inf(arr.tolist())
        return arr.tolist()

    def _replace_nan_inf(self, value):
        if isinstance(value, list):
            return [self._replace_nan_inf(v) for v in value]
        return _number(value)

    def _convert_complex_array(self, arr):
        if arr.ndim == 0:
            return _complex(arr.item())
        if arr.ndim == 1:
            return [_complex(v) for v in arr]
        return [self._convert_complex_array(row) for row in arr]

    def _get_stats(self, arr):
        if isinstance(arr, h5py.Dataset):
            return self._get_hdf5_stats(arr)
        return array_stats(arr, check=self._check)

    def _estimate_stats_from_sample(self, arr, max_sample=1_000_000):
        return array_stats(arr, max_sample=max_sample, check=self._check)

    def _get_hdf5_stats(self, item, max_sample=100_000):
        return hdf_stats(item, max_sample, check=self._check)

    def _load_variable_for_slice(self, file_path, variable_name):
        key = (file_path, matrix_write.fingerprint(file_path), variable_name)
        with self._load_locks[hash(key) % len(self._load_locks)]:
            cached = self._cache_get(self._slice_cache, key)
            if cached is not None:
                return cached
            self._check()
            value = load_variable(file_path, variable_name)
            if isinstance(value, np.ndarray) and value.dtype.kind in "biufc":
                _check_version(file_path, key[1])
                self._cache_put(self._slice_cache, key, value)
            return value

    def _read_adjacent(self, source_key, ds, selection):
        """Only read ahead when adjacent planes reuse expensive compressed chunks.

        Selection coordinates are logical MATLAB axes. A cache hit returns an
        ndarray view; neither an HDF5 handle nor a whole volume is retained.
        """
        if len(selection) != 3 or not ds.chunks or not ds.compression:
            return read_dataset(ds, selection)
        fixed = [i for i, v in enumerate(selection) if isinstance(v, int)]
        if len(fixed) != 1:
            return read_dataset(ds, selection)
        axis = fixed[0]
        shape = dataset_shape(ds)
        depth = ds.chunks[2 - axis if matlab_class(ds) else axis]
        if depth < 4 or shape[axis] < 4:
            return read_dataset(ds, selection)
        for i, v in enumerate(selection):
            if i != axis and v.indices(shape[i]) != (0, shape[i], 1):
                return read_dataset(ds, selection)
        size = math.prod(shape) // shape[axis] * dataset_dtype(ds).itemsize
        count = min(self.SLAB_MAX_FRAMES, self.SLAB_MAX_BYTES // size, shape[axis] // 2)
        if count < 2:
            return read_dataset(ds, selection)
        key = (*source_key, axis)
        index = selection[axis]
        with self._load_locks[hash(key) % len(self._load_locks)]:
            self._check()
            with self._cache_lock:
                previous, start, slab = self._slabs.get(key, (index, 0, None))
                if slab is not None and start <= index < start + slab.shape[axis]:
                    self._slabs[key] = index, start, slab
                    self._slabs.move_to_end(key)
                    return self._slab_plane(slab, axis, index - start)

            # Don't load extra frames on a cold request, a jump or a very
            # thin selection. Stop at the next physical chunk boundary.
            step = index - previous
            low = (index // depth) * depth
            high = min(low + depth, shape[axis])
            start, end = index, index + 1
            if step == 1:
                end = min(high, index + count)
            elif step == -1:
                start = max(low, index - count + 1)
            if end - start > 1:
                block = list(selection)
                block[axis] = slice(start, end)
                slab = read_dataset(ds, tuple(block))
                result = self._slab_plane(slab, axis, index - start)
            else:
                slab = None
                result = read_dataset(ds, selection)
            _check_version(key[0], key[1])
            with self._cache_lock:
                self._check()
                self._slabs[key] = index, start, slab
                self._slabs.move_to_end(key)
                while (
                    len(self._slabs) > 16
                    or sum(arr.nbytes for _, _, arr in self._slabs.values() if arr is not None)
                    > self.SLAB_MAX_BYTES
                ):
                    self._slabs.popitem(last=False)
            return result

    @staticmethod
    def _slab_plane(slab, axis, offset):
        key = [slice(None)] * 3
        key[axis] = offset
        return slab[tuple(key)]

    def _run_on_array(self, file_path, variable_name, work):
        if h5py.is_hdf5(file_path):
            with h5py.File(file_path, "r") as file:
                ds = resolve_hdf5(file, variable_name)
                if not isinstance(ds, h5py.Dataset):
                    raise ValueError("Select a numeric dataset")
                return work(ds)
        return work(self._load_variable_for_slice(file_path, variable_name))

    def load_stats(self, file_path, variable_name, fingerprint=None):
        version = fingerprint or matrix_write.fingerprint(file_path)
        _check_version(file_path, version)
        stats = self._run_on_array(
            file_path,
            variable_name,
            lambda value: hdf_stats(value, exact_counts=True, check=self._check)
            if isinstance(value, h5py.Dataset)
            else self._get_stats(value),
        )
        _check_version(file_path, version)
        return {
            "success": True,
            "variable_name": variable_name,
            "statistics": stats,
            "fingerprint": version,
        }

    def load_slice(self, file_path, variable_name, axis=0, index=0, *, fingerprint=None, **options):
        try:
            self._check()
            version = fingerprint or matrix_write.fingerprint(file_path)
            _check_version(file_path, version)
            key = (file_path, version, variable_name, axis, index, json.dumps(options, sort_keys=True))
            cached = self._cache_get(self._slice_resp_cache, key)
            if cached is not None:
                return cached

            def read_hdf(ds, selection):
                if options.get("transform", "none") != "none" or options.get("stride", 1) != 1:
                    return read_dataset(ds, selection)
                return self._read_adjacent((file_path, version, variable_name), ds, selection)

            plane, result = self._run_on_array(
                file_path,
                variable_name,
                lambda value: read_plane(value, axis, index, dataset_reader=read_hdf, **options),
            )
            result["statistics"] = self._get_stats(plane)
            response = {
                "success": True,
                "variable_name": variable_name,
                "data": result,
                "fingerprint": version,
            }
            _check_version(file_path, version)
            self._cache_put(self._slice_resp_cache, key, response)
            return response
        except Exception as exc:
            return _error(exc, variable_name=variable_name)

    def compare_files(self, path1, path2, **options):
        try:
            versions = [matrix_write.fingerprint(p) for p in (path1, path2)]
            diff = matrix_compare.compare_files(path1, path2, check=self._check, **options)
            for path, expected in zip((path1, path2), versions):
                _check_version(path, expected)
            return {**diff, "fingerprints": versions}
        except Exception as exc:
            return _error(exc)

    def save_file(self, file_path, data):
        if not isinstance(data, dict) or not {"source_path", "edits", "fingerprint"} <= data.keys():
            return _error(
                ValueError("Saving a preview is unsafe. Supply source_path, fingerprint and edits.")
            )
        return matrix_write.handle_write({**data, "action": "save_file", "path": file_path}, self)

    def export_hdf5(self, src_path, variable_name, dest_path):
        return matrix_write.handle_write(
            {
                "action": "export_hdf5",
                "path": src_path,
                "variable": variable_name,
                "dest_path": dest_path,
            },
            self,
        )

    def export_xlsx(self, src_path, variable_name, dest_path):
        return matrix_write.handle_write(
            {
                "action": "export_xlsx",
                "path": src_path,
                "variable": variable_name,
                "dest_path": dest_path,
            },
            self,
        )

    @staticmethod
    def _detect_version(file_path):
        if h5py.is_hdf5(file_path):
            return "v7.3"
        with open(file_path, "rb") as f:
            header = f.read(132)
        if b"MATLAB 7.0 MAT-file" in header or header[128:132] in (b"\x0f\0\0\0", b"\0\0\0\x0f"):
            return "v7"
        return "v5" if header[126:128] in (b"IM", b"MI") else "v4"


def _dispatch(parser, request, progress):
    action = request.get("action")
    path = request.get("path", "")
    variable = request.get("variable", "")
    if action == "load_file":
        return parser.parse_file(path, progress)
    if action == "load_slice":
        options = {k: request[k] for k in PLANE_KEYS if k in request}
        return parser.load_slice(
            path,
            variable,
            request.get("axis", 0),
            request.get("index", 0),
            fingerprint=request.get("fingerprint"),
            **options,
        )
    if action == "load_stats":
        return parser.load_stats(path, variable, request.get("fingerprint"))
    if action == "compare_files":
        options = {k: request[k] for k in ("atol", "rtol", "equal_nan") if k in request}
        return parser.compare_files(request["path1"], request["path2"], **options)
    if action in WRITE_ACTIONS:
        return matrix_write.handle_write(
            {**request, "_cancelled": parser._context.cancel.is_set}, parser
        )
    raise MatParseError("UNKNOWN_ACTION", f"Unknown action: {action}")


def daemon_main() -> None:
    parser = HighPerfMatParser()
    stdin, stdout = sys.stdin, sys.stdout
    output_lock = threading.Lock()
    jobs_lock = threading.Lock()
    jobs: dict[Any, tuple[dict, threading.Event]] = {}

    def respond(obj, request_id=None):
        # Cache entries are shared by multiple workers. Never put an ID into one.
        frame = {**obj, "_request_id": request_id} if request_id is not None else obj
        try:
            line = json.dumps(frame, separators=(",", ":"), allow_nan=False)
            if len(line) > MAX_RESPONSE:
                line = json.dumps(
                    {
                        "success": False,
                        "_request_id": request_id,
                        "code": "RESPONSE_TOO_LARGE",
                        "error": "Response too large. Request a smaller region.",
                    }
                )
        except (TypeError, ValueError, OverflowError) as exc:
            line = json.dumps(
                {
                    "success": False,
                    "_request_id": request_id,
                    "code": "SERIALIZE_ERROR",
                    "error": str(exc),
                }
            )
        with output_lock:
            stdout.write(line + "\n")
            stdout.flush()

    def run(request, key, event):
        rid = request.get("_request_id")
        parser._context.cancel = event
        try:
            parser._check()
            result = _dispatch(
                parser, request, lambda pct, stage: respond({"progress": pct, "stage": stage}, rid)
            )
            respond(result, rid)
        except Exception as exc:
            respond(_error(exc), rid)
        finally:
            parser._context.cancel = None
            with jobs_lock:
                jobs.pop(key, None)

    respond({"action": "ready"})
    with ThreadPoolExecutor(max_workers=4) as executor:
        while True:
            line = stdin.readline(MAX_REQUEST + 1)
            if not line:
                break
            if len(line) > MAX_REQUEST:
                tail = line[-2048:]
                while not tail.endswith("\n"):
                    chunk = stdin.readline(64 * 1024)
                    if not chunk:
                        break
                    tail = (tail + chunk)[-2048:]
                # MatrixSpy sends the ID at the end. Also accept an ID-first peer.
                ids = re.findall(r'"_request_id"\s*:\s*([0-9]+|"[^"\\]*")', line[:1024] + tail)
                try:
                    rid = json.loads(ids[-1]) if ids and len(ids[-1]) < 256 else None
                except ValueError:
                    rid = None
                respond(
                    {"success": False, "code": "REQUEST_TOO_LARGE", "error": "Request too large"}, rid
                )
                continue
            if not line.strip():
                continue
            try:
                request = json.loads(line)
                if not isinstance(request, dict):
                    raise ValueError("Expected an object")
                rid = request.get("_request_id")
                action = request.get("action")
                if not isinstance(action, str) or not isinstance(rid, (int, str, type(None))):
                    raise ValueError("Invalid action or request ID")
            except (ValueError, RecursionError):
                respond({"success": False, "code": "VALIDATION_ERROR", "error": "Invalid JSON request"})
                continue
            if action == "ping":
                respond({"action": "pong"}, rid)
            elif action == "shutdown":
                respond({"action": "shutdown_ack"}, rid)
                break
            elif action in ("close_file", "cancel_request"):
                if action == "close_file":
                    # A comparison or API client may still be using the same path.
                    # Document-owned work is cancelled separately by request ID.
                    parser.close_file(request.get("path"))
                else:
                    with jobs_lock:
                        cancel_id = request.get("request_id")
                        if isinstance(cancel_id, (str, int)) and cancel_id in jobs:
                            jobs[cancel_id][1].set()
                respond({"success": True}, rid)
            else:
                event = threading.Event()
                key = rid if rid is not None else object()
                with jobs_lock:
                    busy = len(jobs) >= 128 or key in jobs
                    if not busy:
                        jobs[key] = request, event
                if busy:
                    respond(
                        {
                            "success": False,
                            "code": "BUSY",
                            "error": "Too many pending requests or duplicate ID",
                        },
                        rid,
                    )
                else:
                    executor.submit(run, request, key, event)


def main():
    if "--daemon" in sys.argv:
        daemon_main()
        return
    import argparse

    cli = argparse.ArgumentParser(description="Inspect a MAT file.")
    cli.add_argument("path")
    cli.add_argument("--slice", nargs=3, metavar=("VARIABLE", "AXIS", "INDEX"))
    args = cli.parse_args()
    parser = HighPerfMatParser()
    if args.slice:
        variable, axis, index = args.slice
        result = parser.load_slice(args.path, variable, int(axis), int(index))
    else:
        result = parser.parse_file(args.path)
    print(json.dumps(result, allow_nan=False))
    if not result["success"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
