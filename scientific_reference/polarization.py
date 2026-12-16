"""Independent polarization spectra and vector tiles from Stokes FITS planes."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from astropy.io import fits

from fixture_checks import first_difference, fixture_json


def synthetic_cube():
    # Rows are y, columns are x (4 x 5, width=5 exercises partial mip=4 right-edge blocks).
    # Include axis-aligned vectors, a null vector, independently missing Stokes samples, and
    # values on both threshold boundaries.
    i = [[10, 10, 10, 10, 10], [10, 5, 4, 6, 10], [10, 10, 0, 10, 10], [np.nan, 10, 10, 10, 10]]
    q = [[3, 0, -3, 0, 3], [3, -3, -3, 3, -3], [1, 0, 0, 4, 1], [3, np.nan, 3, 4, 4]]
    u = [[0, 3, 0, -3, 4], [4, 4, -4, -4, 0], [0, 1, 0, 3, -4], [4, 4, np.nan, 0, 3]]
    v = [[12, 0, 0, 0, 0], [0, -3, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, np.nan, 0]]
    planes = np.array([i, q, u, v], dtype=np.float32)
    cube = np.stack([planes] * 4, axis=1)
    cube[:, 1:] = np.array([[20, 10, 0], [3, -3, 0], [4, -4, 0], [-12, 0, 0]])[:, :, None, None]
    hdu = fits.PrimaryHDU(cube)
    hdu.header["BUNIT"] = "Jy/beam"
    for axis, (name, unit, value, step) in enumerate([
        ("RA---SIN", "deg", 45, -0.001), ("DEC--SIN", "deg", 20, 0.001),
        ("FREQ", "Hz", 1e9, 1e6), ("STOKES", "", 1, 1)
    ], 1):
        for key, val in zip(("CTYPE", "CUNIT", "CRPIX", "CRVAL", "CDELT"), (name, unit, 1, value, step)):
            hdu.header[f"{key}{axis}"] = val
    return hdu


def samples(values):
    # JSON null marks NaN only. Unexpected infinities must fail serialization.
    return [None if np.isnan(x) else float(x) for x in values.ravel()]


def angle(q, u):
    return (np.rad2deg(np.arctan2(u, q)) / 2) % 180


def percent(p, i):
    # Backend divides 100 * p / i without a zero check (yielding +/-inf for i == 0, p != 0),
    # which JSON cannot represent. Restrict fixtures to i != 0 or (i == 0 and p == 0 / NaN).
    if np.any((i == 0) & (p != 0) & np.isfinite(p)):
        raise ValueError("Non-zero polarization with zero intensity produces +/-inf in backend")
    return np.divide(100 * p, i, out=np.full_like(p, np.nan), where=i != 0)


def profiles(region):
    means = np.nanmean(region, axis=(-2, -1), dtype=np.float64)
    i, q, u = means[:3]
    linear = np.hypot(q, u)
    result = dict(Iz=i, Qz=q, Uz=u, Plinearz=linear, PFlinearz=percent(linear, i), Panglez=angle(q, u))
    if len(means) == 4:
        total = np.hypot(linear, means[3])
        result.update(Vz=means[3], Ptotalz=total, PFtotalz=percent(total, i))
    return {name: samples(data) for name, data in result.items()}


def vectors(planes, *, mip=1, fractional=False, errors=None, threshold=None, gate="I", indices=None):
    _, height, width = planes.shape
    rows, cols = (height + mip - 1) // mip, (width + mip - 1) // mip
    if indices is None:
        indices = list(range(rows * cols))
    # Average the Stokes components first, clipping partial blocks to the image.
    blocks = []
    for index in indices:
        y, x = divmod(index, cols)
        block = planes[:3, y*mip:(y+1)*mip, x*mip:(x+1)*mip]
        blocks.append([np.mean(p[np.isfinite(p)], dtype=np.float64) if np.isfinite(p).any() else np.nan
                       for p in block])
    i, q, u = np.array(blocks).T
    noise = np.mean(np.square(errors)) if errors else 0
    power = q**2 + u**2 - noise
    pi = np.sqrt(np.where(power >= 0, power, np.nan))
    intensity = percent(pi, i) if fractional else pi
    pa = angle(q, u)
    # Match Frame.cc:2527-2528 and VectorField.cc:74-103:
    # stokes_flag["I"] is enabled iff fractional or (threshold is finite and gate == "I").
    # PA is masked by I only when that I flag is set and gate == "I"; otherwise PA is masked by
    # the (possibly fractional and thresholded) linear polarization intensity.
    use_i_flag = fractional or (threshold is not None and gate == "I")
    if use_i_flag and gate == "I":
        keep = np.isfinite(i) if threshold is None else i >= threshold
        intensity = np.where(keep, intensity, np.nan)
        pa = np.where(keep, pa, np.nan)
    else:
        if threshold is not None:
            intensity = np.where(intensity >= threshold, intensity, np.nan)
        pa = np.where(np.isfinite(intensity), pa, np.nan)
    return dict(mip=mip, width=cols, height=rows, fractional=fractional, threshold=threshold,
                gate=gate, errors=errors, indices=indices, intensity=samples(intensity), angle=samples(pa))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--check", action="store_true")
    parser.add_argument("qa", type=Path)
    parser.add_argument("fixtures", type=Path)
    args = parser.parse_args()
    small = args.fixtures / "polarization.fits"
    qa = args.qa / "HH211_IQU.fits"
    output = small.with_suffix(".json")
    source = synthetic_cube()
    if args.write:
        source.writeto(small, overwrite=True)
    cube, header = fits.getdata(small, header=True)
    np.testing.assert_equal(cube, source.data)
    for key in source.header:
        if header[key] != source.header[key]:
            raise ValueError(f"Unexpected synthetic FITS header {key}")
    plane = cube[:, 0]
    with fits.open(qa) as hdus:
        image = hdus[0]
        if image.shape != (3, 5, 1049, 1049) or image.header["CTYPE4"] != "STOKES":
            raise ValueError("Expected HH211 IQU cube")
        # The rectangle includes both endpoints. Sample the centre and boundary blocks
        # (the outer HH211 edge blocks are all-NaN; finite partial blocks are tested via mip=3 below).
        real = dict(profiles=profiles(image.section[:, :, 470:571, 470:571]),
                    vectors=vectors(image.data[:, 0], mip=8, indices=[0, 131, 8512, 8645, 8778, 17423]))
    hashes = {}
    for path in (small, qa):
        with path.open("rb") as stream:
            hashes[path.name] = hashlib.file_digest(stream, "sha256").hexdigest()
    result = dict(sha256=hashes, qa=real, profiles=profiles(cube[:, :, :2, :3]), vectors={
        "linear": vectors(plane, gate="Plinear"),
        "fractional": vectors(plane, fractional=True),
        "debias": vectors(plane, errors=[1, 3], threshold=5),
        "linearCut": vectors(plane, gate="Plinear", threshold=5),
        "fractionalLinearCut": vectors(plane, gate="Plinear", fractional=True, threshold=50),
        "averaged": vectors(plane, mip=2, fractional=True),
        "partialBlocks": vectors(plane, mip=3, fractional=True),
        "partialBlocksMip4": vectors(plane, mip=4, fractional=True),
    })
    if args.write:
        output.write_text(fixture_json(result))
    else:
        difference = first_difference(json.loads(output.read_text()), result, {"profiles", "angle", "intensity"})
        if difference:
            raise SystemExit(difference)


if __name__ == "__main__":
    main()
