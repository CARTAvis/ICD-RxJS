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


def rectangle(source, target, center, size, angle=0):
    # Project each target pixel centre back into the source rectangle. The
    # target array bounds naturally clip regions with partial sky coverage.
    # The 1e-7 px margin is chosen for these geometries; casacore's LCPolygon
    # uses float relative near() (~1e-5, ~3e-3 px near x=300), and these
    # test regions stay well clear of that band except on exact boundary hits.
    y, x = np.indices(target.array_shape)
    sx, sy = pixel_to_pixel(target, source, x, y)
    dx, dy = sx - center[0], sy - center[1]
    c, s = np.cos(np.deg2rad(angle)), np.sin(np.deg2rad(angle))
    # casacore's LCPolygon uses float relative near() (~1e-5, up to ~2e-3 px near x=200);
    # HD163296 at 30 deg has minimum non-zero edge gap 2.58e-3 px, so reject (1e-7, 2e-3).
    ax, ay = np.abs(c * dx + s * dy), np.abs(c * dy - s * dx)
    hx, hy = size[0] / 2, size[1] / 2
    ambiguous = (((ax - hx > 1e-7) & (ax - hx < 2e-3) | (hx - ax > 1e-7) & (hx - ax < 2e-3)) & (ay <= hy + 2e-3)) | (
        ((ay - hy > 1e-7) & (ay - hy < 2e-3) | (hy - ay > 1e-7) & (hy - ay < 2e-3)) & (ax <= hx + 2e-3)
    )
    if np.any(ambiguous):
        raise ValueError(f"Pixel center within casacore near() tolerance of rectangle edge (center={center}, angle={angle})")
    return (ax <= hx + 1e-7) & (ay <= hy + 1e-7)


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
    qa_data = qa_profiles(qa, hashes)
    return dict(sha256=hashes, points=points, regions=regions, **qa_data)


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
