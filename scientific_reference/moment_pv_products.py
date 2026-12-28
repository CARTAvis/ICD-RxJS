"""Generate full-pixel NumPy and Astropy references for moment maps, PV cuts and PV previews."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from astropy import units as u
from astropy.io import fits
from astropy.wcs import WCS

from fixture_checks import first_difference, fixture_json
from image_products import json_values, spectral_coordinates

CO_CUBE = "HD163296_CO_2_1.fits"
MATCHED_CUBE = "HD163296_13CO_2-1.fits"
REST_FREQUENCY = 230_538_000_000
CHANNELS = (73, 114)
# A cut at 52.85 degrees through the disk. For widths 1 to 4, and in the rebinned preview
# grids, no pixel center lies near a box edge and casacore selects no pixel outside a box.
ANGLED_CUT = [{"x": 203, "y": 202}, {"x": 228, "y": 235}]
# A pixel center on the edge of an axis-aligned box is inside it. The corners of a rotated box
# are rounded to float32, so the generator refuses a center within ROTATED_EDGE of its edges.
ON_EDGE = 1e-6
ROTATED_EDGE = 1e-3


def velocities(wcs, channels, rest_frequency):
    frequency = wcs.spectral.pixel_to_world_values(channels) * u.Hz
    return frequency.to_value(u.km / u.s, equivalencies=u.doppler_radio(rest_frequency * u.Hz))


def median_coordinate(values, coords):
    """casacore's median coordinate (see CARTAvis/carta-backend#1740): first channel whose
    running sum reaches half its maximum.

    casacore adds each value to the absolute running sum before it in single precision (so negative
    values make the sum non-monotonic) and uses S[iVal] instead of halfMax when interpolating,
    yielding a whole channel index.
    """
    running = np.empty(values.size, dtype=np.float32)
    running[0] = abs(values[0])
    for index in range(1, values.size):
        running[index] = values[index] + abs(running[index - 1])
    return coords[np.argmax(running >= running.max() / 2.0)]


def spectrum_moments(spectrum, selected, coords, channel_width):
    """All 13 moments of the selected channels, with NaN where CARTA masks a moment."""
    moments = [np.nan] * 13
    values = spectrum[selected].astype(np.float64)
    coord = coords[selected]
    if not values.size:
        return moments
    total = values.sum()
    count = values.size
    moments[0] = total / count
    moments[1] = total * channel_width
    if total != 0:
        weighted = np.sum(values * coord) / total
        moments[2] = weighted
        # casacore takes the absolute weighted variance and masks only a zero variance.
        variance = abs(np.sum(values * (coord - weighted) ** 2) / total)
        if variance > 0 and count > 1:
            moments[3] = np.sqrt(variance)
    moments[4] = np.median(values)
    moments[5] = median_coordinate(spectrum[selected], coord)
    if count > 1 and np.var(values) > 0:
        moments[6] = values.std(ddof=1)
    moments[7] = np.sqrt(np.mean(values**2))
    moments[8] = np.mean(np.abs(values - moments[0]))
    moments[9:13] = [values.max(), coord[values.argmax()], values.min(), coord[values.argmin()]]
    return moments


def moment_products(hdu):
    center, half = {"x": 218, "y": 218}, {"x": 8, "y": 6}
    start, end = CHANNELS
    minimum, maximum = 0.1, 0.15
    data = hdu.section[
        0, start : end + 1, center["y"] - half["y"] : center["y"] + half["y"] + 1, center["x"] - half["x"] : center["x"] + half["x"] + 1
    ]
    wcs = WCS(hdu.header, fix=False)
    coords = velocities(wcs, np.arange(start, end + 1), REST_FREQUENCY)
    channel_width = abs(coords[1] - coords[0])
    finite = np.isfinite(data)
    # casacore compares float32 pixels with float32 bounds. Both bounds are inclusive in
    # both masks, so a pixel equal to a bound would be in both.
    low, high = np.float32(minimum), np.float32(maximum)
    masks = {
        "include": finite & (data >= low) & (data <= high),
        "exclude": finite & ((data <= low) | (data >= high)),
    }
    maps = {}
    for name, mask in masks.items():
        planes = np.full((13, *data.shape[1:]), np.nan)
        for y in range(data.shape[1]):
            for x in range(data.shape[2]):
                planes[:, y, x] = spectrum_moments(data[:, y, x], mask[:, y, x], coords, channel_width)
        maps[name] = [[json_values(row) for row in plane] for plane in planes]
    shifted_rest = REST_FREQUENCY + 1_000_000
    shifted_coords = velocities(wcs, np.arange(start, end + 1), shifted_rest)
    shifted_width = abs(shifted_coords[1] - shifted_coords[0])
    shifted_planes = np.full((3, *data.shape[1:]), np.nan)
    inc = masks["include"]
    for y in range(data.shape[1]):
        for x in range(data.shape[2]):
            shifted_planes[:, y, x] = spectrum_moments(data[:, y, x], inc[:, y, x], shifted_coords, shifted_width)[:3]
    shifted_maps = [[json_values(row) for row in plane] for plane in shifted_planes]
    counts = masks["include"].sum(axis=0)
    return {
        "center": center,
        "size": {"x": half["x"] * 2, "y": half["y"] * 2},
        "spectralRange": {"min": start, "max": end},
        "pixelRange": {"min": minimum, "max": maximum},
        "restFrequency": REST_FREQUENCY,
        "shiftedRestFrequency": shifted_rest,
        # Spectra with zero, one and two included channels, and pixels clipped by each bound.
        "coverage": {
            "empty": int((counts == 0).sum()),
            "singleChannel": int((counts == 1).sum()),
            "twoChannels": int((counts == 2).sum()),
            "belowMinimum": int((finite & (data < low)).any(axis=0).sum()),
            "aboveMaximum": int((finite & (data > high)).any(axis=0).sum()),
        },
        "singleChannelMask": (counts == 1).tolist(),
        "maps": maps,
        "shiftedMaps": {"average": shifted_maps[0], "integrated": shifted_maps[1], "weightedCoord": shifted_maps[2]},
    }


def box_corners(center, angle, along, across):
    direction = np.radians(angle)
    unit = np.array([np.cos(direction), np.sin(direction)])
    normal = np.array([-unit[1], unit[0]])
    return [center + (i * along * unit + j * across * normal) / 2 for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]


def left_of_box_rows(corners):
    """Rows where casacore's polygon fill would add the first column of the box.

    casacore truncates crossings toward zero relative to the box's first column, so a row whose
    crossings both lie less than one pixel left of that column selects that column.
    """
    x, y = np.array(corners).T
    first_column = np.ceil(x.min())
    rows = []
    for row in range(int(np.ceil(y.min())), int(np.floor(y.max())) + 1):
        crossings = [
            x[i] + (row - y[i]) * (x[i - 1] - x[i]) / (y[i - 1] - y[i])
            for i in range(4)
            if y[i] != y[i - 1] and min(y[i], y[i - 1]) <= row <= max(y[i], y[i - 1])
        ]
        if crossings and first_column - 1 < min(crossings) and max(crossings) < first_column:
            rows.append(row)
    return rows


def box_mask(shape, center, angle, along, across):
    """Select the pixel centers inside a box, and on its edges when it is axis-aligned."""
    y, x = np.indices(shape, dtype=np.float64)
    direction = np.radians(angle)
    dx, dy = x - center[0], y - center[1]
    distances = (
        abs(dx * np.cos(direction) + dy * np.sin(direction)) - along / 2,
        abs(-dx * np.sin(direction) + dy * np.cos(direction)) - across / 2,
    )
    if np.fmod(angle, 90.0) != 0:
        near_edge = (abs(distances[0]) < ROTATED_EDGE) & (distances[1] < ROTATED_EDGE)
        near_edge |= (abs(distances[1]) < ROTATED_EDGE) & (distances[0] < ROTATED_EDGE)
        if near_edge.any():
            raise ValueError(f"A pixel center lies within {ROTATED_EDGE} of the edge of the box at {center}")
        if left_of_box_rows(box_corners(center, angle, along, across)):
            raise ValueError(f"casacore would select a pixel outside the box at {center}")
    return (distances[0] <= ON_EDGE) & (distances[1] <= ON_EDGE)


def cut_angle(start, end):
    # The backend keeps the line angle in float32.
    return float(np.float32(np.degrees(np.arctan2(start["y"] - end["y"], start["x"] - end["x"]))))


def box_height(angle):
    """One pixel along an axis-aligned cut, three otherwise, so diagonal boxes overlap."""
    return 1.0 if np.fmod(angle, 90.0) == 0 else 3.0


def line_centers(points):
    """Box centers of a line cut, from the second control point to the first."""
    start, end = points
    angle = cut_angle(start, end)
    step = np.array([np.cos(np.radians(angle)), np.sin(np.radians(angle))], dtype=np.float32)
    center = np.array([(start["x"] + end["x"]) / 2, (start["y"] + end["y"]) / 2])
    length = np.hypot(end["x"] - start["x"], end["y"] - start["y"])
    half = max(int(np.floor((length - 1) / 2 + 0.5)), 0)
    return [(center + offset * step.astype(np.float64), angle) for offset in range(-half, half + 1)]


def polyline_segments(points):
    """Box centers per polyline segment, skipping a repeated vertex."""
    segments = []
    trim = False
    for start, end in zip(points, points[1:]):
        angle = cut_angle(start, end)
        step = np.array([np.cos(np.radians(angle)), np.sin(np.radians(angle))], dtype=np.float32).astype(np.float64)
        origin = np.array([start["x"], start["y"]], dtype=np.float64)
        length = np.hypot(end["x"] - start["x"], end["y"] - start["y"])
        segment = [origin - index * step for index in range(1 if trim else 0, int(np.floor(length + 0.5)) + 1)]
        segments.append([(point, angle) for point in segment])
        trim = np.hypot(*(segment[-1] - [end["x"], end["y"]])) < 0.5
    return segments


def polyline_centers(points):
    """Box centers spaced by one pixel from the first point, skipping a repeated vertex."""
    return [center for segment in polyline_segments(points) for center in segment]


def cut_rows(cube, centers, width, origin=(0, 0)):
    """Average the finite pixels of each box: one row of channel values per offset."""
    rows = []
    for center, angle in centers:
        mask = box_mask(cube.shape[1:], center - origin, angle, box_height(angle), width)
        pixels = cube[:, mask].astype(np.float64)
        finite = np.isfinite(pixels)
        counts = finite.sum(axis=1)
        totals = np.where(finite, pixels, 0).sum(axis=1)
        averages = np.full(len(cube), np.nan)
        np.divide(totals, counts, out=averages, where=counts > 0)
        rows.append(averages)
    # PV images have offsets along x and channels along y.
    return [json_values(row) for row in np.array(rows).T]


def offset_scale(wcs, centers):
    """Mean sky separation between adjacent box centers, in arcsec."""
    x, y = np.array([center for center, _ in centers]).T
    sky = wcs.celestial.pixel_to_world(x, y)
    return float(np.mean(sky[:-1].separation(sky[1:]).arcsec))


def pv_case(hdu, name, points, width, channels=None, polyline=False):
    wcs = WCS(hdu.header, fix=False)
    start, end = channels if channels else (0, hdu.shape[1] - 1)
    segments = polyline_segments(points) if polyline else [line_centers(points)]
    centers = [center for segment in segments for center in segment]
    margin = width + 4
    x, y = np.array([center for center, _ in centers]).T
    lower = (int(np.floor(x.min())) - margin, int(np.floor(y.min())) - margin)
    upper = (int(np.ceil(x.max())) + margin + 1, int(np.ceil(y.max())) + margin + 1)
    cube = hdu.section[0, start : end + 1, lower[1] : upper[1], lower[0] : upper[0]]
    # LineBoxRegions::CheckLinearOffsets overwrites increment per segment, leaving the last segment's value.
    increment = offset_scale(wcs, segments[-1])
    positions = np.arange(len(centers))
    offsets = positions * increment if polyline else (positions - (len(centers) - 1) / 2) * increment
    return {
        "name": name,
        "points": points,
        "polyline": polyline,
        "width": width,
        "spectralRange": {"min": start, "max": end},
        "coordinates": {
            **spectral_coordinates(wcs, np.arange(start, end + 1)),
            "offsetsArcsec": offsets.tolist(),
            "brightnessUnit": hdu.header["BUNIT"],
        },
        "rows": cut_rows(cube, centers, width, np.array(lower)),
    }


def pv_cuts(hdus):
    co, matched = hdus
    horizontal = [{"x": 206, "y": 218}, {"x": 230, "y": 218}]
    polyline = [{"x": 204, "y": 212}, {"x": 220, "y": 212}, {"x": 220, "y": 228}, {"x": 232, "y": 228}]
    return {
        "cases": [
            pv_case(co, "angled, width 1", ANGLED_CUT, 1, CHANNELS),
            pv_case(co, "angled, width 2", ANGLED_CUT, 2, CHANNELS),
            pv_case(co, "angled, width 3", ANGLED_CUT, 3, CHANNELS),
            pv_case(co, "angled, width 4", ANGLED_CUT, 4, CHANNELS),
            pv_case(co, "horizontal, width 2", horizontal, 2, CHANNELS),
            pv_case(co, "polyline, width 1", polyline, 1, CHANNELS, polyline=True),
            {**pv_case(matched, "same-grid 13CO cube through CO region, width 3", ANGLED_CUT, 3), "matched": True},
        ]
    }


def block_mean(plane, factor):
    """Average the finite pixels of each factor x factor block, keeping partial edge blocks."""
    height, width = plane.shape
    padded = np.full((-(-height // factor) * factor, -(-width // factor) * factor), np.nan, dtype=np.float32)
    padded[:height, :width] = plane
    blocks = padded.reshape(padded.shape[0] // factor, factor, padded.shape[1] // factor, factor)
    finite = np.isfinite(blocks)
    totals = np.where(finite, blocks, 0).sum(axis=(1, 3), dtype=np.float64)
    counts = finite.sum(axis=(1, 3))
    averages = np.full(totals.shape, np.nan, dtype=np.float32)
    np.divide(totals, counts, out=averages, where=counts > 0, casting="unsafe")
    return averages


def rebin_cube(cube, factor_xy, factor_z):
    """Average blocks spatially, then complete channel groups, without blanks; a trailing partial group stays NaN."""
    planes = np.array([block_mean(plane, factor_xy) if factor_xy > 1 else plane for plane in cube], dtype=np.float32)
    full_groups = len(planes) // factor_z
    total_groups = -(-len(planes) // factor_z)
    out = np.full((total_groups, *planes.shape[1:]), np.nan, dtype=np.float64)
    for group in range(full_groups):
        out[group] = finite_mean(planes[group * factor_z : (group + 1) * factor_z])
    return out


def finite_mean(planes):
    finite = np.isfinite(planes)
    count = finite.sum(axis=0)
    total = np.where(finite, planes, 0).sum(axis=0, dtype=np.float64)
    return np.divide(total, count, out=np.full(count.shape, np.nan), where=count > 0)


def pv_previews(hdu):
    wcs = WCS(hdu.header, fix=False)
    start, end = CHANNELS
    center, half = {"x": 216, "y": 216}, 20
    blc = np.array([center["x"] - half, center["y"] - half])
    cube = hdu.section[0, start : end + 1, blc[1] : blc[1] + 2 * half + 1, blc[0] : blc[0] + 2 * half + 1]
    width = 3
    cases = []
    for factor_xy, factor_z in [(1, 1), (2, 3), (3, 2), (2, 4)]:
        rebinned = rebin_cube(cube, factor_xy, factor_z)
        # CARTAvis/carta-backend#1754: PvPreviewCube::GetPvCutRegion maps source p to
        # (p - blc) / factor, whereas RebinImage centers rebinned pixel i on
        # blc + factor * i + (factor - 1) / 2, so for factor > 1 the preview samples
        # (factor - 1) / 2 source pixels away from the drawn cut. This reference copies that
        # mapping, and the previews rebinned in xy need a new reference when #1754 is fixed.
        # The width is given in source pixels. The backend uses the nearest odd number of rebinned pixels.
        preview_width = 2 * (width // (2 * factor_xy)) + 1 if factor_xy > 1 else width
        points = [{"x": float(p["x"] - blc[0]) / factor_xy, "y": float(p["y"] - blc[1]) / factor_xy} for p in ANGLED_CUT]
        centers = line_centers(points)
        # Rebinned pixel i covers source pixels blc + factor * i to blc + factor * (i + 1) - 1.
        source_centers = [(blc + factor_xy * point + (factor_xy - 1) / 2, angle) for point, angle in centers]
        channels = start + factor_z * np.arange(len(rebinned)) + (factor_z - 1) / 2
        increment = offset_scale(wcs, source_centers)
        positions = np.arange(len(centers)) - (len(centers) - 1) / 2
        cases.append(
            {
                "rebinXy": factor_xy,
                "rebinZ": factor_z,
                "previewCut": points,
                "coordinates": {
                    **spectral_coordinates(wcs, channels),
                    "offsetsArcsec": (positions * increment).tolist(),
                    "brightnessUnit": hdu.header["BUNIT"],
                },
                "rows": cut_rows(rebinned, centers, preview_width),
            }
        )
    return {
        "points": ANGLED_CUT,
        "width": width,
        "spectralRange": {"min": start, "max": end},
        "previewRegion": {"center": center, "size": {"x": 2 * half, "y": 2 * half}},
        "cases": cases,
    }


PRODUCTS = {
    "moment-products": ([CO_CUBE], lambda hdus: moment_products(hdus[0])),
    "pv-cuts": ([CO_CUBE, MATCHED_CUBE], pv_cuts),
    "pv-previews": ([CO_CUBE], lambda hdus: pv_previews(hdus[0])),
}

ROUNDED_FIELDS = {
    "moment-products": {"maps", "shiftedMaps"},
    "pv-cuts": {"rows", "frequenciesHz", "velocitiesKmS", "offsetsArcsec"},
    "pv-previews": {"rows", "frequenciesHz", "velocitiesKmS", "offsetsArcsec"},
}


def reference(qa_directory, product):
    filenames, calculate = PRODUCTS[product]
    sources = []
    hdus = []
    for filename in filenames:
        with (qa_directory / filename).open("rb") as source:
            sources.append({"file": filename, "sha256": hashlib.file_digest(source, "sha256").hexdigest(), "hdu": 0, "stokes": 0})
        hdus.append(fits.open(qa_directory / filename))
    try:
        data = calculate([hdul[0] for hdul in hdus])
    finally:
        for hdul in hdus:
            hdul.close()
    return {"sources": sources, **data}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--check", action="store_true")
    parser.add_argument("product", choices=PRODUCTS)
    parser.add_argument("qa_directory", type=Path)
    parser.add_argument("fixture_directory", type=Path)
    args = parser.parse_args()
    fixture = args.fixture_directory / f"{args.product}.json"
    expected = reference(args.qa_directory, args.product)
    if args.write:
        fixture.write_text(fixture_json(expected), encoding="utf-8")
        return
    committed = json.loads(fixture.read_text(encoding="utf-8"))
    difference = first_difference(committed, expected, ROUNDED_FIELDS[args.product])
    if difference:
        parser.exit(1, f"{fixture}: {difference}\n")


if __name__ == "__main__":
    main()
