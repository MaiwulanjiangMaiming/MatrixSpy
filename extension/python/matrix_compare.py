"""Typed comparisons with bounded memory and zero-based MATLAB logical indices."""

from __future__ import annotations

from contextlib import contextmanager
import math

import h5py
import numpy as np
import scipy.sparse as sparse

from matrix_read import (
    dataset_dtype,
    dataset_shape,
    directory,
    read_dataset,
    read_level5,
    read_node,
    resolve_hdf5,
    small_values,
)
from matrix_stats import blocks, finite_number


@contextmanager
def variables(path):
    if h5py.is_hdf5(path):
        with h5py.File(path, "r") as file:
            yield (
                {k for k in file if not k.startswith("#")},
                lambda k: read_node(resolve_hdf5(file, k), lazy=True),
            )
    else:
        entries = directory(path)
        small = small_values(path, entries)
        yield set(entries), lambda k: small.pop(k) if k in small else read_level5(path, k, entries[k])


def _array_info(value):
    if isinstance(value, h5py.Dataset):
        return dataset_shape(value), dataset_dtype(value)
    return value.shape, value.dtype


def _block(value, key):
    return read_dataset(value, key) if isinstance(value, h5py.Dataset) else np.asarray(value[key])


def _distances(a, b, atol, rtol, equal_nan):
    if a.dtype.kind in "biu":
        # Unsigned subtraction (including wrap across the signed zero boundary)
        # preserves a difference of one even at the ends of uint64 / int64.
        aa, bb = a.astype(np.uint64), b.astype(np.uint64)
        magnitude = np.where(b >= a, bb - aa, aa - bb)
        distance = magnitude.astype(np.float64)
        diff = np.where(b >= a, distance, -distance)
        mismatches = (
            a != b if not (rtol or atol) else distance > atol + rtol * np.abs(a.astype(np.float64))
        )
        return diff, distance, mismatches
    dtype = np.complex128 if np.iscomplexobj(a) else np.float64
    first, second = a.astype(dtype, copy=False), b.astype(dtype, copy=False)
    with np.errstate(invalid="ignore", over="ignore"):
        if np.iscomplexobj(first):
            parts = []
            for x, y in [(first.real, second.real), (first.imag, second.imag)]:
                same = (x == y) | (equal_nan & np.isnan(x) & np.isnan(y))
                parts.append(np.where(same, 0, y - x))
            diff = np.hypot(*parts)
        else:
            same = (first == second) | (equal_nan & np.isnan(first) & np.isnan(second))
            diff = np.where(same, 0, second - first)
        distance = np.abs(diff)
        threshold = np.where(np.isfinite(first), atol + rtol * np.abs(first), atol)
        different = ~np.isfinite(distance) | (distance > threshold)
    return diff, distance, different


def _numeric(a, b, shape, options, check) -> dict:
    count = mismatch = 0
    max_abs: float | None = None
    min_diff: float | None = None
    max_diff: float | None = None
    max_relative: float | None = None
    max_index = first_invalid = None
    abs_sum = diff_sum = square_sum = 0.0
    invalid = 0
    for key in blocks(shape, 128 * 1024):
        check()
        first, second = _block(a, key), _block(b, key)
        diff, distance, different = _distances(first, second, **options)
        mismatch += int(np.count_nonzero(different))
        valid = np.isfinite(distance)
        n = int(np.count_nonzero(valid))
        invalid += distance.size - n
        if n < distance.size and first_invalid is None:
            at = np.unravel_index(np.argmax(~valid), distance.shape)
            first_invalid = [int(i + s.start) for i, s in zip(at, key)]
        if not n:
            continue
        count += n
        keep = diff[valid]
        lengths = distance[valid]
        ref = np.abs(first.astype(np.complex128 if np.iscomplexobj(first) else np.float64))[valid]
        mask = (ref > 0) & np.isfinite(ref)
        if mask.any():
            with np.errstate(over="ignore"):
                relative = float(np.max(lengths[mask] / ref[mask]))
            max_relative = relative if max_relative is None else max(max_relative, relative)
        with np.errstate(over="ignore"):
            abs_sum += float(lengths.sum())
            diff_sum += float(keep.sum())
            square_sum += float(np.dot(keep, keep))
        lo, hi = float(keep.min()), float(keep.max())
        min_diff = lo if min_diff is None else min(min_diff, lo)
        max_diff = hi if max_diff is None else max(max_diff, hi)
        local_max = float(lengths.max())
        if max_abs is None or local_max > max_abs:
            max_abs = local_max
            at = np.unravel_index(np.argmax(np.where(valid, distance, -1)), distance.shape)
            max_index = [int(i + s.start) for i, s in zip(at, key)]
    mean = diff_sum / count if count else None
    std = math.sqrt(max(0, square_sum / count - mean * mean)) if mean is not None else None
    return {
        "mismatch_count": mismatch,
        "max_index": first_invalid if invalid and not max_abs else max_index,
        "diff_abs_max": max_abs,
        "diff_abs_mean": finite_number(abs_sum / count if count else None),
        "diff_min": min_diff,
        "diff_max": max_diff,
        "diff_mean": finite_number(mean),
        "diff_std": finite_number(std),
        "relative_max": finite_number(max_relative),
        "nonfinite_mismatch_count": invalid,
        "first_nonfinite_index": first_invalid,
    }


def compare_pair(a, b, options, check):
    arrays = (np.ndarray, h5py.Dataset)
    if isinstance(a, arrays) and isinstance(b, arrays):
        sa, da = _array_info(a)
        sb, db = _array_info(b)
        details = {"shape1": list(sa), "shape2": list(sb), "dtype1": da.name, "dtype2": db.name}
        if sa != sb or da != db:
            return False, {**details, "note": "Different shapes or dtypes"}
        details["shape"] = list(sa)
        if da.kind in "biufc":
            details.update(_numeric(a, b, sa, options, check))
            return not details["mismatch_count"], details
        if da.kind == "O":
            return all(compare_pair(x, y, options, check)[0] for x, y in zip(a.flat, b.flat)), details
        return bool(np.array_equal(a, b)), details
    if isinstance(a, dict) and isinstance(b, dict):
        same = a.keys() == b.keys() and all(compare_pair(a[k], b[k], options, check)[0] for k in a)
        return same, {"type1": "struct", "type2": "struct"}
    if sparse.issparse(a) and sparse.issparse(b):
        if a.shape != b.shape or a.dtype != b.dtype:
            return False, {"note": "Different sparse shapes or dtypes"}
        x, y = a.tocsr(copy=True), b.tocsr(copy=True)
        for matrix in (x, y):
            matrix.sum_duplicates()
            matrix.eliminate_zeros()
            matrix.sort_indices()
        same = (
            np.array_equal(x.indptr, y.indptr)
            and np.array_equal(x.indices, y.indices)
            and compare_pair(x.data, y.data, options, check)[0]
        )
        return same, {"type1": "sparse", "type2": "sparse"}
    if type(a) is not type(b):
        return False, {"note": "Different types"}
    if isinstance(a, str):
        return a == b, {"type1": "char", "type2": "char"}
    raise TypeError("Unsupported data for comparison")


def compare_files(path1, path2, *, atol=0.0, rtol=0.0, equal_nan=True, check=lambda: None):
    if type(equal_nan) is not bool or any(
        type(n) not in (int, float) or not math.isfinite(n) or n < 0 for n in (rtol, atol)
    ):
        raise ValueError("Invalid comparison options")
    options = dict(rtol=rtol, atol=atol, equal_nan=equal_nan)
    result = dict(
        success=True,
        path1=path1,
        path2=path2,
        modified=[],
        unchanged=[],
        uncomparable=[],
        failed=[],
        diff_details={},
        **options,
    )
    with variables(path1) as (first, read1), variables(path2) as (second, read2):
        result.update(deleted=sorted(first - second), added=sorted(second - first))
        for name in sorted(first & second):
            check()
            try:
                equal, details = compare_pair(read1(name), read2(name), options, check)
                result["unchanged" if equal else "modified"].append(name)
            except (TypeError, NotImplementedError) as exc:
                result["uncomparable"].append(name)
                details = {"note": str(exc)}
            except (ValueError, OSError, KeyError, IndexError, RuntimeError) as exc:
                result["failed"].append(name)
                details = {"note": str(exc)}
            result["diff_details"][name] = details
    return result
