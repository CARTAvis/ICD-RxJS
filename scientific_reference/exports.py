"""Generate small FITS inputs and independent export expectations."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from astropy import units as u
from astropy.io import fits
from astropy.wcs import WCS
from astropy.wcs.utils import proj_plane_pixel_area

from fixture_checks import first_difference, fixture_json


def inputs():
    pol, channel, y, x = np.indices((3, 4, 12, 16))
    pixels = (1000 * pol + 200 * channel + 16 * y + x).astype(np.float32)
    pixels[:, :, 4, 6] = np.nan
    wcs = WCS(naxis=4)
    wcs.wcs.ctype = ["RA---TAN", "DEC--TAN", "FREQ", "STOKES"]
    wcs.wcs.crval = [124, -32, 1.42e9, 1]
    wcs.wcs.crpix = [8, 6, 1, 1]
    wcs.wcs.cdelt = [-2 / 3600, 2 / 3600, -1.25e6, 1]
    wcs.wcs.radesys = "ICRS"
    wcs.wcs.specsys = "LSRK"
    c, s = np.cos(np.pi / 6), np.sin(np.pi / 6)
    wcs.wcs.pc[:2, :2] = [[c, -s], [s, c]]
    cube = fits.PrimaryHDU(pixels, wcs.to_header())
    cube.header.update(BUNIT="Jy/beam", CASAMBM=True, RESTFRQ=1.42e9)
    p, ch = np.indices((3, 4)).reshape(2, -1)
    beams = fits.BinTableHDU.from_columns([
        fits.Column(name="BMAJ", format="1E", unit="arcsec", array=10 + ch + 2 * p),
        fits.Column(name="BMIN", format="1E", unit="arcsec", array=5 + ch + p),
        fits.Column(name="BPA", format="1E", unit="deg", array=-40 + 10 * ch + p),
        fits.Column(name="CHAN", format="1J", array=ch),
        fits.Column(name="POL", format="1J", array=p),
    ], name="BEAMS")
    beams.header.update(NPOL=3, NCHAN=4)
    gal = WCS(naxis=2)
    gal.wcs.ctype = ["GLON-SIN", "GLAT-SIN"]
    gal.wcs.crval = [87, 12]
    gal.wcs.crpix = [8, 6]
    gal.wcs.cdelt = [-3 / 3600, 3 / 3600]
    return {
        "export-ref-cube.fits": fits.HDUList([cube, beams]),
        "export-ref-gal.fits": fits.HDUList([fits.PrimaryHDU(pixels[0, 0], gal.to_header())]),
    }


def region_reference(file, wcs):
    center = {"x": 8.25, "y": 6.5}
    size = {"x": 4, "y": 2}
    rotation = 23
    x, y = center.values()
    sky = wcs.pixel_to_world(x, y)
    # CARTA's ellipse major axis starts along +y. Project that direction
    # into the local sky tangent plane and measure east from north.
    angle = np.deg2rad(rotation)
    tip = wcs.pixel_to_world(x - np.sin(angle), y + np.cos(angle))
    pa = sky.position_angle(tip).deg % 180
    scales = [v.to_value(u.arcsec) for v in wcs.proj_plane_pixel_scales()]
    return dict(file=file, frame=sky.frame.name, center=center, size=size, rotation=rotation,
                lon=float(sky.spherical.lon.deg), lat=float(sky.spherical.lat.deg),
                arcsec=[float(scale * length) for scale, length in zip(scales, size.values(), strict=True)],
                angle=round(float(pa), 5))


def flux_jy(values, area, major, minor):
    beam_area = np.pi * major * minor / (4 * np.log(2))
    return float(np.nansum(values, dtype=float) * area / beam_area)


def crop_reference(hdus, channels, stokes):
    wcs = WCS(hdus[0].header)
    area = float(proj_plane_pixel_area(wcs.celestial) * 3600**2)
    # Rectangle centred on (8, 6), including both boundary pixel centres.
    pixels = hdus[0].data[stokes, channels, 3:10, 4:13]
    axes = list(wcs.wcs.ctype)
    planes = []
    table = hdus["BEAMS"].data
    for p, pol in enumerate(range(stokes.start, stokes.stop)):
        for k, ch in enumerate(range(channels.start, channels.stop)):
            row, = table[(table["CHAN"] == ch) & (table["POL"] == pol)]
            major, minor, pa = map(float, (row["BMAJ"], row["BMIN"], row["BPA"]))
            values = pixels[p, k]
            planes.append(dict(channel=k, stokes=p, majorAxis=major, minorAxis=minor, pa=pa,
                               fluxJy=flux_jy(values, area, major, minor),
                               values=[float(v) if np.isfinite(v) else None for v in values.flat]))
    sky = []
    for x, y in [(0, 0), (8, 0), (1, 6)]:
        lon, lat = wcs.celestial.pixel_to_world_values(x + 4, y + 3)
        sky.append(dict(point=dict(x=x, y=y), raDeg=float(lon), decDeg=float(lat)))

    def selection(span):
        return [span.start, span.stop - 1, 1]

    return dict(channels=selection(channels), stokes=selection(stokes),
                axes=axes[:pixels.squeeze().ndim], shape=list(pixels.squeeze().shape[::-1]),
                frequenciesHz=wcs.spectral.pixel_to_world_values(np.arange(channels.start, channels.stop)).tolist(),
                stokesCodes=wcs.sub(["stokes"]).pixel_to_world_values(np.arange(stokes.start, stokes.stop)).tolist(),
                sky=sky, pixelAreaArcsec2=area, planes=planes)


def references(folder, write):
    regions = []
    checksums = {}
    for file, source in inputs().items():
        path = folder / file
        if write:
            source.writeto(path, overwrite=True)
        checksums[file] = hashlib.sha256(path.read_bytes()).hexdigest()
        with fits.open(path) as hdus:
            np.testing.assert_array_equal(hdus[0].data, source[0].data)
            regions.append(region_reference(file, WCS(hdus[0].header).celestial))
            if "BEAMS" in source:
                np.testing.assert_array_equal(hdus["BEAMS"].data, source["BEAMS"].data)
                saved = dict(file=file, center=dict(x=8, y=6), size=dict(x=8, y=6), cases=[
                    crop_reference(hdus, slice(1, 4), slice(1, 3)),
                    crop_reference(hdus, slice(1, 4), slice(1, 2)),
                    crop_reference(hdus, slice(2, 3), slice(2, 3)),
                ])
    return dict(sha256=checksums, regions=regions, saved=saved)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--write", action="store_true")
    action.add_argument("--check", action="store_true")
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    data = references(args.folder, args.write)
    fixture = args.folder / "exports.json"
    if args.write:
        fixture.write_text(fixture_json(data))
    else:
        error = first_difference(json.loads(fixture.read_text()), data,
                                 {"sky", "lon", "lat", "arcsec", "fluxJy", "pixelAreaArcsec2"})
        if error:
            raise SystemExit(error)
