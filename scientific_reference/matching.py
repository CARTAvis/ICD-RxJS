"""Independent cross-image pixel masks, spectra and animation channels."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from astropy import units as u
from astropy.coordinates import CartesianDifferential, CartesianRepresentation, ICRS, SkyCoord, SpectralCoord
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


def channels(source, target):
    # The observer is stationary at the barycentre. Only the sight line is
    # needed for the LSRK correction, so use a distant stationary target.
    if (source.wcs.specsys, target.wcs.specsys) != ("BARYCENT", "LSRK"):
        raise ValueError("Expected BARYCENT and LSRK grids")
    if (source.wcs.ctype[2], target.wcs.ctype[2]) != ("VRAD", "VOPT"):
        raise ValueError("Expected radio and optical velocity axes")
    observer = ICRS(CartesianRepresentation(
        [0, 0, 0] * u.au, differentials=CartesianDifferential([0, 0, 0] * u.km / u.s)))
    sky = SkyCoord(ra=source.wcs.crval[0]*u.deg, dec=source.wcs.crval[1]*u.deg, distance=1*u.kpc,
                   pm_ra_cosdec=0*u.mas/u.yr, pm_dec=0*u.mas/u.yr, radial_velocity=0*u.km/u.s)
    velocity = source.spectral.pixel_to_world_values(np.arange(source.pixel_shape[2])) * u.m/u.s
    freq = velocity.to(u.Hz, u.doppler_radio(source.wcs.restfrq * u.Hz))
    shifted = SpectralCoord(freq, observer=observer, target=sky).with_observer_stationary_relative_to("lsrk")
    optical = shifted.quantity.to_value(u.m/u.s, equivalencies=u.doppler_optical(target.wcs.restfrq * u.Hz))
    factor = (shifted.quantity / freq).to_value(u.one)
    np.testing.assert_allclose(factor, factor[0], rtol=1e-13)
    return target.spectral.world_to_pixel_values(optical), float(factor[0])


def rectangle(source, target, center, size, angle=0):
    # Project each target pixel centre back into the source rectangle. The
    # target array bounds naturally clip regions with partial sky coverage.
    y, x = np.indices(target.array_shape)
    sx, sy = pixel_to_pixel(target, source, x, y)
    dx, dy = sx - center[0], sy - center[1]
    c, s = np.cos(np.deg2rad(angle)), np.sin(np.deg2rad(angle))
    return ((np.abs(c*dx + s*dy) <= size[0]/2 + 1e-7) &
            (np.abs(c*dy - s*dx) <= size[1]/2 + 1e-7))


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
    matched, factor = channels(*axes)
    indices = np.floor(matched + .5).astype(int)
    if np.any((indices < 0) | (indices >= len(cubes[1]))):
        raise ValueError("Animation falls outside the target spectral range")
    # The ICD carries fractional channel numbers in float32.
    animation = dict(frequencyRatio=factor, frameNumbers=matched.astype(np.float32).tolist(), channels=indices.tolist(),
                     means=np.array(regions[0]["images"][1]["means"])[indices].tolist())

    qa_data = qa_profiles(qa, hashes)
    return dict(sha256=hashes, points=points, regions=regions, animation=animation, **qa_data)


def qa_profiles(qa, hashes):
    # Check every channel of the existing MATCH_SPECTRAL requests, including
    # the two isotopologues with descending frequency axes.
    profiles = []
    velocities = [0, 5, 10, 20]
    radio_channels = []
    for name in ["HD163296_CO_2_1.fits", "HD163296_13CO_2-1.fits", "HD163296_C18O_2-1.fits"]:
        path = qa / name
        with path.open("rb") as stream:
            hashes[name] = hashlib.file_digest(stream, "sha256").hexdigest()
        with fits.open(path) as hdus:
            cube_wcs = WCS(hdus[0].header, fix=False)
            if cube_wcs.wcs.specsys != "LSRK":
                raise ValueError(f"Expected LSRK for {name}")
            frequencies = (velocities * u.km/u.s).to_value(
                u.Hz, equivalencies=u.doppler_radio(cube_wcs.wcs.restfrq * u.Hz))
            radio_channels.append(cube_wcs.spectral.world_to_pixel_values(frequencies).round(7).tolist())
            wcs = cube_wcs.celestial
            if not profiles:
                reference = wcs
            sums = []
            for angle in (0, 30):
                mask = rectangle(reference, wcs, (200, 200), (200, 200), angle)
                pixels = hdus[0].data[0][:, mask]
                sums.append(np.nansum(pixels, axis=1, dtype=float).tolist())
            profiles.append(sums)
    return dict(velocitiesKmS=velocities, radioChannels=radio_channels, profiles=profiles)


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
        difference = first_difference(json.loads(path.read_text()), data, {"frequencyRatio", "profiles"})
        if difference:
            raise SystemExit(difference)


if __name__ == "__main__":
    main()
