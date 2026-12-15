"""Generate FITS pixels and independent NumPy spatial profiles and raster tiles."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from astropy.io import fits

from fixture_checks import first_difference, fixture_json


def gradient():
    y, x = np.indices((19, 517))
    # A ramp with reversals makes ordered min/max pairs distinguishable.
    data = (x % 89 + y**2 - 2 * (x % 7)**2).astype(np.float32)
    data[4:12, 16:24] = np.nan
    data[8, 255:258] = np.nan
    data[0, 0] = data[-1, -1] = data[5, 514] = np.nan
    hdu = fits.PrimaryHDU(data)
    hdu.header.update(CTYPE1="RA---SIN", CTYPE2="DEC--SIN", CRVAL1=45., CRVAL2=20.,
                      CRPIX1=259., CRPIX2=10., CDELT1=-1/3600, CDELT2=1/3600, BUNIT="K")
    return hdu


def tall():
    y, x = np.indices((260, 19))
    data = (y % 89 + x**2 - 2 * (y % 7)**2).astype(np.float32)
    data[16:24, 4:12] = np.nan
    data[255:258, 8] = np.nan
    data[0, 0] = data[-1, -1] = data[258, 5] = np.nan
    hdu = fits.PrimaryHDU(data)
    hdu.header.update(CTYPE1="RA---SIN", CTYPE2="DEC--SIN", CRVAL1=45., CRVAL2=20.,
                      CRPIX1=10., CRPIX2=130., CDELT1=-1/3600, CDELT2=1/3600, BUNIT="K")
    return hdu


def samples(array):
    # Round once to the precision of the uncompressed ICD stream.
    return [None if np.isnan(v) else int(v) if v.is_integer() else float(v)
            for v in np.asarray(array, dtype=np.float32).ravel()]


def decimate(values, start, end, mip):
    if mip == 1:
        return values[start:end]
    block = 2 * mip
    first = (start + block - 1) // block
    stop = (end + block - 1) // block
    result = []
    for i in range(first, stop):
        part = values[i * block:(i + 1) * block]
        if not np.isfinite(part).any():
            result.extend([np.nan, np.nan])
        else:
            result.extend(part[sorted([np.nanargmin(part), np.nanargmax(part)])])
    return result


def line_profile(data, points, width):
    """Average finite pixel centres in a perpendicular aperture at every sample."""
    y, x = np.indices(data.shape)
    result = []
    for start, end in zip(points, points[1:]):
        delta = np.subtract(end, start)
        length = np.linalg.norm(delta)
        if length == 0 or width < 1:
            raise ValueError("Empty segment or aperture")
        dx, dy = delta / length
        # Axis-aligned cuts sample a single column or row. Oblique cuts
        # integrate three pixels along the line to avoid gaps.
        along = 1 if dx == 0 or dy == 0 else 3
        if len(points) == 2:
            # Signed offsets increase toward the first point.
            half = int(length // 2)
            steps = length / 2 - np.arange(-half, half + 1)
        else:
            # Distance increases from the first point. Dropping index 0 on subsequent
            # segments assumes integer-length segments where the backend suppresses the
            # duplicate joint sample (within half a step of the vertex).
            steps = np.arange(int(bool(result)), int(length + .5) + 1)
        for step in steps:
            u = x - (start[0] + step * dx)
            v = y - (start[1] + step * dy)
            selection = (np.abs(dx*u + dy*v) <= along/2) & (np.abs(dx*v - dy*u) <= width/2)
            finite = data[selection & np.isfinite(data)]
            result.append(finite.mean(dtype=float) if finite.size else np.nan)
    return result


def downsample(data, mip):
    """Average finite pixels, including incomplete blocks on the right and bottom."""
    height, width = data.shape
    padded = np.pad(data.astype(float), ((0, -height % mip), (0, -width % mip)), constant_values=np.nan)
    blocks = padded.reshape(padded.shape[0] // mip, mip, padded.shape[1] // mip, mip)
    counts = np.isfinite(blocks).sum(axis=(1, 3))
    sums = np.nansum(blocks, axis=(1, 3))
    return np.divide(sums, counts, out=np.full_like(sums, np.nan), where=counts > 0)


def _tiles(data):
    layers = int(np.ceil(np.log2(np.ceil(max(data.shape) / 256))))
    mips = [1 << shift for shift in range(layers, -1, -1)]
    tiles = []
    for layer, mip in enumerate(mips):
        plane = downsample(data, mip)
        for top in range(0, plane.shape[0], 256):
            for left in range(0, plane.shape[1], 256):
                tile = plane[top:top+256, left:left+256]
                tiles.append(dict(layer=layer, x=left//256, y=top//256, width=tile.shape[1], height=tile.shape[0],
                                  values=samples(tile)))
    return tiles


def reference(path, tall_path):
    data = fits.getdata(path)
    np.testing.assert_equal(data, gradient().data)
    tall_data = fits.getdata(tall_path)
    np.testing.assert_equal(tall_data, tall().data)
    cursors = []
    for x, y, mip, slice_bounds in [
        (257, 7, 1, {}),
        (0, 18, 1, {}),
        (516, 0, 1, {}),
        (18, 8, 1, {}),
        (516, 18, 1, {}),
        (18, 8, 2, {}),
        (18, 8, 4, {}),
        (0, 0, 2, {"x": (3, 514), "y": (3, 16)}),
        (257, 7, 1, {"x": (5, 300), "y": (2, 15)}),
    ]:
        profiles = []
        for axis, values in [("x", data[y]), ("y", data[:, x])]:
            start, end = slice_bounds.get(axis, (0, len(values)))
            profiles.append(dict(coordinate=axis, start=start, end=end, mip=mip,
                                 values=samples(decimate(values, start, end, mip))))
        cursors.append(dict(x=x, y=y, value=samples(data[y, x])[0], profiles=profiles))
    lines = []
    for points, widths in [
        ([(0, 8), (516, 8)], [1, 3, 5]),
        ([(30, 4), (38, 12)], [1, 3, 5]),
        ([(516, 0), (516, 18)], [1, 3]),
        ([(10, 8), (20, 8), (20, 16), (6, 16)], [1, 3]),
    ]:
        for averaging in widths:
            lines.append(dict(points=[dict(x=x, y=y) for x, y in points], width=averaging,
                              values=samples(line_profile(data, points, averaging))))
    return dict(file=path.name, sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                tallFile=tall_path.name, tallSha256=hashlib.sha256(tall_path.read_bytes()).hexdigest(),
                cursors=cursors, lines=lines, tiles=_tiles(data), tallTiles=_tiles(tall_data))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--check", action="store_true")
    parser.add_argument("fixtures", type=Path)
    args = parser.parse_args()
    path = args.fixtures / "spatial-raster.fits"
    tall_path = args.fixtures / "spatial-raster-tall.fits"
    output = path.with_suffix(".json")
    if args.write:
        gradient().writeto(path, overwrite=True)
        tall().writeto(tall_path, overwrite=True)
        output.write_text(fixture_json(reference(path, tall_path)))
    else:
        difference = first_difference(json.loads(output.read_text()), reference(path, tall_path))
        if difference:
            raise SystemExit(difference)


if __name__ == "__main__":
    main()
