"""Bounded statistics with exact non-finite counts and explicit sample scope."""

from __future__ import annotations

from decimal import Decimal
import math

import numpy as np

from matrix_read import dataset_dtype, dataset_shape, read_dataset

SAMPLE_THRESHOLD = 10_000_000
CHUNK = 524_288


def finite_number(value):
    if value is None:
        return None
    value = float(value)
    return value if math.isfinite(value) else None


def empty_stats():
    return dict.fromkeys(("min", "max", "mean", "std"))


def _wide_integers(data):
    """Decimal text keeps uint64 extrema/percentiles exact across JavaScript JSON."""
    smallest, largest = int(data.min()), int(data.max())
    # Subtract before casting: adjacent values above 2**53 remain distinct.
    offsets = data.astype(np.uint64) - np.uint64(smallest % (1 << 64))
    std = float(np.std(offsets, dtype=np.float64))
    # Each limb's total fits uint64 at the maximum allowed sample size.
    total = int((offsets >> 32).sum()) * (1 << 32) + int((offsets & 0xFFFFFFFF).sum())
    mean = Decimal(smallest) + Decimal(total) / int(data.size)
    positions = {p: divmod((data.size - 1) * p, 100) for p in (5, 25, 50, 75, 95)}
    ranks = {index for k, rest in positions.values() for index in (k, k + bool(rest))}
    sorted_ranks = np.partition(data.ravel(), list(ranks))
    quantiles = {}
    for p, (k, rest) in positions.items():
        lower, upper = int(sorted_ranks[k]), int(sorted_ranks[k + bool(rest)])
        val = Decimal(lower) + Decimal(upper - lower) * int(rest) / 100
        quantiles[f"p{p}"] = format(val, "f")
    return {
        "min": str(smallest),
        "max": str(largest),
        "mean": format(mean, "f"),
        "std": std,
        "percentiles": quantiles,
        "integer_encoding": "decimal",
    }


def summarize(sample):
    data = np.abs(sample) if np.iscomplexobj(sample) else sample
    if data.dtype.kind in "fc":
        data = data[np.isfinite(data)]
    if not data.size:
        return empty_stats()
    if data.dtype.kind in "iu" and data.itemsize >= 8:
        if int(data.min()) < -(2**53 - 1) or int(data.max()) > 2**53 - 1:
            return _wide_integers(data)
    if data.dtype.kind == "b":
        data = data.astype(np.uint8)
    values = data.astype(np.float64, copy=False)
    low, high = float(np.min(values)), float(np.max(values))
    peak = max(abs(low), abs(high))
    # Squaring a finite deviation can overflow or underflow. A power of two
    # preserves the significand and keeps the source array untouched.
    scale = 1.0
    if peak > 1e140 or 0 < peak < 1e-135:
        scale = math.ldexp(1.0, math.frexp(peak)[1] - 1)
    scaled = values if scale == 1.0 else values / scale
    ranks = [5, 25, 50, 75, 95]
    # NumPy interpolates using the difference between adjacent ranks.
    if math.isfinite(high - low):
        percentiles = np.percentile(values, ranks)
    else:
        percentiles = np.percentile(values / 2, ranks) * 2
    return {
        "min": low,
        "max": high,
        "mean": finite_number(float(np.mean(scaled)) * scale),
        "std": finite_number(float(np.std(scaled)) * scale),
        "percentiles": {f"p{k}": finite_number(p) for k, p in zip(ranks, percentiles)},
    }


def stratified_indices(n, count):
    # A different offset per stratum avoids aliasing periodic data.
    edges = np.linspace(0, n, count + 1, dtype=np.int64)
    return np.random.default_rng(42).integers(edges[:-1], edges[1:])


def array_stats(arr, max_sample=None, check=None):
    if not isinstance(arr, np.ndarray) or arr.dtype.kind not in "biufc":
        return {**empty_stats(), "note": "Non-numeric array"}
    if not arr.size:
        return {**empty_stats(), "nan_count": 0, "inf_count": 0, "memory_mb": 0.0}
    sampled = max_sample is not None or arr.size > SAMPLE_THRESHOLD
    sample_size = min(arr.size, max_sample or 1_000_000) if sampled else arr.size
    if sample_size < arr.size:
        sample = arr.flat[stratified_indices(arr.size, sample_size)]
    else:
        sample = arr.ravel(order="K")
    stats = summarize(sample)
    nan = inf = nonzero = 0
    for start in range(0, arr.size, CHUNK):
        if check:
            check()
        chunk = arr.flat[start : start + CHUNK]
        if arr.dtype.kind in "fc":
            nan += int(np.count_nonzero(np.isnan(chunk)))
            inf += int(np.count_nonzero(np.isinf(chunk)))
        nonzero += int(np.count_nonzero(chunk))
    stats.update(
        memory_mb=arr.nbytes / 1e6,
        nan_count=int(nan),
        inf_count=int(inf),
        sparsity=float((arr.size - nonzero) / arr.size),
        sample_size=sample_size,
        population_size=arr.size,
        counts_exact=True,
    )
    if sampled:
        stats.update(note="Estimated from sample", sampling="stratified")
    return stats


def hdf_stats(ds, max_sample=100_000, *, exact_counts=False, check=None):
    """A bounded preview; only explicit requests scan the entire dataset for counts."""
    shape = dataset_shape(ds)
    total = math.prod(shape)
    dtype = dataset_dtype(ds)
    if total <= max_sample:
        return array_stats(read_dataset(ds), check=check)
    if dtype.kind not in "biufc":
        return {**empty_stats(), "note": "Non-numeric array"}
    # Sample contiguous, randomly offset tiles rather than fixed-period strides.
    tile = [1] * len(shape)
    remaining = max(1, max_sample // 16)
    for i in sorted(range(len(shape)), key=shape.__getitem__, reverse=True):
        tile[i] = min(shape[i], remaining)
        remaining = max(1, remaining // tile[i])
    rng = np.random.default_rng(42)
    chunks = []
    for _ in range(16):
        if check:
            check()
        offsets = [int(rng.integers(0, n - k + 1)) for n, k in zip(shape, tile)]
        chunks.append(read_dataset(ds, tuple(slice(i, i + k) for i, k in zip(offsets, tile))).ravel())
    sample = np.concatenate(chunks)
    result = array_stats(sample, check=check)
    result.update(
        note="Estimated from sample",
        sampling="tiles",
        sample_size=int(sample.size),
        population_size=total,
        memory_mb=total * dtype.itemsize / 1e6,
        counts_exact=False,
    )
    result.pop("nan_count", None)
    result.pop("inf_count", None)
    if exact_counts:
        nan = inf = nonzero = 0
        for key in blocks(shape):
            if check:
                check()
            values = read_dataset(ds, key)
            nan += int(np.count_nonzero(np.isnan(values)))
            inf += int(np.count_nonzero(np.isinf(values)))
            nonzero += int(np.count_nonzero(values))
        result.update(
            nan_count=int(nan),
            inf_count=int(inf),
            counts_exact=True,
            sparsity=float((total - nonzero) / total),
        )
    return result


def blocks(shape, limit=CHUNK):
    """Bound allocations even for an individual axis much larger than the limit."""
    tile = [1] * len(shape)
    for i in range(len(shape) - 1, -1, -1):
        tile[i] = max(1, min(shape[i], limit))
        limit = max(1, limit // tile[i])
    for pos in np.ndindex(*(math.ceil(n / k) for n, k in zip(shape, tile))):
        yield tuple(slice(p * k, min((p + 1) * k, n)) for p, k, n in zip(pos, tile, shape))
