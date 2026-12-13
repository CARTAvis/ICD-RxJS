"""Generate independent NumPy and Astropy references for selected ICD image products."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from astropy import units as u
from astropy.io import fits
from astropy.wcs import WCS

from fixture_checks import first_difference


def json_values(values):
    return [round(float(value), 12) if np.isfinite(value) else None for value in values]


def cursor_profiles(hdu):
    points = [(316, 401), (106, 135)]
    return {
        "profiles": [
            {"point": {"x": x, "y": y}, "values": [float(value) if np.isfinite(value) else None for value in hdu.section[0, :, y, x]]}
            for x, y in points
        ]
    }


def moment_maps(hdu):
    start, end = 73, 114
    center_x, center_y = 218, 218
    half_size = 100
    minimum, maximum = 0.1, 1.0
    rest_frequency = 230538000000
    channels = np.arange(start, end + 1)
    frequency = WCS(hdu.header, fix=False).spectral.pixel_to_world_values(channels) * u.Hz
    velocity = frequency.to_value(u.km / u.s, equivalencies=u.doppler_radio(rest_frequency * u.Hz))
    channel_width = abs(velocity[1] - velocity[0])

    samples = []
    for x, y in [(210, 218), (218, 218), (224, 210), (232, 228), (238, 220), (118, 118)]:
        spectrum = hdu.section[0, start:end + 1, y, x]
        mask = np.isfinite(spectrum) & (spectrum >= minimum) & (spectrum <= maximum)
        values = spectrum[mask].astype(np.float64)
        coords = velocity[mask]
        moments = [None] * 13
        if values.size:
            mean = values.mean()
            weighted = np.average(coords, weights=values)
            moments[0] = mean
            moments[1] = values.sum() * channel_width
            moments[2] = weighted
            moments[3] = np.sqrt(np.average((coords - weighted) ** 2, weights=values))
            moments[4] = np.median(values)
            # Median coordinate is the first channel to reach half the included intensity.
            cumulative = np.cumsum(values)
            moments[5] = coords[np.searchsorted(cumulative, cumulative[-1] / 2)]
            if values.size > 1:
                moments[6] = values.std(ddof=1)
            moments[7] = np.sqrt(np.mean(values ** 2))
            moments[8] = np.mean(np.abs(values - mean))
            maximum_index = values.argmax()
            minimum_index = values.argmin()
            moments[9:13] = [values[maximum_index], coords[maximum_index], values[minimum_index], coords[minimum_index]]
        samples.append({
            "x": x - (center_x - half_size),
            "y": y - (center_y - half_size),
            "values": json_values([value if value is not None else np.nan for value in moments]),
        })

    region = hdu.section[
        0, :, center_y - half_size:center_y + half_size + 1, center_x - half_size:center_x + half_size + 1
    ]
    region_sum = np.sum(np.where(np.isfinite(region), region, 0), axis=(1, 2), dtype=np.float64)
    return {
        "regionSum": json_values(region_sum),
        "center": {"x": center_x, "y": center_y},
        "size": {"x": half_size * 2, "y": half_size * 2},
        "spectralRange": {"min": start, "max": end},
        "pixelRange": {"min": minimum, "max": maximum},
        "restFrequency": rest_frequency,
        "samples": samples,
    }


def pv_diagram(hdu):
    start, end = 73, 114
    left, right, y = 206, 230, 218
    width = 1
    cut = hdu.section[0, start:end + 1, y, left:right + 1]
    # The offset axis increases toward the first control point.
    return {
        "points": [{"x": left, "y": y}, {"x": right, "y": y}],
        "width": width,
        "spectralRange": {"min": start, "max": end},
        "rows": [json_values(row[::-1]) for row in cut],
    }


def region_statistics(hdu):
    header = hdu.header
    pixel_area = abs(np.linalg.det(WCS(header, fix=False).celestial.pixel_scale_matrix))
    beam_area = np.pi * header["BMAJ"] * header["BMIN"] / (4 * np.log(2))
    plane = hdu.section[0, 0, :, :]
    y, x = np.ogrid[:plane.shape[0], :plane.shape[1]]
    center = {"x": 212, "y": 464}
    rectangle = {"x": 10, "y": 10}
    ellipse = {"x": 4.3, "y": 2.7}
    vertices = [{"x": 207, "y": 460}, {"x": 219, "y": 461}, {"x": 213, "y": 471}]
    dx, dy = x - center["x"], y - center["y"]
    box = (abs(dx) <= rectangle["x"] / 2) & (abs(dy) <= rectangle["y"] / 2)
    # The ICD ellipse sizes are major and minor radii. Its angle is measured from +y.
    oval = (dy / ellipse["x"]) ** 2 + (dx / ellipse["y"]) ** 2 <= 1
    triangle = np.ones(plane.shape, dtype=bool)
    for a, b in zip(vertices, vertices[1:] + vertices[:1], strict=True):
        triangle &= (b["x"] - a["x"]) * (y - a["y"]) >= (b["y"] - a["y"]) * (x - a["x"])

    cases = []
    for kind, points, mask in (
        ("RECTANGLE", [center, rectangle], box),
        ("ELLIPSE", [center, ellipse], oval),
        ("POLYGON", vertices, triangle),
    ):
        pixels = plane[mask & np.isfinite(plane)].astype(np.float64)
        total = pixels.sum()
        stats = {
            "NumPixels": pixels.size,
            "Sum": total,
            "Mean": pixels.mean(),
            "RMS": np.sqrt(np.mean(pixels ** 2)),
            "Sigma": np.std(pixels, ddof=1),
            "SumSq": np.sum(pixels ** 2),
            "Min": pixels.min(),
            "Max": pixels.max(),
            "Extrema": pixels[np.argmax(abs(pixels))],
            "FluxDensity": total * pixel_area / beam_area,
        }
        cases.append({"kind": kind, "points": points, "stats": {key: float(value) for key, value in stats.items()}})
    return {"cases": cases}


def saved_crop(hdu):
    x, y, radius = 210, 145, 5
    channels = [2, 6, 1]
    first, last, stride = channels
    rest_frequency = 86_000_000_000
    data = hdu.section[0, first:last + 1:stride, y - radius:y + radius + 1, x - radius:x + radius + 1]
    wcs = WCS(hdu.header, fix=False)
    frequency = wcs.spectral.pixel_to_world_values(np.arange(first, last + 1, stride)) * u.Hz
    velocity = frequency.to_value(u.km / u.s, equivalencies=u.doppler_radio(rest_frequency * u.Hz))
    sky = []
    for px, py in [(0, 0), (5, 5), (10, 10)]:
        ra, dec = wcs.celestial.pixel_to_world_values(x - radius + px, y - radius + py)
        sky.append({"point": {"x": px, "y": py}, "raDeg": float(ra), "decDeg": float(dec)})
    return {
        "center": {"x": x, "y": y},
        "size": {"x": radius * 2, "y": radius * 2},
        "channels": channels,
        "restFrequency": rest_frequency,
        "axes": list(wcs.wcs.ctype),
        "shape": list(reversed((1, *data.shape))),
        "frequenciesHz": frequency.value.tolist(),
        "velocitiesKmS": velocity.tolist(),
        "sky": sky,
        "planes": [
            [float(pixel) if np.isfinite(pixel) else None for pixel in plane.flat] for plane in data
        ],
    }


def small_moment_map(hdu):
    x, y, radius = 190, 280, 6
    start, end = 73, 114
    rest_frequency = 230_538_000_000
    minimum, maximum = 0.1, 1.0
    data = hdu.section[0, start:end + 1, y - radius:y + radius + 1, x - radius:x + radius + 1]
    mask = np.isfinite(data) & (data >= minimum) & (data <= maximum)
    spectral = WCS(hdu.header, fix=False).spectral
    frequency = spectral.pixel_to_world_values([start, start + 1]) * u.Hz
    velocity = frequency.to_value(u.km / u.s, equivalencies=u.doppler_radio(rest_frequency * u.Hz))
    values = np.where(mask, data, 0).sum(axis=0, dtype=np.float64) * abs(np.diff(velocity)[0])
    values[~mask.any(axis=0)] = np.nan
    return {
        "center": {"x": x, "y": y},
        "size": {"x": radius * 2, "y": radius * 2},
        "spectralRange": {"min": start, "max": end},
        "pixelRange": {"min": minimum, "max": maximum},
        "restFrequency": rest_frequency,
        "rows": [json_values(row) for row in values],
    }


def wide_pv_diagram(hdu):
    start, end = 73, 114
    width = 3
    lo, hi = 212, 224
    # The diagonal has a square 3-pixel aperture, with centers spaced by one pixel.
    center = (lo + hi) / 2
    length = np.hypot(hi - lo, hi - lo)
    offsets = np.arange(round((length - 1) / 2), -round((length - 1) / 2) - 1, -1)
    margin = 3
    lower, upper = lo - margin, hi + margin + 1
    cube = hdu.section[0, start:end + 1, lower:upper, lower:upper].astype(np.float64)
    y, x = np.ogrid[lower:upper, lower:upper]
    rows = []
    for offset in offsets:
        along = (x + y - 2 * center) / np.sqrt(2) - offset
        across = (y - x) / np.sqrt(2)
        aperture = (abs(along) <= width / 2) & (abs(across) <= width / 2)
        pixels = cube[:, aperture]
        finite = np.isfinite(pixels)
        counts = finite.sum(axis=1)
        averages = np.full(counts.shape, np.nan)
        np.divide(np.where(finite, pixels, 0).sum(axis=1), counts, out=averages, where=counts > 0)
        # The ICD request reverses the output axes, so channel is the fastest-varying axis.
        rows.append(json_values(averages))
    return {
        "points": [{"x": lo, "y": lo}, {"x": hi, "y": hi}],
        "width": width,
        "spectralRange": {"min": start, "max": end},
        "rows": rows,
    }


PRODUCTS = {
    "region-statistics": ("M17_SWex.fits", region_statistics),
    "saved-crop": ("M17_SWex.fits", saved_crop),
    "small-moment-map": ("HD163296_CO_2_1.fits", small_moment_map),
    "wide-pv-diagram": ("HD163296_CO_2_1.fits", wide_pv_diagram),
    "cursor-profiles": ("M17_SWex.fits", cursor_profiles),
    "moment-maps": ("HD163296_CO_2_1.fits", moment_maps),
    "pv-diagram": ("HD163296_CO_2_1.fits", pv_diagram),
}


# Preserve exact source pixels, geometry, and masks. Only calculations can vary by
# the last few digits across NumPy builds and platform math libraries.
ROUNDED_FIELDS = {
    "moment-maps": {"regionSum", "values"},
    "small-moment-map": {"rows"},
    "pv-diagram": {"rows"},
    "wide-pv-diagram": {"rows"},
    "region-statistics": {"Mean", "RMS", "Sigma", "Sum", "SumSq", "FluxDensity"},
    "saved-crop": {"frequenciesHz", "velocitiesKmS", "raDeg", "decDeg"},
}


def reference(qa_directory, product):
    filename, calculate = PRODUCTS[product]
    image = qa_directory / filename
    with image.open("rb") as source:
        checksum = hashlib.file_digest(source, "sha256").hexdigest()
    with fits.open(image) as hdus:
        data = calculate(hdus[0])
    return {"source": {"file": filename, "sha256": checksum, "hdu": 0, "stokes": 0}, **data}


def verify_saved_file(image, expected):
    """Open an actual saved FITS file and compare its pixels and WCS with the source crop."""
    with fits.open(image) as hdus:
        hdu = hdus[0]
        wcs = WCS(hdu.header, fix=False)
        assert list(hdu.shape[::-1]) == expected["shape"], "Saved FITS axis lengths differ"
        assert list(wcs.wcs.ctype) == expected["axes"], "Saved FITS axis types differ"
        assert wcs.wcs.restfrq == expected["restFrequency"], "Saved FITS rest frequency differs"

        expected_data = np.asarray(expected["planes"], dtype=np.float64).reshape(hdu.shape)
        np.testing.assert_array_equal(hdu.data, expected_data, err_msg="Saved FITS pixels or NaN mask differ")

        channels = np.arange(hdu.shape[-3])
        frequency = wcs.spectral.pixel_to_world_values(channels) * u.Hz
        velocity = frequency.to_value(u.km / u.s, equivalencies=u.doppler_radio(wcs.wcs.restfrq * u.Hz))
        np.testing.assert_allclose(frequency.value, expected["frequenciesHz"], rtol=0, atol=0.2)
        np.testing.assert_allclose(velocity, expected["velocitiesKmS"], rtol=0, atol=1e-6)
        for sample in expected["sky"]:
            ra, dec = wcs.celestial.pixel_to_world_values(sample["point"]["x"], sample["point"]["y"])
            np.testing.assert_allclose([ra, dec], [sample["raDeg"], sample["decDeg"]], rtol=0, atol=5e-8)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--check", action="store_true")
    parser.add_argument("product", choices=PRODUCTS)
    parser.add_argument("qa_directory", type=Path)
    parser.add_argument("fixture_directory", type=Path)
    parser.add_argument("--saved-file", type=Path, help="also verify an actual FITS file produced by the saved-crop test")
    args = parser.parse_args()
    if args.saved_file and (not args.check or args.product != "saved-crop"):
        parser.error("--saved-file requires --check saved-crop")
    fixture = args.fixture_directory / f"{args.product}.json"
    expected = reference(args.qa_directory, args.product)
    if args.write:
        fixture.write_text(json.dumps(expected, indent=2, allow_nan=False) + "\n", encoding="utf-8")
        return

    committed = json.loads(fixture.read_text(encoding="utf-8"))
    difference = first_difference(committed, expected, ROUNDED_FIELDS.get(args.product, ()))
    if difference:
        parser.exit(1, f"{fixture}: {difference}\n")
    if args.saved_file:
        verify_saved_file(args.saved_file, expected)


if __name__ == "__main__":
    main()
