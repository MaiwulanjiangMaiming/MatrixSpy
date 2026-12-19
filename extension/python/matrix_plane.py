"""Plan a bounded 2-D selection before decoding a numeric variable."""

from __future__ import annotations

import base64
import math

import h5py
import numpy as np
from scipy import fft

from matrix_read import dataset_dtype, dataset_shape, read_dataset

MAX_PLANE_BYTES = 32 * 1024 * 1024
MAX_FFT_ELEMENTS = 4_194_304


def _number(value, name):
    if type(value) is not int or value < 0:
        raise ValueError(f"{name} must be a non-negative integer")
    return value


def _coordinates(values, count, name):
    if not isinstance(values, (tuple, list)) or len(values) != count:
        raise ValueError(f"{name} must have {count} coordinates")
    return [_number(v, name) for v in values]


def _component(dtype, precision):
    if precision not in ("native", "float32"):
        raise ValueError("precision must be native or float32")
    if precision == "float32":
        return np.dtype("<f4")
    if dtype.kind == "c":
        return np.dtype("<f8" if dtype.itemsize > 8 else "<f4")
    if dtype.name == "float16":
        return np.dtype("<f4")
    if dtype.kind not in "biuf" or dtype.itemsize > 8:
        raise ValueError(f"Unsupported plane dtype {dtype}")
    return dtype.newbyteorder("<")


def read_plane(
    source,
    axis=0,
    index=0,
    *,
    axes=None,
    indices=None,
    region=None,
    stride=1,
    transform="none",
    precision="float32",
    encode=True,
    dataset_reader=read_dataset,
):
    hdf = isinstance(source, h5py.Dataset)
    if not hdf and not isinstance(source, np.ndarray):
        raise ValueError("Select a numeric array")
    dtype = dataset_dtype(source) if hdf else source.dtype
    if dtype.kind not in "biufc":
        raise ValueError("Select a numeric array")
    original = dataset_shape(source) if hdf else source.shape
    shape = (1,) * max(0, 2 - len(original)) + original
    ndim = len(shape)
    _number(axis, "axis")
    _number(index, "index")
    if axis >= ndim:
        raise ValueError(f"Axis {axis} out of bounds for {ndim}D array")
    if axes is None:
        axes = [d for d in range(ndim) if ndim == 2 or d != axis][:2]
    rows, cols = _coordinates(axes, 2, "axes")
    if max(rows, cols) >= ndim or rows == cols:
        raise ValueError("Choose two distinct display axes")
    if indices is None:
        indices = [0] * ndim
        if axis not in (rows, cols):
            indices[axis] = index
        elif index:
            raise ValueError("A displayed axis cannot have a fixed index")
    fixed = _coordinates(indices, ndim, "indices")
    for k, (i, length) in enumerate(zip(fixed, shape)):
        if i >= length:
            raise ValueError(f"Index {i} out of bounds for axis {k} (size {length})")
    if not _number(stride, "stride"):
        raise ValueError("stride must be positive")
    if transform not in ("none", "fft", "ifft"):
        raise ValueError("Unknown transform")
    height, width = shape[rows], shape[cols]
    rect = [0, 0, height, width] if region is None else _coordinates(region, 4, "region")
    y, x, h, w = rect
    if not h or not w or y + h > height or x + w > width:
        raise ValueError("Region is outside the selected plane")
    if transform != "none" and height * width > MAX_FFT_ELEMENTS:
        raise ValueError("Plane exceeds the FFT size limit")
    pixels = math.ceil(h / stride) * math.ceil(w / stride)
    if encode and pixels * max(4, dtype.itemsize, 16 if transform != "none" else 0) > MAX_PLANE_BYTES:
        raise ValueError("Plane is too large. Request a region or increase stride.")
    if encode and dtype.kind == "c" and pixels * 8 > MAX_PLANE_BYTES:
        raise ValueError("Complex plane is too large. Request a region or increase stride.")
    crop = (slice(y, y + h, stride), slice(x, x + w, stride))
    selection = list(fixed)
    selection[rows], selection[cols] = crop if transform == "none" else (slice(None), slice(None))
    key = tuple(selection[ndim - len(original) :])
    plane = dataset_reader(source, key) if hdf else source[key]
    if len(original) < 2:
        plane = np.asarray(plane).reshape(1, -1)
    if rows > cols:
        plane = plane.T
    if transform != "none":
        operation = fft.fft2 if transform == "fft" else fft.ifft2
        plane = fft.fftshift(operation(fft.ifftshift(plane)))[crop]
    if not encode:
        return plane, {}
    component = _component(plane.dtype, precision)
    if np.iscomplexobj(plane):
        payload = np.empty((*plane.shape, 2), dtype=component)
        payload[..., 0], payload[..., 1] = plane.real, plane.imag
    else:
        payload = np.ascontiguousarray(plane, dtype=component)
    result = {
        "_type": "slice",
        "axis": axis,
        "index": index,
        "shape": list(plane.shape),
        "dtype": plane.dtype.name,
        "source_dtype": dtype.name,
        "encoding": component.name,
        "axes": [rows, cols],
        "indices": fixed,
        "region": rect,
        "stride": stride,
        "transform": transform,
        "complex": bool(np.iscomplexobj(plane)),
        "encoded_data": base64.b64encode(payload.data).decode("ascii"),
    }
    return plane, result
