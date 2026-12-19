"""Read MAT values in MATLAB logical coordinates, never in preview coordinates."""

from __future__ import annotations

from dataclasses import dataclass
import math
import re
import struct
from typing import Any
import warnings
import zlib

import h5py
import numpy as np
import scipy.io as sio
import scipy.sparse as sparse


MAT_TYPES = {
    "double": "float64",
    "single": "float32",
    "logical": "bool",
    **{f"{prefix}int{bits}": f"{prefix}int{bits}" for prefix in ("", "u") for bits in (8, 16, 32, 64)},
}
INDEX = re.compile(r"^\{([1-9][0-9]*)\}$")
MAX_CELL_ITEMS = 100_000
MAX_DECODE_BYTES = 512 * 1024 * 1024


def class_for(dtype) -> str:
    if np.dtype(dtype).kind in "SU":
        return "char"
    name = np.dtype(dtype).name
    return {
        "float32": "single",
        "float64": "double",
        "complex64": "single",
        "complex128": "double",
        "bool": "logical",
    }.get(name, name)


def mat_dtype(cls: str, is_complex: bool) -> np.dtype:
    if is_complex:
        return np.dtype("complex64" if cls == "single" else "complex128")
    return np.dtype(MAT_TYPES[cls])


@dataclass(frozen=True)
class Entry:
    shape: tuple[int, ...]
    cls: str
    complex: bool = False
    sparse: bool = False

    @property
    def dtype(self):
        return mat_dtype(self.cls, self.complex)


def _array_flags(path: str) -> list[int]:
    """whosmat omits the complex flag. Read only the array flags per miMATRIX."""
    flags: list[int] = []
    with open(path, "rb") as stream:
        header = stream.read(128)
        if len(header) < 128 or header[126:128] not in (b"IM", b"MI"):
            return flags  # Level 4.
        endian = "<" if header[126:128] == b"IM" else ">"
        while tag := stream.read(8):
            if len(tag) != 8:
                break
            kind, size = struct.unpack(endian + "II", tag)
            end = stream.tell() + size
            if kind == 15:  # miCOMPRESSED: take just tag, flags tag and flags word.
                output = b""
                decoder = zlib.decompressobj()
                while len(output) < 20 and stream.tell() < end:
                    chunk = stream.read(min(4096, end - stream.tell()))
                    if not chunk:
                        break
                    output += decoder.decompress(chunk, 20 - len(output))
                fields = output[8:]
            elif kind == 14:
                fields = stream.read(12)
            else:
                break
            if len(fields) < 12:
                raise ValueError("Incomplete MAT variable header")
            flags.append(struct.unpack_from(endian + "I", fields, 8)[0])
            stream.seek(end)
    return flags


def directory(path: str) -> dict[str, Entry]:
    entries = sio.whosmat(path, appendmat=False)
    flags = _array_flags(path)
    return {
        name: Entry(
            tuple(int(n) for n in shape),
            cls,
            i < len(flags) and bool(flags[i] & 0x0800),
            cls == "sparse" or (i < len(flags) and (flags[i] & 0xFF) == 5),
        )
        for i, (name, shape, cls) in enumerate(entries)
        if name and not name.startswith(("__", "#"))
    }


def _chars(value: np.ndarray):
    if value.ndim <= 1 or (value.ndim == 2 and value.shape[0] == 1):
        return "".join(value.ravel().tolist())
    return value


def _normalize(raw, typed=None):
    """SciPy's mat_dtype=True fixes logical/packed doubles but loses imaginary parts."""
    if hasattr(raw, "_fieldnames"):
        return {key: _normalize(getattr(raw, key), getattr(typed, key, None)) for key in raw._fieldnames}
    if not isinstance(raw, np.ndarray):
        return raw
    if raw.dtype.kind == "U":
        return _chars(raw)
    if raw.dtype != object:
        return raw if np.iscomplexobj(raw) or typed is None else typed
    if raw.size == 1 and hasattr(raw.flat[0], "_fieldnames"):
        return _normalize(raw.flat[0], typed.flat[0] if typed is not None else None)
    if raw.size > MAX_CELL_ITEMS:
        raise ValueError("Too many cell elements to expand")
    out = np.empty(raw.shape, dtype=object)
    for i, item in enumerate(raw.flat):
        out.flat[i] = _normalize(item, typed.flat[i] if typed is not None else None)
    return out


def small_values(path: str, entries: dict[str, Entry], preview_size=50_000):
    """Decode small numeric variables in one scan, without materializing large arrays."""
    selected = []
    budget = 24 * 1024 * 1024
    for name, entry in entries.items():
        if entry.sparse or entry.cls not in MAT_TYPES:
            continue
        n = math.prod(entry.shape)
        cost = n * (110 if entry.complex else 32) + 128
        limit = min(preview_size, 10_000) if entry.complex else preview_size
        if n <= limit and cost <= budget:
            selected.append(name)
            budget -= cost
    if not selected:
        return {}
    try:
        values = sio.loadmat(path, appendmat=False, variable_names=selected, squeeze_me=False)
    except (ValueError, OSError, TypeError, IndexError):
        # Individual reads below can isolate the unreadable variable.
        return {}
    return {
        name: raw.astype(mat_dtype(entries[name].cls, np.iscomplexobj(raw)), copy=False)
        for name, raw in values.items()
        if name in entries and isinstance(raw, np.ndarray) and raw.dtype.kind in "biufc"
    }


def read_level5(path: str, name: str, entry: Entry):
    if (
        not entry.sparse
        and entry.cls in MAT_TYPES
        and math.prod(entry.shape) * entry.dtype.itemsize > MAX_DECODE_BYTES
    ):
        raise ValueError(
            "Variable exceeds the Level-5 decoding budget. Convert to v7.3 to read subsets."
        )
    if entry.cls in ("cell", "struct") and math.prod(entry.shape) > MAX_CELL_ITEMS:
        raise ValueError("Too many cell or struct elements to expand")
    kwargs = dict(
        appendmat=False,
        variable_names=[name],
        struct_as_record=False,
        squeeze_me=False,
        chars_as_strings=False,
    )
    raw = sio.loadmat(path, **kwargs)[name]
    if sparse.issparse(raw):
        return raw.astype(bool) if entry.cls == "logical" else raw
    if entry.cls in MAT_TYPES:
        return raw.astype(mat_dtype(entry.cls, np.iscomplexobj(raw)), copy=False)
    if entry.cls in ("cell", "struct"):
        with warnings.catch_warnings():
            warnings.filterwarnings("ignore", message="Casting complex values to real.*")
            typed = sio.loadmat(path, mat_dtype=True, **kwargs)[name]
        return _normalize(raw, typed)
    if entry.cls == "char":
        return _chars(raw)
    raise NotImplementedError(f"Unsupported MATLAB class {entry.cls}")


def matlab_class(node) -> str:
    cls = node.attrs.get("MATLAB_class", "")
    return cls.decode("ascii", errors="replace") if isinstance(cls, bytes) else str(cls)


def dataset_shape(ds) -> tuple[int, ...]:
    if ds.attrs.get("MATLAB_empty", False):
        if ds.size > 32:
            raise ValueError("Malformed MATLAB empty dimensions")
        shape = tuple(int(n) for n in ds[()].ravel())
        if math.prod(shape) != 0 or any(n < 0 for n in shape):
            raise ValueError("Malformed MATLAB empty array")
        return shape
    return ds.shape[::-1] if matlab_class(ds) else ds.shape


def dataset_dtype(ds):
    cls = matlab_class(ds)
    names = ds.dtype.names
    if names and set(names) == {"real", "imag"}:
        return np.dtype("complex64" if ds.dtype["real"].itemsize <= 4 else "complex128")
    if cls in MAT_TYPES:
        return mat_dtype(cls, ds.dtype.kind == "c")
    if cls == "canonical empty":
        return np.dtype("float64")
    return ds.dtype


def read_dataset(ds, selection=None) -> np.ndarray:
    """A selection is always expressed in logical axes, including integer indexing."""
    dtype = dataset_dtype(ds)
    if ds.attrs.get("MATLAB_empty", False):
        empty = np.empty(dataset_shape(ds), dtype=dtype)
        return empty if selection is None else empty[selection]
    matlab = bool(matlab_class(ds))
    key = () if selection is None else tuple(selection)
    data = np.asarray(ds[key[::-1] if matlab else key])
    if data.dtype.names and set(data.dtype.names) == {"real", "imag"}:
        result = np.empty(data.shape, dtype=dtype)
        result.real = data["real"]
        result.imag = data["imag"]
        data = result
    elif data.dtype != dtype:
        data = data.astype(dtype, copy=False)
    return data.T if matlab else data


def _read_sparse(group):
    rows = int(group.attrs["MATLAB_sparse"])
    indptr = read_dataset(group["jc"]).ravel()
    shape = (rows, len(indptr) - 1)
    if "data" not in group and not indptr[-1]:
        return sparse.csc_matrix(shape, dtype=MAT_TYPES.get(matlab_class(group), "float64"))
    values = read_dataset(group["data"]).ravel()
    if matlab_class(group) == "logical":
        values = values.astype(bool)
    result = sparse.csc_matrix((values, read_dataset(group["ir"]).ravel(), indptr), shape=shape)
    result.check_format(full_check=True)
    return result


def _child(group, key):
    if not isinstance(group, h5py.Group) or "/" in key or not key:
        raise KeyError(f"Missing field {key}")
    if not isinstance(group.get(key, getlink=True), h5py.HardLink):
        raise KeyError(f"Missing field or unsupported link: {key}")
    return group[key]


def _ref_at(ds, idx):
    if not isinstance(ds, h5py.Dataset) or not h5py.check_dtype(ref=ds.dtype):
        raise TypeError("Cell index used on a non-cell variable")
    shape = dataset_shape(ds)
    if idx < 0 or idx >= math.prod(shape):
        raise IndexError("Cell index out of range")
    logical = tuple(np.unravel_index(idx, shape, order="F"))
    ref = ds[logical[::-1] if matlab_class(ds) else logical]
    if not ref:
        raise ValueError("Empty cell reference")
    return ds.file[ref]


def resolve_hdf5(file, path: str):
    node = file
    for part in path.split("."):
        match = INDEX.fullmatch(part)
        node = _ref_at(node, int(match[1]) - 1) if match else _child(node, part)
    return node


def read_node(node, lazy=False, parents=()):
    """When lazy, keep numeric datasets open only while building the preview."""
    if len(parents) >= 64 or node.id in parents:
        raise ValueError("Cyclic or too deeply nested HDF5 data")
    parents = parents + (node.id,)
    cls = matlab_class(node)
    if isinstance(node, h5py.Group):
        if "MATLAB_sparse" in node.attrs:
            return _read_sparse(node)
        if cls and cls != "struct":
            raise NotImplementedError(f"Unsupported MATLAB group {cls}")
        return {
            k: read_node(_child(node, k), lazy, parents) for k in node.keys() if not k.startswith("#")
        }
    if cls == "struct" and node.attrs.get("MATLAB_empty", False):
        if node.size <= 2 and tuple(node[()].ravel()) == (1, 1):
            return {}
        return np.empty(dataset_shape(node), dtype=object)
    if h5py.check_dtype(ref=node.dtype) or cls == "cell":
        shape = dataset_shape(node)
        if math.prod(shape) > MAX_CELL_ITEMS:
            raise ValueError("Too many cell elements to expand")
        result = np.empty(shape, dtype=object, order="F")
        flat = result.ravel(order="F")
        for i in range(result.size):
            flat[i] = read_node(_ref_at(node, i), lazy, parents)
        return result
    if cls == "char":
        raw = read_dataset(node)
        if raw.ndim <= 1 or (raw.ndim == 2 and raw.shape[0] == 1):
            return raw.astype("<u2").tobytes().decode("utf-16-le", errors="replace")
        return np.array([chr(int(v)) for v in raw.flat], dtype="U1").reshape(raw.shape)
    if cls and cls not in MAT_TYPES and cls != "canonical empty":
        raise NotImplementedError(f"Unsupported MATLAB dataset {cls}")
    if lazy:
        return node
    if math.prod(dataset_shape(node)) * dataset_dtype(node).itemsize > MAX_DECODE_BYTES:
        raise ValueError("Dataset exceeds the in-memory decode limit. Select a smaller region.")
    return read_dataset(node)


def follow(value, parts):
    for part in parts:
        match = INDEX.fullmatch(part)
        if match and isinstance(value, np.ndarray) and value.dtype == object:
            value = value.ravel(order="F")[int(match[1]) - 1]
        elif isinstance(value, dict) and part in value:
            value = value[part]
        else:
            raise KeyError(f"Missing field or index {part}")
    return value


def load_variable(file_path: str, path: str) -> Any:
    if h5py.is_hdf5(file_path):
        with h5py.File(file_path, "r") as file:
            return read_node(resolve_hdf5(file, path))
    name, *parts = path.split(".")
    entry = directory(file_path)[name]
    return follow(read_level5(file_path, name, entry), parts)
