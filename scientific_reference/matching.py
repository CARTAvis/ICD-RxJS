"""Independent cross-image pixel masks and spectral sums."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from astropy.io import fits
from astropy.wcs import WCS
from astropy.wcs.utils import pixel_to_pixel

from fixture_checks import first_difference, fixture_json


def grid(target):
    # Every pixel is unique within and across files. FITS pixels are one-based,
    # while NumPy, the ICD and Astropy's high-level API are zero-based.
    z, y, x = np.indices((8 if target else 7, 16, 16))
    hdu = fits.PrimaryHDU((100000 * target + 10000 * z + 100 * y + x).astype(np.float32))
    scale = (0.8 if target else 1) / 3600
    hdu.header.update(CTYPE1="RA---SIN", CTYPE2="DEC--SIN", CRVAL1=45., CRVAL2=20.,
                      CRPIX1=6 if target else 8, CRPIX2=9 if target else 8,
                      CDELT1=-scale, CDELT2=scale, RADESYS="ICRS", BUNIT="K",
                      CRPIX3=1, CUNIT3="m/s", RESTFRQ=1e11)
    if target:
        c, s = np.cos(np.pi / 6), np.sin(np.pi / 6)
        hdu.header.update(PC1_1=c, PC1_2=-s, PC2_1=s, PC2_2=c,
                          CTYPE3="VOPT", CRVAL3=3004000., CDELT3=2700., SPECSYS="LSRK")
    else:
        hdu.header.update(CTYPE3="VRAD", CRVAL3=3000000., CDELT3=-3000., SPECSYS="BARYCENT")
    return hdu


# casacore's LCPolygon decides whether a pixel centre is on an edge with float near() at a
# relative tolerance of about 1e-5, so the band around an edge grows with the pixel coordinate:
# about 3.4e-3 px at x = 336, the farthest corner of the 30-degree HD163296 rectangle. A centre
# inside the rectangle is counted either way, but one just outside it may be counted by the
# backend and not here. NEAR_BAND covers coordinates up to MAX_COORDINATE.
NEAR_BAND = 4e-3
MAX_COORDINATE = 400

# The smallest distance of a pixel centre from the edge of an ellipse, as a part of its radius.
ELLIPSE_BAND = 1e-2


def rectangle(source, target, center, size, angle=0):
    # Project each target pixel centre back into the source rectangle. The
    # target array bounds naturally clip regions with partial sky coverage.
    # Centres within 1e-7 px of an edge are on it, and inside.
    y, x = np.indices(target.array_shape)
    sx, sy = pixel_to_pixel(target, source, x, y)
    dx, dy = sx - center[0], sy - center[1]
    c, s = np.cos(np.deg2rad(angle)), np.sin(np.deg2rad(angle))
    ax, ay = np.abs(c * dx + s * dy), np.abs(c * dy - s * dx)
    hx, hy = size[0] / 2, size[1] / 2
    inside = (ax <= hx + 1e-7) & (ay <= hy + 1e-7)
    near = (ax <= hx + NEAR_BAND) & (ay <= hy + NEAR_BAND)
    if np.abs(np.concatenate([sx[near], sy[near]])).max(initial=0) > MAX_COORDINATE:
        raise ValueError(f"Rectangle reaches beyond {MAX_COORDINATE} px, where casacore's near() band exceeds {NEAR_BAND} px")
    # For HD163296 at 30 degrees, the closest centre outside is 4.5e-3 px from an edge.
    if np.any(near & ~inside):
        raise ValueError(f"Pixel center outside the rectangle within casacore's near() band of an edge (center={center}, angle={angle})")
    return inside


def ellipse(source, target, center, size, angle=0):
    # CARTA's first ellipse radius is along +y, and the angle is counterclockwise.
    y, x = np.indices(target.array_shape)
    sx, sy = pixel_to_pixel(target, source, x, y)
    dx, dy = sx - center[0], sy - center[1]
    c, s = np.cos(np.deg2rad(angle)), np.sin(np.deg2rad(angle))
    radius = np.hypot((c * dy - s * dx) / size[0], (c * dx + s * dy) / size[1])
    # The backend may use a polygon for the ellipse, so no pixel centre may be close to its edge.
    if np.any(np.abs(radius - 1) < ELLIPSE_BAND):
        raise ValueError(f"Pixel center too close to the edge of the ellipse (center={center}, size={size}, angle={angle})")
    return radius < 1


def region(cube, mask):
    pixels = cube[:, mask].astype(float)
    plane = pixels[0]
    return dict(count=plane.size, minimum=plane.min().item(), maximum=plane.max().item(),
                means=pixels.mean(axis=1).tolist(), sums=pixels.sum(axis=1).tolist())


def references(qa, fixtures, write):
    cubes, axes, hashes = [], [], {}
    for target, name in enumerate(["match-source.fits", "match-target.fits"]):
        path = fixtures / name
        hdu = grid(target)
        if write:
            hdu.writeto(path, overwrite=True)
        data, header = fits.getdata(path, header=True)
        np.testing.assert_equal(data, hdu.data)
        hashes[name] = hashlib.sha256(path.read_bytes()).hexdigest()
        cubes.append(data)
        axes.append(WCS(header))
    source, target = [axis.celestial for axis in axes]
    points = []
    for x, y in [(7, 7), (10, 5), (5, 10), (3, 6)]:
        tx, ty = pixel_to_pixel(source, target, x, y)
        ix, iy = np.floor(np.array([tx, ty]) + .5).astype(int)
        if not (0 <= ix < cubes[1].shape[2] and 0 <= iy < cubes[1].shape[1]):
            raise ValueError("Point outside the target grid")
        points.append(dict(x=x, y=y, targetPixel=[int(ix), int(iy)], spectrum=cubes[1][:, iy, ix].tolist()))
    regions = []
    for center, size in [([7, 7], [6, 4]), ([4, 7], [6, 6])]:
        masks = [rectangle(source, wcs, center, size) for wcs in (source, target)]
        regions.append(dict(center=center, size=size,
                            images=[region(cube, mask) for cube, mask in zip(cubes, masks, strict=True)]))
    ellipses = []
    for name, size, angle in [("Circle", [3.2, 3.2], 0), ("Ellipse", [4.4, 1.6], 0), ("Tilted ellipse", [4.4, 1.6], 35)]:
        center = [6.75, 6.5]  # off the pixel centres, so that a wrong angle also changes the sums
        masks = [ellipse(source, wcs, center, size, angle) for wcs in (source, target)]
        ellipses.append(dict(name=name, center=center, size=size, rotation=angle,
                             images=[region(cube, mask) for cube, mask in zip(cubes, masks, strict=True)]))
    qa_data = qa_profiles(qa, hashes)
    return dict(sha256=hashes, points=points, regions=regions, ellipses=ellipses, **qa_data)


def qa_profiles(qa, hashes):
    # Check every channel of the existing MATCH_SPECTRAL requests.
    profiles = []
    counts = []
    for name in ["HD163296_CO_2_1.fits", "HD163296_13CO_2-1.fits", "HD163296_C18O_2-1.fits"]:
        path = qa / name
        with path.open("rb") as stream:
            hashes[name] = hashlib.file_digest(stream, "sha256").hexdigest()
        with fits.open(path) as hdus:
            cube_wcs = WCS(hdus[0].header, fix=False)
            if cube_wcs.wcs.specsys != "LSRK":
                raise ValueError(f"Expected LSRK for {name}")
            wcs = cube_wcs.celestial
            if not profiles:
                reference = wcs
            sums = []
            for angle in (0, 30):
                mask = rectangle(reference, wcs, (200, 200), (200, 200), angle)
                if len(counts) < 2:
                    counts.append(int(mask.sum()))
                pixels = hdus[0].data[0][:, mask]
                finite_any = np.isfinite(pixels).any(axis=1)
                totals = np.where(finite_any, np.nansum(pixels, axis=1, dtype=float), np.nan)
                sums.append([None if np.isnan(val) else float(val) for val in totals])
            profiles.append(sums)
    return dict(counts=counts, profiles=profiles)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--check", action="store_true")
    parser.add_argument("qa", type=Path)
    parser.add_argument("fixtures", type=Path)
    args = parser.parse_args()
    path = args.fixtures / "matching.json"
    data = references(args.qa, args.fixtures, args.write)
    if args.write:
        path.write_text(fixture_json(data))
    else:
        difference = first_difference(json.loads(path.read_text()), data, {"profiles"})
        if difference:
            raise SystemExit(difference)


if __name__ == "__main__":
    main()
