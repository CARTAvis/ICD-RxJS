"""Generate independent NumPy and Astropy references for selected ICD image products."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from astropy import units as u
from astropy.io import fits
from astropy.wcs import WCS

from cube_histogram import bin_counts
from fixture_checks import first_difference, fixture_json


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


def median_coordinate(values, coords, step):
    """The coordinate where the running sum of |value| reaches half of the total.

    Each selected channel adds its |value| evenly from its lower edge to its upper edge, half a
    channel step either side of its coordinate, as the backend does since
    CARTAvis/carta-backend#1740. The coordinates are linear in the channel, so interpolating them
    equals converting the interpolated channel.
    """
    weights = np.abs(values.astype(np.float64))
    running = np.cumsum(weights)
    half = running[-1] / 2
    index = int(np.argmax(running >= half))
    if weights[index] == 0:
        return coords[index]
    before = running[index - 1] if index > 0 else 0.0
    return coords[index] + (-0.5 + (half - before) / weights[index]) * step


def spectrum_moments(spectrum, velocity, minimum, maximum):
    channel_width = abs(velocity[1] - velocity[0])
    mask = np.isfinite(spectrum) & (spectrum >= minimum) & (spectrum <= maximum)
    values = spectrum[mask].astype(np.float64)
    coords = velocity[mask]
    moments = [np.nan] * 13
    if values.size:
        mean = values.mean()
        weighted = np.average(coords, weights=values)
        moments[0] = mean
        moments[1] = values.sum() * channel_width
        moments[2] = weighted
        variance = np.average((coords - weighted) ** 2, weights=values)
        if np.count_nonzero(values) > 1 and variance > 0:
            moments[3] = np.sqrt(variance)
        moments[4] = np.median(values)
        moments[5] = median_coordinate(values, coords, velocity[1] - velocity[0])
        if values.size > 1:
            moments[6] = values.std(ddof=1)
        moments[7] = np.sqrt(np.mean(values ** 2))
        moments[8] = np.mean(np.abs(values - mean))
        maximum_index = values.argmax()
        minimum_index = values.argmin()
        moments[9:13] = [values[maximum_index], coords[maximum_index], values[minimum_index], coords[minimum_index]]
    return json_values(moments)


def region_sums(region):
    finite = np.isfinite(region)
    totals = np.sum(np.where(finite, region, 0), axis=(1, 2), dtype=np.float64)
    totals[~finite.any(axis=(1, 2))] = np.nan
    return json_values(totals)


def moment_maps(hdu):
    start, end = 73, 114
    center_x, center_y = 218, 218
    half_size = 100
    minimum, maximum = 0.1, 1.0
    rest_frequency = 230538000000
    channels = np.arange(start, end + 1)
    frequency = WCS(hdu.header, fix=False).spectral.pixel_to_world_values(channels) * u.Hz
    velocity = frequency.to_value(u.km / u.s, equivalencies=u.doppler_radio(rest_frequency * u.Hz))
    grid_x = range(center_x - half_size, center_x + half_size + 1, 10)
    grid_y = range(center_y - half_size, center_y + half_size + 1, 10)
    sample_points = sorted(
        {(x, y) for y in grid_y for x in grid_x}
        | {(210, 218), (218, 218), (224, 210), (232, 228), (238, 220), (118, 118), (195, 126)},
        key=lambda point: (point[1], point[0]),
    )
    samples = []
    for x, y in sample_points:
        spectrum = hdu.section[0, start:end + 1, y, x]
        samples.append({
            "x": x - (center_x - half_size),
            "y": y - (center_y - half_size),
            "values": spectrum_moments(spectrum, velocity, minimum, maximum),
        })

    region = hdu.section[
        0, :, center_y - half_size:center_y + half_size + 1, center_x - half_size:center_x + half_size + 1
    ]
    return {
        "regionSum": region_sums(region),
        "center": {"x": center_x, "y": center_y},
        "size": {"x": half_size * 2, "y": half_size * 2},
        "spectralRange": {"min": start, "max": end},
        "pixelRange": {"min": minimum, "max": maximum},
        "restFrequency": rest_frequency,
        "samples": samples,
    }


def spectral_coordinates(wcs, channels):
    frequency = wcs.spectral.pixel_to_world_values(channels) * u.Hz
    rest = wcs.wcs.restfrq * u.Hz
    velocity = frequency.to_value(u.km / u.s, equivalencies=u.doppler_radio(rest))
    return {
        "spectralFrame": wcs.wcs.specsys,
        "restFrequency": float(rest.value),
        "frequenciesHz": frequency.value.tolist(),
        "velocitiesKmS": velocity.tolist(),
    }


def pv_coordinates(hdu, start, end, points, positions):
    wcs = WCS(hdu.header, fix=False)
    # Off-axis cuts can have a different angular scale from the projection plane.
    x, y = np.array([(point["x"], point["y"]) for point in points]).T
    first, last = wcs.celestial.pixel_to_world(x, y)
    scale = first.separation(last).arcsec / np.hypot(x[1] - x[0], y[1] - y[0])
    offsets = (np.arange(positions) - (positions - 1) / 2) * scale
    return {
        **spectral_coordinates(wcs, np.arange(start, end + 1)),
        "offsetsArcsec": offsets.tolist(),
        "brightnessUnit": hdu.header["BUNIT"],
    }


def finite_mean(pixels):
    finite = np.isfinite(pixels)
    counts = finite.sum(axis=-1)
    averages = np.full(counts.shape, np.nan)
    totals = np.where(finite, pixels, 0).sum(axis=-1, dtype=np.float64)
    np.divide(totals, counts, out=averages, where=counts > 0)
    return averages


def vertical_rows(cut):
    # Average across x, then follow the offset axis from top to bottom.
    return [json_values(row[::-1]) for row in finite_mean(cut)]


def line_offset_count(length):
    """Match LineBoxRegions.cc: 2 * lround((length - 1) / 2) + 1."""
    if length < 1:
        raise ValueError("Line length must be at least 1")
    half = int(np.floor((length - 1) / 2 + 0.5))
    return 2 * half + 1


def vertical_pv(hdu):
    # The M17 mask boundary cuts through y=145 and varies between channels.
    x, bottom, top = 210, 135, 155
    cut = hdu.section[0, :, bottom:top + 1, x - 1:x + 2]
    points = [{"x": x, "y": bottom}, {"x": x, "y": top}]
    return {
        "coordinates": pv_coordinates(hdu, 0, len(cut) - 1, points, line_offset_count(top - bottom)),
        "points": points,
        "rows": vertical_rows(cut[:, :, 1:2]),
        "wideRows": vertical_rows(cut),
    }


def pv_diagram(hdu):
    start, end = 73, 114
    left, right, y = 206, 230, 218
    width = 1
    cut = hdu.section[0, start:end + 1, y, left:right + 1]
    # The offset axis increases toward the first control point.
    points = [{"x": left, "y": y}, {"x": right, "y": y}]
    return {
        "points": points,
        "width": width,
        "coordinates": pv_coordinates(hdu, start, end, points, line_offset_count(right - left)),
        "spectralRange": {"min": start, "max": end},
        "rows": [json_values(row[::-1]) for row in cut],
    }


def region_mask(shape, kind, points, rotation=0):
    """Select pixel centers, including the edges of convex polygons in either winding order.

    Only convex polygons are supported, and casacore's LCPolygon::fillMask includes an extra
    column or row when a polygon crosses x < 0 or y < 0 (truncated toward zero), which is not
    modeled here.
    """
    y, x = np.ogrid[:shape[0], :shape[1]]
    if kind == "POLYGON":
        edges = list(zip(points, points[1:] + points[:1], strict=True))
        # A clockwise polygon has negative area. Flip its half-plane tests.
        area2 = sum(ax * by - bx * ay for (ax, ay), (bx, by) in edges)
        if area2 == 0:
            raise ValueError("Polygon must have non-zero area")
        winding = np.sign(area2)
        for ((ax, ay), (bx, by)), ((_, _), (cx, cy)) in zip(edges, edges[1:] + edges[:1], strict=True):
            if winding * ((bx - ax) * (cy - by) - (by - ay) * (cx - bx)) < 0:
                raise ValueError("region_mask only supports convex polygons")
        mask = np.ones(shape, dtype=bool)
        for (ax, ay), (bx, by) in edges:
            mask &= winding * ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) >= 0
        return mask

    (cx, cy), (width, height) = points
    angle = np.deg2rad(rotation)
    dx = (x - cx) * np.cos(angle) + (y - cy) * np.sin(angle)
    dy = (y - cy) * np.cos(angle) - (x - cx) * np.sin(angle)
    if kind == "RECTANGLE":
        return (abs(dx) <= width / 2) & (abs(dy) <= height / 2)
    if kind == "ELLIPSE":
        # CARTA measures the first radius from +y.
        return (dy / width) ** 2 + (dx / height) ** 2 <= 1
    raise ValueError(f"Unsupported region type {kind}")


def masked_statistics(plane, mask, pixel_area, beam_area, include_float64=False):
    pixels = plane[mask & np.isfinite(plane)].astype(np.float64)
    if not pixels.size:
        empty = {"NumPixels": 0, **dict.fromkeys(
            ("Sum", "Mean", "RMS", "Sigma", "SumSq", "Min", "Max", "Extrema", "FluxDensity")
        )}
        if include_float64:
            empty.update(SumSqFloat64=None, RMSFloat64=None)
        return empty
    total = pixels.sum()
    # casacore squares float32 pixels before accumulating in double precision.
    sum_sq = np.sum(np.square(pixels, dtype=np.float32), dtype=np.float64)
    result = {
        "NumPixels": pixels.size,
        "Sum": total,
        "Mean": pixels.mean(),
        "RMS": np.sqrt(sum_sq / pixels.size),
        "Sigma": np.std(pixels, ddof=1) if pixels.size > 1 else 0.0,
        "SumSq": sum_sq,
        "Min": pixels.min(),
        "Max": pixels.max(),
        "Extrema": pixels[np.argmax(abs(pixels))],
        "FluxDensity": total * pixel_area / beam_area,
    }
    if include_float64:
        sum_sq64 = np.sum(np.square(pixels, dtype=np.float64), dtype=np.float64)
        result.update(SumSqFloat64=sum_sq64, RMSFloat64=np.sqrt(sum_sq64 / pixels.size))
    return result


def region_areas(header):
    pixel_area = abs(np.linalg.det(WCS(header, fix=False).celestial.pixel_scale_matrix))
    beam_area = np.pi * header["BMAJ"] * header["BMIN"] / (4 * np.log(2))
    return pixel_area, beam_area


def region_statistics(hdu):
    areas = region_areas(hdu.header)
    plane = hdu.section[0, 0, :, :]
    cases = []
    for kind, points in (
        # This box crosses the NaN boundary and its largest absolute value is negative.
        ("RECTANGLE", [(210, 145), (10, 10)]),
        ("ELLIPSE", [(212, 464), (4.3, 2.7)]),
        ("POLYGON", [(207, 460), (219, 461), (213, 471)]),
    ):
        mask = region_mask(plane.shape, kind, points)
        stats = masked_statistics(plane, mask, *areas)
        cases.append({"kind": kind, "points": [{"x": x, "y": y} for x, y in points],
                      "stats": {key: float(value) for key, value in stats.items()}})
    return {"cases": cases}


def region_spectra(cube, mask, pixel_area, beam_area):
    channels = [masked_statistics(plane, mask, pixel_area, beam_area, include_float64=True) for plane in cube]
    profiles = {name: [] for name in channels[0]}
    for channel in channels:
        for name, value in channel.items():
            profiles[name].append(value.item() if isinstance(value, np.generic) else value)
    return profiles


def region_box_shape(shape, kind, points, rotation, mask):
    """Match casacore's LCRegion bounding-box shape for automatic histogram bin counts."""
    if kind == "ELLIPSE" and rotation % 90 != 0:
        # LCEllipsoid uses a square +/-max(radius) box via makeBox whenever theta != 0, pi/2.
        (cx, cy), (width, height) = points
        r_max = float(np.float32(max(width, height)))
        eps = float(np.float32(10.0 ** (int(np.log10(2 * r_max)) - 5)))
        heights, widths = shape
        y0 = max(int(np.float32(cy) - r_max + 1 - eps), 0)
        y1 = min(int(np.float32(cy) + r_max + eps), heights - 1)
        x0 = max(int(np.float32(cx) - r_max + 1 - eps), 0)
        x1 = min(int(np.float32(cx) + r_max + eps), widths - 1)
        return y1 - y0 + 1, x1 - x0 + 1
    return tuple(int(np.ptp(axis) + 1) if axis.size else 0 for axis in np.nonzero(mask))


def region_histogram(plane, mask, num_bins=None, bounds=None, box_shape=None):
    pixels = np.asarray(plane[mask & np.isfinite(plane)], dtype=np.float32)
    mean = float(pixels.mean(dtype=np.float64)) if pixels.size else None
    std_dev = float(pixels.std(dtype=np.float64, ddof=1)) if pixels.size > 1 else None
    if bounds is not None:
        # Histogram.cc:19-22 keeps fixed bounds in double before casting bin width and center.
        low, high = float(bounds[0]), float(bounds[1])
        if low >= high:
            return {"bins": [0], "binWidth": 0.0, "firstBinCenter": 0.0, "mean": mean, "stdDev": std_dev}
    else:
        if not pixels.size:
            return {"bins": [0], "binWidth": 0.0, "firstBinCenter": 0.0, "mean": None, "stdDev": None}
        low, high = float(pixels.min()), float(pixels.max())
        if low >= high:
            return {"bins": [0], "binWidth": 0.0, "firstBinCenter": 0.0, "mean": mean, "stdDev": std_dev}
    if num_bins is None:
        height, width = box_shape if box_shape is not None else (
            int(np.ptp(axis) + 1) if axis.size else 0 for axis in np.nonzero(mask)
        )
        num_bins = max(2, int(np.sqrt(height * width)))
    width = np.float32((high - low) / num_bins)
    selected = pixels[(pixels >= low) & (pixels <= high)] if pixels.size else pixels
    counts = bin_counts(selected, low, width, num_bins) if pixels.size else np.zeros(num_bins, dtype=np.intp)
    # Fixed bounds restrict the bins. Statistics still describe all finite region pixels.
    return {
        "bins": counts.tolist(),
        "binWidth": float(width),
        "firstBinCenter": float(np.float32(low + float(width) / 2)),
        "mean": mean,
        "stdDev": std_dev,
    }


def region_profiles(hdu):
    cube = hdu.data[0]
    areas = region_areas(hdu.header)
    profiles = {"RECTANGLE": [], "ELLIPSE": [], "POLYGON": []}
    for kind, points, rotation in (
        ("RECTANGLE", [(83, 489), (4, 6)], 0),
        ("RECTANGLE", [(92, 522), (4, 6)], 50),
        ("RECTANGLE", [(360, 490), (0.5, 0.5)], 0),
        ("RECTANGLE", [(280, 137), (2, 2)], 0),
        ("RECTANGLE", [(0, 522), (4, 6)], 50),
        ("ELLIPSE", [(89, 516), (5, 3)], 30),
        ("ELLIPSE", [(0, 516), (5, 3)], 30),
        ("POLYGON", [(547, 284), (543, 279), (551, 275)], 0),
        ("POLYGON", [(647, 272), (630, 262), (648, 253)], 0),
    ):
        mask = region_mask(cube.shape[1:], kind, points, rotation)
        profiles[kind].append({
            "controlPoints": [{"x": x, "y": y} for x, y in points],
            "rotation": rotation,
            "stats": region_spectra(cube, mask, *areas),
        })

    histograms = []
    for kind, points, rotation, num_bins, bounds in (
        ("RECTANGLE", [(98, 541), (7, 7)], 0, None, None),
        ("RECTANGLE", [(98, 541), (7, 7)], 90, None, None),
        ("RECTANGLE", [(0, 524), (7, 7)], 45, None, None),
        ("ELLIPSE", [(89, 516), (5, 3)], 30, 8, (-0.0078125, 0.0078125)),
        ("POLYGON", [(547, 284), (543, 279), (551, 275)], 0, 6, (-0.015625, 0.03125)),
    ):
        mask = region_mask(cube.shape[1:], kind, points, rotation)
        box_shape = region_box_shape(cube.shape[1:], kind, points, rotation, mask)
        config = {"channel": -1, "numBins": num_bins or -1}
        if bounds:
            config.update(fixedBounds=True, fixedNumBins=True, bounds={"min": bounds[0], "max": bounds[1]})
        histograms.append({
            "kind": kind, "controlPoints": [{"x": x, "y": y} for x, y in points], "rotation": rotation,
            "config": config, "expected": region_histogram(cube[0], mask, num_bins, bounds, box_shape),
        })
    return {"profiles": profiles, "histograms": histograms}


def sky_samples(wcs, x, y, radius):
    edge = 2 * radius
    sky = []
    for px, py in [(0, 0), (radius, radius), (edge, edge), (0, edge), (edge, 0)]:
        ra, dec = wcs.celestial.pixel_to_world_values(x - radius + px, y - radius + py)
        sky.append({"point": {"x": px, "y": py}, "raDeg": float(ra), "decDeg": float(dec)})
    return sky


def saved_crop(hdu):
    x, y, radius = 210, 145, 5
    channels = [2, 6, 1]
    first, last, stride = channels
    rest_frequency = 86_000_000_000
    data = hdu.section[0, first:last + 1:stride, y - radius:y + radius + 1, x - radius:x + radius + 1]
    wcs = WCS(hdu.header, fix=False)
    frequency = wcs.spectral.pixel_to_world_values(np.arange(first, last + 1, stride)) * u.Hz
    velocity = frequency.to_value(u.km / u.s, equivalencies=u.doppler_radio(rest_frequency * u.Hz))
    return {
        "center": {"x": x, "y": y},
        "size": {"x": radius * 2, "y": radius * 2},
        "channels": channels,
        "restFrequency": rest_frequency,
        "axes": list(wcs.wcs.ctype),
        "shape": list(reversed((1, *data.shape))),
        "frequenciesHz": frequency.value.tolist(),
        "velocitiesKmS": velocity.tolist(),
        "sky": sky_samples(wcs, x, y, radius),
        "planes": [
            [float(pixel) if np.isfinite(pixel) else None for pixel in plane.flat] for plane in data
        ],
    }


def small_moment_map(hdu):
    x, y, radius = 190, 280, 6
    start, end = 73, 114
    rest_frequency = 230_538_000_000
    minimum, maximum = 0.1, 0.13
    data = hdu.section[0, start:end + 1, y - radius:y + radius + 1, x - radius:x + radius + 1]
    mask = np.isfinite(data) & (data >= minimum) & (data <= maximum)
    wcs = WCS(hdu.header, fix=False)
    frequency = wcs.spectral.pixel_to_world_values([start, start + 1]) * u.Hz
    velocity = frequency.to_value(u.km / u.s, equivalencies=u.doppler_radio(rest_frequency * u.Hz))
    channel_width = abs(np.diff(velocity)[0])

    def integrated_map(selected):
        values = np.where(selected, data, 0).sum(axis=0, dtype=np.float64) * channel_width
        values[~selected.any(axis=0)] = np.nan
        return [json_values(row) for row in values]

    finite = np.isfinite(data)
    spatial = wcs.celestial.wcs
    return {
        "coordinates": {
            # CARTA retains a singleton frequency axis at the first selected channel.
            **spectral_coordinates(wcs, [start]),
            "frame": spatial.radesys,
            "equinox": spatial.equinox,
            "axes": list(spatial.ctype),
            "referencePixel": (spatial.crpix - [x - radius, y - radius]).tolist(),
            "referenceDeg": spatial.crval.tolist(),
            "stepDeg": spatial.cdelt.tolist(),
            "brightnessUnit": hdu.header["BUNIT"] + ".km/s",
            "sky": sky_samples(wcs, x, y, radius),
        },
        "center": {"x": x, "y": y},
        "size": {"x": radius * 2, "y": radius * 2},
        "spectralRange": {"min": start, "max": end},
        "pixelRange": {"min": minimum, "max": maximum},
        "restFrequency": rest_frequency,
        "rows": integrated_map(mask),
        "excludedRows": integrated_map(finite & ~mask),
        "unmaskedRows": integrated_map(finite),
    }


def diagonal_pv_rows(cube, lower, center, offsets, width, overlap=3):
    """Average finite pixels across the cut (width) and along the diagonal (overlap)."""
    y, x = np.ogrid[lower:lower + cube.shape[1], lower:lower + cube.shape[2]]
    rows = []
    for offset in offsets:
        along = (x + y - 2 * center) / np.sqrt(2) - offset
        across = (y - x) / np.sqrt(2)
        aperture = (abs(along) <= overlap / 2) & (abs(across) <= width / 2)
        averages = finite_mean(cube[:, aperture])
        # The ICD request reverses the output axes, so channel is the fastest-varying axis.
        rows.append(json_values(averages))
    return rows


def wide_pv_diagram(hdu):
    start, end = 73, 114
    width = 3
    lo, hi = 212, 224
    # Offsets are spaced by one pixel; diagonal cuts keep a 3-pixel along-cut overlap.
    center = (lo + hi) / 2
    length = np.hypot(hi - lo, hi - lo)
    count = line_offset_count(length)
    half = (count - 1) // 2
    offsets = np.arange(half, -half - 1, -1)
    margin = 5
    lower, upper = lo - margin, hi + margin + 1
    cube = hdu.section[0, start:end + 1, lower:upper, lower:upper].astype(np.float64)
    points = [{"x": lo, "y": lo}, {"x": hi, "y": hi}]
    return {
        "points": points,
        "width": width,
        "coordinates": pv_coordinates(hdu, start, end, points, count),
        "spectralRange": {"min": start, "max": end},
        "rows": diagonal_pv_rows(cube, lower, center, offsets, width, overlap=3),
        "width5": {"width": 5, "rows": diagonal_pv_rows(cube, lower, center, offsets, 5, overlap=3)},
    }


PRODUCTS = {
    "region-profiles": ("M17_SWex.fits", region_profiles),
    "vertical-pv": ("M17_SWex.fits", vertical_pv),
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
PV_ROUNDING = {"frequenciesHz", "velocitiesKmS", "offsetsArcsec"}
ROUNDED_FIELDS = {
    "region-profiles": {"Mean", "RMS", "Sigma", "Sum", "SumSq", "RMSFloat64", "SumSqFloat64", "FluxDensity", "mean", "stdDev"},
    "vertical-pv": PV_ROUNDING | {"wideRows"},
    "moment-maps": {"regionSum", "values"},
    "small-moment-map": {"rows", "excludedRows", "unmaskedRows", "raDeg", "decDeg", "frequenciesHz", "velocitiesKmS"},
    "pv-diagram": {"rows"} | PV_ROUNDING,
    "wide-pv-diagram": {"rows"} | PV_ROUNDING,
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


def verify_saved_file(image, product, expected):
    """Compare the WCS in a CARTA export with coordinates derived from the input FITS."""
    coordinates = expected.get("coordinates", expected)
    with fits.open(image) as hdus:
        hdu = hdus[0]
        wcs = WCS(hdu.header, fix=False)
        if product == "saved-crop":
            shape = expected["shape"]
            axes = expected["axes"]
            pixels = np.asarray(expected["planes"], dtype=np.float64).reshape(hdu.shape)
            np.testing.assert_array_equal(hdu.data, pixels, err_msg="Saved FITS pixels or NaN mask differ")
        else:
            shape = [len(expected["rows"][0]), len(expected["rows"]), 1]
            if product == "small-moment-map":
                shape.append(1)
                axes = [*coordinates["axes"], "FREQ", "STOKES"]
                np.testing.assert_equal(wcs.wcs.radesys, coordinates["frame"])
                np.testing.assert_equal(wcs.wcs.equinox, coordinates["equinox"])
            else:
                axes = ["FREQ", "OFFSET"] if product == "wide-pv-diagram" else ["OFFSET", "FREQ"]
                axes.append("STOKES")
            np.testing.assert_equal(hdu.header["BUNIT"], coordinates["brightnessUnit"])
            np.testing.assert_equal(wcs.wcs.specsys, coordinates["spectralFrame"])

        np.testing.assert_equal(list(hdu.shape[::-1]), shape)
        np.testing.assert_equal(list(wcs.wcs.ctype), axes)
        np.testing.assert_equal(wcs.wcs.restfrq, coordinates["restFrequency"])
        channels = np.arange(shape[axes.index("FREQ")])
        spectrum = spectral_coordinates(wcs, channels)
        np.testing.assert_allclose(spectrum["frequenciesHz"], coordinates["frequenciesHz"], rtol=0, atol=0.2)
        np.testing.assert_allclose(spectrum["velocitiesKmS"], coordinates["velocitiesKmS"], rtol=0, atol=1e-6)

        if "OFFSET" in axes:
            axis = axes.index("OFFSET")
            offset = wcs.sub([axis + 1])
            np.testing.assert_equal(str(offset.wcs.cunit[0]), "arcsec")
            actual = offset.pixel_to_world_values(np.arange(shape[axis]))
            np.testing.assert_allclose(actual, coordinates["offsetsArcsec"], rtol=0, atol=5e-8)
        else:
            for sample in coordinates["sky"]:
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
    if args.saved_file and (not args.check or args.product not in {
        "saved-crop", "small-moment-map", "pv-diagram", "wide-pv-diagram", "vertical-pv"
    }):
        parser.error("--saved-file requires --check with a saved crop, small moment map or PV diagram")
    fixture = args.fixture_directory / f"{args.product}.json"
    expected = reference(args.qa_directory, args.product)
    if args.write:
        fixture.write_text(fixture_json(expected), encoding="utf-8")
        return

    committed = json.loads(fixture.read_text(encoding="utf-8"))
    difference = first_difference(committed, expected, ROUNDED_FIELDS.get(args.product, ()))
    if difference:
        parser.exit(1, f"{fixture}: {difference}\n")
    if args.saved_file:
        verify_saved_file(args.saved_file, args.product, expected)


if __name__ == "__main__":
    main()
