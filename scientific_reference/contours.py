"""Independent contours for ramps, a split ramp and a single convex peak."""

import argparse
import json
from pathlib import Path

import numpy as np
from astropy.io import fits

from fixture_checks import first_difference, fixture_json


def images():
    y, x = np.indices((16, 20), dtype=np.float32)
    ramp = 3 * x + 2
    masked = ramp.copy()
    masked[6:9] = np.nan
    # Falls with y, so TraceLevel starts the path from its left-edge search.
    ramp_vertical = 3 * (15 - y) + 2
    ramp_reversed = 3 * (19 - x) + 2
    py, px = np.indices((17, 21), dtype=np.float32)
    peak = np.maximum(0, 50 - (px - 9) ** 2 - 2 * (py - 8) ** 2)
    return {
        "ramp": ramp,
        "masked": masked,
        "ramp-vertical": ramp_vertical,
        "ramp-reversed": ramp_reversed,
        "peak": peak,
    }


def ramp_paths(data, level, scale=1, offset=0):
    # Solve an affine horizontal or vertical ramp at pixel centres. NaNs are below
    # every contour level, so masked horizontal ramps follow finite edges out.
    h, w = data.shape
    rows = np.flatnonzero(np.isfinite(data[:, 0]))
    if len(rows) > 1 and np.allclose(data[rows[0]], data[rows[1]], equal_nan=True):
        row = data[rows[0]]
        step = (row[1] - row[0]).item()
        x = (level - row[0].item()) / step
        if not 0 < x < w - 1:
            return []
        edge = [i for i in (range(int(x) + 1, w) if step > 0 else reversed(range(0, int(np.ceil(x)))))]
        paths = []
        for run in np.split(rows, np.flatnonzero(np.diff(rows) > 1) + 1):
            path = [[(x + 0.5) * scale + offset, (j + 0.5) * scale + offset] for j in run.tolist()]
            if run[0] > 0:
                path = [[(i + 0.5) * scale + offset, path[0][1]] for i in reversed(edge)] + path
            if run[-1] < h - 1:
                path.extend([[(i + 0.5) * scale + offset, path[-1][1]] for i in edge])
            paths.append(path)
        return paths
    cols = np.flatnonzero(np.isfinite(data[0, :]))
    if len(cols) > 1 and np.allclose(data[:, cols[0]], data[:, cols[1]], equal_nan=True):
        col = data[:, cols[0]]
        step = (col[1] - col[0]).item()
        y = (level - col[0].item()) / step
        if not 0 < y < h - 1:
            return []
        return [[[(i + 0.5) * scale + offset, (y + 0.5) * scale + offset] for i in range(w)]]
    raise ValueError("Expected an affine ramp along x or y")


def gaussian_1d_valid(data, weights, axis):
    """Apply a 1D NaN-renormalizing valid-region convolution along axis."""
    k = len(weights)
    radius = (k - 1) // 2
    windows = np.lib.stride_tricks.sliding_window_view(data, k, axis=axis)
    # Move the window axis to the end for weighting.
    finite = np.isfinite(windows)
    w_sum = (finite * weights).sum(axis=-1)
    vals = np.where(finite, windows, 0.0)
    out = np.divide((vals * weights).sum(axis=-1), w_sum, out=np.full(w_sum.shape, np.nan), where=w_sum > 0)
    return out


def smooth(data, mode, factor):
    if mode == "BlockAverage":
        h, w = data.shape
        padded = np.pad(data.astype(float), ((0, -h % factor), (0, -w % factor)), constant_values=np.nan)
        blocks = padded.reshape(padded.shape[0] // factor, factor, padded.shape[1] // factor, factor)
        counts = np.isfinite(blocks).sum(axis=(1, 3))
        sums = np.nansum(blocks, axis=(1, 3))
        return np.divide(sums, counts, out=np.full_like(sums, np.nan), where=counts > 0), factor, 0
    if mode == "GaussianBlur":
        radius = factor - 1
        axis = np.arange(-radius, radius + 1)
        weights = np.exp(-0.5 * (axis / (radius / 2)) ** 2)
        weights /= weights.sum()
        # Smoothing.cc applies separable horizontal then vertical NaN-aware passes,
        # and puts the original NaNs back once, after both passes.
        horiz = gaussian_1d_valid(data, weights, axis=1)
        vert = gaussian_1d_valid(horiz, weights, axis=0)
        h, w = data.shape
        return np.where(np.isfinite(data[radius : h - radius, radius : w - radius]), vert, np.nan), 1, radius
    return data, 1, 0


def peak_paths(data, level, scale, offset):
    # Intersect all horizontal and vertical grid edges independently. The
    # chosen levels avoid corner ties and surround a single convex maximum.
    if np.isnan(data).any():
        raise ValueError("peak_paths requires finite data without NaNs")
    if np.any(data == level):
        raise ValueError(f"Contour level {level} hits an exact grid value")
    h, w = data.shape
    points = []
    cells = []
    for axis in (0, 1):
        grid = data.swapaxes(0, axis)
        a, b = grid[:-1].swapaxes(0, axis), grid[1:].swapaxes(0, axis)
        for y, x in np.argwhere((a < level) != (b < level)):
            crossing = np.array([y, x], dtype=float)
            crossing[axis] += (level - a[y, x]) / (b[y, x] - a[y, x])
            points.append((crossing[::-1] + 0.5) * scale + offset)
            if axis == 0:
                cells.append({(int(y), c) for c in (int(x) - 1, int(x)) if 0 <= c < w - 1})
            else:
                cells.append({(r, int(x)) for r in (int(y) - 1, int(y)) if 0 <= r < h - 1})
    if not points:
        return []
    vertices = np.array(points)
    dx, dy = (vertices - vertices.mean(axis=0)).T
    order = np.argsort(np.arctan2(dy, dx))
    # Always start with the first grid crossing, even if atan2 wraps at ±pi.
    ring_order = np.roll(order, -order.argmin())
    ring = vertices[ring_order].tolist()
    if len(ring) < 4 or len({tuple(v) for v in ring}) != len(ring):
        raise ValueError("Contour is not a single simple closed loop")
    if any(not (cells[a] & cells[b]) for a, b in zip(ring_order, np.roll(ring_order, -1))):
        raise ValueError("Contour is not a single simple closed loop")
    return [ring + ring[:1]]


def references(folder, write):
    cases = []
    for name, source in images().items():
        file = f"contour-{name}.fits"
        if write:
            fits.writeto(folder / file, source, overwrite=True)
        data = fits.getdata(folder / file).astype(float)
        np.testing.assert_array_equal(data, source)
        modes = [("NoSmoothing", 1)]
        if name in ("masked", "peak"):
            modes.extend([("GaussianBlur", 3), ("BlockAverage", 2)])
        if name == "peak":
            modes.extend([("BlockAverage", 3), ("BlockAverage", 4)])
        for mode, factor in modes:
            grid, scale, offset = smooth(data, mode, factor)
            contours = []
            for level in (13.25, 32.35, 65):
                paths = (
                    peak_paths(grid, level, scale, offset)
                    if name == "peak"
                    else ramp_paths(grid, level, scale, offset)
                )
                contours.append({"level": level, "paths": paths})
            cases.append({"file": file, "mode": mode, "factor": factor, "contours": contours})
    return cases


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--write", action="store_true")
    action.add_argument("--check", action="store_true")
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    cases = references(args.folder, args.write)
    fixture = args.folder / "contours.json"
    if args.write:
        fixture.write_text(fixture_json(cases))
    else:
        error = first_difference(json.loads(fixture.read_text()), cases, {"paths"})
        if error:
            raise SystemExit(error)
