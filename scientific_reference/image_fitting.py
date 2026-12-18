"""Generate deterministic FITS sources and fit their stored float32 pixels with SciPy."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from astropy.io import fits
from scipy.optimize import least_squares
from scipy.stats import median_abs_deviation

from fixture_checks import first_difference, fixture_json

Y, X = np.indices((32, 32))
BEAM = (3, 2)  # FWHM in square, one-arcsecond pixels
NOISE_SIGMA = 0.01
SEEDS = {"single": 138, "blend": 139, "zero-background": 140}
# Background in Jy/beam. The frontend starts the fit with a background offset of 0, so one image has
# its background there.
BACKGROUNDS = {"single": 1.5, "blend": 1.5, "zero-background": 0.0}
# Zero-based x, y, peak Jy/beam, major and minor FWHM in pixels, PA in degrees.
SOURCES = {
    "single": [[15.25, 16.75, 4, 7, 4, 32]],
    "blend": [[12.25, 14.5, 4, 8, 4, 118], [18.5, 17.25, 3, 7, 3.5, 48]],
    "zero-background": [[15.25, 16.75, 4, 7, 4, 32]],
}


def model(parameters):
    image = np.full(X.shape, parameters[-1], dtype=parameters.dtype)
    for x, y, amp, major, minor, pa in parameters[:-1].reshape(-1, 6):
        theta = pa * np.pi / 180
        # PA runs from +y toward -x (east on the negative-RA pixel axis).
        along = (Y - y) * np.cos(theta) - (X - x) * np.sin(theta)
        across = (X - x) * np.cos(theta) + (Y - y) * np.sin(theta)
        image += amp * np.exp(-4 * np.log(2) * ((along / major)**2 + (across / minor)**2))
    return image


def synthetic_image(sources, seed=138, background=1.5):
    noise = np.random.default_rng(seed).normal(0, NOISE_SIGMA, X.shape)
    image = model(np.r_[np.ravel(sources), background]) + noise
    image[[0, 15, 18, 30], [1, 14, 20, 31]] = np.nan
    hdu = fits.PrimaryHDU(image.astype(np.float32))
    hdu.header.update(CTYPE1="RA---SIN", CTYPE2="DEC--SIN", CRVAL1=45., CRVAL2=20.,
                      CRPIX1=16., CRPIX2=16., CDELT1=-1/3600, CDELT2=1/3600,
                      BUNIT="Jy/beam", BMAJ=BEAM[0]/3600, BMIN=BEAM[1]/3600, BPA=0.)
    return hdu


def component(params):
    x, y, amp, major, minor, pa = params
    return dict(x=x, y=y, amp=amp, major=major, minor=minor, pa=pa, flux=amp*major*minor/np.prod(BEAM))


def beam_errors(params, noise):
    """Correlated-noise Gaussian source errors using the geometric mean beam FWHM."""
    _, _, peak, major, minor, pa = params
    beam_area = np.prod(BEAM)
    widths = np.array([major, minor])
    factors = 1 + beam_area / widths**2
    snr = peak / noise * np.sqrt(major * minor / (4 * beam_area))
    rho = snr * np.prod(factors)**0.75
    relative_amp = np.sqrt(2) / rho
    relative_width = relative_amp * np.sqrt(factors[::-1] / factors)
    width_error = widths * relative_width
    theta = np.deg2rad(pa)
    rotation = np.array([[-np.sin(theta), np.cos(theta)], [np.cos(theta), np.sin(theta)]])
    center = np.sqrt(rotation**2 @ width_error**2 / (8 * np.log(2)))
    angle = np.sqrt(2) * relative_width[1] * major * minor / abs(major**2 - minor**2)
    flux_error = component(params)["flux"] * np.sqrt(
        relative_amp**2 + beam_area / (major * minor) * np.sum(relative_width**2))
    return dict(x=center[0], y=center[1], amp=peak*relative_amp, major=width_error[0],
                minor=width_error[1], pa=np.rad2deg(angle), flux=flux_error)


def fit(image, sources, background=1.5):
    valid = np.isfinite(image)
    start = np.array(sources) + [0.4, -0.3, -0.2, 0.3, -0.2, 4]
    result = least_squares(lambda p: (model(p) - image)[valid], np.r_[start.ravel(), background - 0.1],
                           jac="cs", method="trf", ftol=1e-13, xtol=1e-13, gtol=1e-13)
    if not result.success:
        raise RuntimeError(result.message)
    noise = median_abs_deviation(image[valid], scale="normal")
    rms = np.linalg.norm(result.fun) / np.sqrt(result.fun.size - result.x.size)
    inv_jtj = np.linalg.inv(result.jac.T @ result.jac)
    covariance = inv_jtj * max(noise, rms)**2
    white_cov = inv_jtj * NOISE_SIGMA**2
    fitted = result.x[:-1].reshape(-1, 6)
    beam_area = np.prod(BEAM)
    truth_errors = []
    for idx, (_, _, amp, major, minor, _) in enumerate(fitted):
        sub_cov = white_cov[6 * idx : 6 * idx + 6, 6 * idx : 6 * idx + 6]
        errs = np.sqrt(np.diag(sub_cov))
        grad = np.array([
            0.0, 0.0, major * minor / beam_area, amp * minor / beam_area, amp * major / beam_area, 0.0
        ])
        flux_err = float(np.sqrt(grad @ sub_cov @ grad))
        truth_errors.append(dict(
            x=float(errs[0]), y=float(errs[1]), amp=float(errs[2]),
            major=float(errs[3]), minor=float(errs[4]), pa=float(errs[5]), flux=flux_err,
        ))
    predicted = model(result.x)
    # Include empty sky, both peaks, the overlap, the single source and every masked pixel.
    points = [(0, 0), (31, 31), (12, 14), (18, 17), (15, 16), (15, 17), (13, 18), (20, 14)]
    points += list(zip(*np.where(~valid)[::-1]))
    samples = [dict(x=int(x), y=int(y), model=predicted[y, x] if valid[y, x] else None,
                    residual=image[y, x]-predicted[y, x] if valid[y, x] else None) for x, y in points]
    return dict(truth=[component(row) for row in sources], background=background,
                fit=[component(row) for row in fitted], errors=[beam_errors(row, noise) for row in fitted],
                truthErrors=truth_errors, offset=result.x[-1],
                offsetError=np.sqrt(covariance[-1, -1]),
                offsetTruthError=float(np.sqrt(white_cov[-1, -1])), pixels=samples)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--check", action="store_true")
    parser.add_argument("fixtures", type=Path)
    args = parser.parse_args()
    cases = []
    for name, sources in SOURCES.items():
        path = args.fixtures / f"fitting-{name}.fits"
        source = synthetic_image(sources, SEEDS[name], BACKGROUNDS[name])
        if args.write:
            source.writeto(path, overwrite=True)
        image, header = fits.getdata(path, header=True)
        np.testing.assert_equal(image, source.data)
        for key, value in source.header.items():
            if isinstance(value, float):
                np.testing.assert_allclose(header[key], value, rtol=1e-13, atol=0, err_msg=key)
            elif header[key] != value:
                raise ValueError(f"{path}: incorrect {key}")
        cases.append(dict(file=path.name, sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                          **fit(image.astype(float), sources, BACKGROUNDS[name])))
    output = args.fixtures / "image-fitting.json"
    serialized = fixture_json(cases)
    if args.write:
        output.write_text(serialized)
    else:
        fields = {"fit", "errors", "truthErrors", "offset", "offsetError", "offsetTruthError", "model", "residual"}
        difference = first_difference(json.loads(output.read_text()), json.loads(serialized), fields,
                                      tolerance=(1e-8, 1e-10))
        if difference:
            raise SystemExit(difference)


if __name__ == "__main__":
    main()
