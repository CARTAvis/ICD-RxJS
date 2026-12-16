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

SKEW_PC = [[1.2, 0.3], [0.1, 0.9]]
# Saved crop: a rectangle centred on pixel (8, 6) and 8 x 6 pixels in size.
CROP_CENTER = {"x": 8, "y": 6}
CROP_SIZE = {"x": 8, "y": 6}
# (channels, stokes, keepDegenerate), each selection as SAVE_FILE's [start, end, stride].
SAVED_CASES = [
    ([1, 3, 1], [1, 2, 1], False),
    ([1, 3, 1], [1, 1, 1], False),
    ([2, 2, 1], [2, 2, 1], False),
    ([2, 2, 1], [1, 2, 1], False),
    ([1, 3, 1], [0, 2, 2], False),
    ([2, 2, 1], [1, 1, 1], True),
]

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
    # Sheared pixels: the PC rows are not orthogonal, so |det CD| differs from the
    # product of the lengths of the rows of CD.
    skew = WCS(naxis=2)
    skew.wcs.ctype = ["RA---TAN", "DEC--TAN"]
    skew.wcs.crval = [124, -32]
    skew.wcs.crpix = [8, 6]
    skew.wcs.cdelt = [-2 / 3600, 2 / 3600]
    skew.wcs.pc = SKEW_PC
    skew.wcs.radesys = "ICRS"
    skewed = fits.PrimaryHDU(pixels[0, 0], skew.to_header())
    skewed.header.update(BUNIT="Jy/beam", BMAJ=10 / 3600, BMIN=5 / 3600, BPA=0)
    return {
        "export-ref-cube.fits": fits.HDUList([cube, beams]),
        "export-ref-gal.fits": fits.HDUList([fits.PrimaryHDU(pixels[0, 0], gal.to_header())]),
        "export-ref-skew.fits": fits.HDUList([skewed]),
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


def crop_slices(center, size):
    """Pixels whose centres lie inside or on the edge of the rectangle, as (y, x) slices."""
    def span(axis):
        low, high = center[axis] - size[axis] / 2, center[axis] + size[axis] / 2
        return slice(int(np.ceil(low)), int(np.floor(high)) + 1)
    return span("y"), span("x")


def selected(selection):
    start, end, stride = selection
    return list(range(start, end + 1, stride))


def crop_reference(hdus, channel_selection, stokes_selection, keep_degenerate):
    wcs = WCS(hdus[0].header)
    area = float(proj_plane_pixel_area(wcs.celestial) * 3600**2)
    channels, stokes = selected(channel_selection), selected(stokes_selection)
    rows, columns = crop_slices(CROP_CENTER, CROP_SIZE)
    pixels = hdus[0].data[np.ix_(stokes, channels)][:, :, rows, columns]
    # FITS order: RA, DEC, FREQ, STOKES. Without keepDegenerate, CARTA drops length-1 axes
    # other than the two spatial ones, and their coordinates are not written.
    lengths = [pixels.shape[3], pixels.shape[2], len(channels), len(stokes)]
    kept = [axis for axis, length in enumerate(lengths) if axis < 2 or keep_degenerate or length > 1]
    planes = []
    table = hdus["BEAMS"].data
    for p, pol in enumerate(stokes):
        for k, ch in enumerate(channels):
            row, = table[(table["CHAN"] == ch) & (table["POL"] == pol)]
            major, minor, pa = map(float, (row["BMAJ"], row["BMIN"], row["BPA"]))
            values = pixels[p, k]
            planes.append(dict(channel=k, stokes=p, majorAxis=major, minorAxis=minor, pa=pa,
                               fluxJy=flux_jy(values, area, major, minor),
                               values=[float(v) if np.isfinite(v) else None for v in values.flat]))
    sky = []
    for x, y in [(0, 0), (8, 0), (1, 6)]:
        lon, lat = wcs.celestial.pixel_to_world_values(x + columns.start, y + rows.start)
        sky.append(dict(point=dict(x=x, y=y), raDeg=float(lon), decDeg=float(lat)))

    return dict(channels=channel_selection, stokes=stokes_selection, keepDegenerate=keep_degenerate,
                axes=[wcs.wcs.ctype[axis] for axis in kept], shape=[lengths[axis] for axis in kept],
                frequenciesHz=wcs.spectral.pixel_to_world_values(channels).tolist() if 2 in kept else [],
                stokesCodes=wcs.sub(["stokes"]).pixel_to_world_values(stokes).tolist() if 3 in kept else [],
                sky=sky, pixelAreaArcsec2=area, planes=planes)


def channel_stride_reference(hdus, channel_selection, stokes_selection):
    """Frequencies of a channel stride, and of the contiguous range that ignores the stride."""
    spectral = WCS(hdus[0].header).spectral
    start, end, _ = channel_selection
    return dict(channels=channel_selection, stokes=stokes_selection,
                frequenciesHz=spectral.pixel_to_world_values(selected(channel_selection)).tolist(),
                unstridedFrequenciesHz=spectral.pixel_to_world_values(list(range(start, end + 1))).tolist())


def skew_reference(file, hdus):
    """Flux density of the whole image from the projected pixel area |det CD|.

    CARTA takes the pixel area from casacore's increments, which include the length of each PC
    row, so its area is |CDELT1 CDELT2| |PC row 1| |PC row 2|. This equals |det CD| only when the
    PC rows are orthogonal.
    """
    header = hdus[0].header
    wcs = WCS(header)
    major, minor = header["BMAJ"] * 3600, header["BMIN"] * 3600
    area = float(proj_plane_pixel_area(wcs) * 3600**2)
    row_lengths = float(np.prod(np.linalg.norm(wcs.wcs.get_pc(), axis=1)))
    increments = float(abs(np.prod(wcs.wcs.cdelt)) * 3600**2 * row_lengths)
    values = hdus[0].data
    return dict(file=file, pixelAreaArcsec2=area, fluxJy=flux_jy(values, area, major, minor),
                incrementAreaArcsec2=increments, incrementFluxJy=flux_jy(values, increments, major, minor))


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
            if file == "export-ref-skew.fits":
                skew = skew_reference(file, hdus)
                continue
            regions.append(region_reference(file, WCS(hdus[0].header).celestial))
            if "BEAMS" in source:
                np.testing.assert_array_equal(hdus["BEAMS"].data, source["BEAMS"].data)
                saved = dict(file=file, center=CROP_CENTER, size=CROP_SIZE,
                             cases=[crop_reference(hdus, *case) for case in SAVED_CASES],
                             channelStride=channel_stride_reference(hdus, [1, 3, 2], [1, 1, 1]))
    return dict(sha256=checksums, regions=regions, saved=saved, skew=skew)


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
                                 {"sky", "lon", "lat", "arcsec", "fluxJy", "pixelAreaArcsec2",
                                  "incrementAreaArcsec2", "incrementFluxJy"})
        if error:
            raise SystemExit(error)
