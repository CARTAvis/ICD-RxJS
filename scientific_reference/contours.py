"""Independent contours for a ramp, a split ramp and a single convex peak."""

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
    peak = np.maximum(0, 50 - (x - 8)**2 - 2 * (y - 7)**2)
    return {"ramp": ramp, "masked": masked, "peak": peak}


def ramp_paths(data, level):
    # Solve the affine ramp at pixel centres. NaNs are below every contour
    # level, so the path follows the last finite row out to the right edge.
    x = (level - data[0, 0].item()) / (data[0, 1] - data[0, 0]).item()
    if not 0 < x < data.shape[1] - 1:
        return []
    rows = np.flatnonzero(np.isfinite(data[:, 0]))
    paths = []
    for run in np.split(rows, np.flatnonzero(np.diff(rows) > 1) + 1):
        path = [[x + 0.5, j + 0.5] for j in run.tolist()]
        edge = [i + 0.5 for i in range(int(x) + 1, data.shape[1])]
        if run[0] > 0:
            path = [[i, path[0][1]] for i in reversed(edge)] + path
        if run[-1] < len(data) - 1:
            path.extend([[i, path[-1][1]] for i in edge])
        paths.append(path)
    return paths


def smooth(data, mode, factor):
    if mode == "BlockAverage":
        h, w = data.shape
        return data.reshape(h // factor, factor, w // factor, factor).mean(axis=(1, 3)), factor, 0
    if mode == "GaussianBlur":
        radius = factor - 1
        axis = np.arange(-radius, radius + 1)
        weights = np.exp(-0.5 * (axis / (radius / 2))**2)
        kernel = np.outer(weights, weights)
        windows = np.lib.stride_tricks.sliding_window_view(data, kernel.shape)
        return (windows * (kernel / kernel.sum())).sum(axis=(-1, -2)), 1, radius
    return data, 1, 0


def peak_paths(data, level, scale, offset):
    # Intersect all horizontal and vertical grid edges independently. The
    # chosen levels avoid corner ties and surround a single convex maximum.
    points = []
    for axis in (0, 1):
        grid = data.swapaxes(0, axis)
        a, b = grid[:-1].swapaxes(0, axis), grid[1:].swapaxes(0, axis)
        for y, x in np.argwhere((a < level) != (b < level)):
            crossing = np.array([y, x], dtype=float)
            crossing[axis] += (level - a[y, x]) / (b[y, x] - a[y, x])
            points.append((crossing[::-1] + 0.5) * scale + offset)
    if not points:
        return []
    vertices = np.array(points)
    dx, dy = (vertices - vertices.mean(axis=0)).T
    order = np.argsort(np.arctan2(dy, dx))
    # Always start with the first grid crossing, even if atan2 wraps at ±pi.
    ring = vertices[np.roll(order, -order.argmin())].tolist()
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
        if name == "peak":
            modes.extend([("GaussianBlur", 3), ("BlockAverage", 2)])
        for mode, factor in modes:
            grid, scale, offset = smooth(data, mode, factor)
            contours = []
            for level in (13.25, 32.5, 65):
                paths = peak_paths(grid, level, scale, offset) if name == "peak" else ramp_paths(grid, level)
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
