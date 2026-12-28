"""Generate small images whose pixels follow a formula, for requests with unusual input.

The tests repeat the formula of each image, so there is no JSON reference:

- request-cube.fits: 10 x 10 x 10, value 100 z + 10 y + x
- request-cube-fine.fits: 40 x 40 x 10, value y^2. Its pixels have a quarter of the width and half of the
  height of those of request-cube.fits, and pixel (4, 3) of request-cube.fits is at its pixel (20, 24)
- request-cube-stokes.fits: request-cube.fits with a Stokes axis of length 1, value 1000 + 100 z + 10 y + x
- request-freq-first.fits: 6 x 8 x 7 with the axes FREQ, RA, DEC, value 100 z + x
- request-cut-off.fits: 64 x 64 x 64, value z, without the data of the last 16 channels
- request-fit-zeros.fits: a Gaussian with noise in the middle, zeros around it
- request-fit-background.fits: the same Gaussian over a background of 0.1
- request-mk.fits: 10 x 10 in mK, every pixel 2
- request-table-cut-off.fits: a catalog of 1000 rows without the last 500
- request-table-ascii.fits: a catalog of 3 rows as an ASCII table
- request-info-*.fits.gz: headers for the file information
"""

import argparse
import gzip
from io import BytesIO
from pathlib import Path

import numpy as np
from astropy.io import fits

FREQUENCY = 1.4e9


def cube_header(crpix, cdelt):
    header = fits.Header()
    header.update(CTYPE1="RA---TAN", CTYPE2="DEC--TAN", CTYPE3="FREQ", CRVAL1=150.0, CRVAL2=2.0, CRVAL3=FREQUENCY,
                  CRPIX1=crpix[0], CRPIX2=crpix[1], CRPIX3=1.0, CDELT1=cdelt[0], CDELT2=cdelt[1], CDELT3=1e6,
                  CUNIT1="deg", CUNIT2="deg", CUNIT3="Hz", RADESYS="ICRS", SPECSYS="LSRK", RESTFRQ=FREQUENCY,
                  BUNIT="Jy/beam", BMAJ=5 / 3600, BMIN=4 / 3600, BPA=0.0)
    return header


def cube():
    z, y, x = np.indices((10, 10, 10))
    return fits.PrimaryHDU((100 * z + 10 * y + x).astype(np.float32), cube_header((5, 4), (-1 / 3600, 1 / 3600)))


def stokes_cube():
    hdu = cube()
    header = hdu.header.copy()
    header.update(CTYPE4="STOKES", CRVAL4=1.0, CRPIX4=1.0, CDELT4=1.0)
    return fits.PrimaryHDU(1000 + hdu.data[np.newaxis], header)


def fine_cube():
    y = np.indices((10, 40, 40))[1]
    return fits.PrimaryHDU((y**2).astype(np.float32), cube_header((21, 25), (-1 / 14400, 1 / 7200)))


def frequency_first():
    z, _, x = np.indices((7, 8, 6))
    header = cube_header((4, 4), (-1 / 3600, 1 / 3600))
    order = [(1, 3), (2, 1), (3, 2)]
    moved = header.copy()
    for new, old in order:
        for key in ("CTYPE", "CRVAL", "CRPIX", "CDELT", "CUNIT"):
            moved[f"{key}{new}"] = header[f"{key}{old}"]
    return fits.PrimaryHDU((100 * z + x).astype(np.float32), moved)


def gaussian_image(background):
    """FWHM 12 x 8 pixels and amplitude 1 at (31, 29), with a deterministic pattern of 0.01 as noise."""
    y, x = np.indices((64, 64))
    i = 64 * y + x
    source = np.exp(-4 * np.log(2) * (((x - 31) / 12) ** 2 + ((y - 29) / 8) ** 2))
    return source + background + 0.01 * np.sin(i.astype(float) ** 2)


def flat_image(data, unit):
    hdu = fits.PrimaryHDU(data.astype(np.float32))
    hdu.header.update(CTYPE1="RA---TAN", CTYPE2="DEC--TAN", CRVAL1=150.0, CRVAL2=2.0, CRPIX1=1.0, CRPIX2=1.0,
                      CDELT1=-2 / 3600, CDELT2=2 / 3600, CUNIT1="deg", CUNIT2="deg", RADESYS="ICRS", BUNIT=unit)
    return hdu


def fit_zeros():
    data = gaussian_image(0)
    y, x = np.indices(data.shape)
    data[(abs(x - 31) > 15) | (abs(y - 31) > 15)] = 0
    return flat_image(data, "Jy/pixel")


def raw_header(cards):
    """Cards as written, since astropy would rewrite those that the tests are about."""
    text = "".join(card.ljust(80) for card in [*cards, "END"])
    return text.ljust(-(-len(text) // 2880) * 2880).encode("ascii")


def card(name, value):
    return f"{name:<8}= {value}"


def info_file(shape, cards):
    axes = [card("NAXIS", len(shape)), *(card(f"NAXIS{i + 1}", size) for i, size in enumerate(shape))]
    data = np.zeros(int(np.prod(shape)), dtype=">f4").tobytes()
    header = raw_header([card("SIMPLE", "T"), card("BITPIX", -32), *axes, *cards])
    return gzip.compress(header + data.ljust(-(-len(data) // 2880) * 2880, b"\0"), mtime=0)


def spectral_cards(ctype, crval, cdelt):
    return [card("CTYPE1", "'RA---SIN'"), card("CRPIX1", 1.0), card("CRVAL1", 275.0875), card("CDELT1", -0.001),
            card("CTYPE2", "'DEC--SIN'"), card("CRPIX2", 1.0), card("CRVAL2", -16.2022), card("CDELT2", 0.001),
            card("RADESYS", "'ICRS'"), card("CTYPE3", f"'{ctype}'"), card("CRPIX3", 1.0), card("CRVAL3", crval),
            card("CDELT3", cdelt), card("SPECSYS", "'LSRK'")]


def catalog():
    values = np.arange(1000)
    columns = [fits.Column(name="ID", format="J", array=values), fits.Column(name="FLUX", format="D", array=values / 4)]
    return fits.HDUList([fits.PrimaryHDU(), fits.BinTableHDU.from_columns(columns)])


def ascii_catalog():
    columns = [fits.Column(name="ID", format="I6", array=np.array([1, 2, 3]), ascii=True)]
    return fits.HDUList([fits.PrimaryHDU(), fits.TableHDU.from_columns(columns)])


def files():
    def fits_bytes(hdu):
        output = BytesIO()
        hdu.writeto(output)
        return output.getvalue()

    z = np.indices((64, 64, 64))[0]
    whole = fits_bytes(fits.PrimaryHDU(z.astype(np.uint8), cube_header((32, 32), (-1 / 3600, 1 / 3600))))
    padding = -(64 ** 3) % 2880
    table = fits_bytes(catalog())
    row = 4 + 8
    table_padding = -(1000 * row) % 2880
    return {
        "request-cube.fits": fits_bytes(cube()),
        "request-cube-stokes.fits": fits_bytes(stokes_cube()),
        "request-cube-fine.fits": fits_bytes(fine_cube()),
        "request-freq-first.fits": fits_bytes(frequency_first()),
        "request-cut-off.fits": whole[: len(whole) - padding - 16 * 64 * 64],
        "request-fit-zeros.fits": fits_bytes(fit_zeros()),
        "request-fit-background.fits": fits_bytes(flat_image(gaussian_image(0.1), "Jy/pixel")),
        "request-mk.fits": fits_bytes(flat_image(np.full((10, 10), 2.0), "mK")),
        "request-table-cut-off.fits": table[: len(table) - table_padding - 500 * row],
        "request-table-ascii.fits": fits_bytes(ascii_catalog()),
        "request-info-frequency.fits.gz": info_file((2, 2, 2), spectral_cards("FREQ", 1400000000.0, 1000000.0)),
        "request-info-velocity.fits.gz": info_file((2, 2, 2), spectral_cards("VRAD", 1000000.0, 10000.0)),
        "request-info-cards.fits.gz": info_file((2, 2), [
            card("NAXIS2B", 5), card("NSCANS", "1024/ number of scans"), card("DATE-END", " / not known yet"),
            card("WAT1_001", "'wtype=tan axtype=ra' / a=b")]),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--check", action="store_true")
    parser.add_argument("fixtures", type=Path)
    args = parser.parse_args()
    for name, data in files().items():
        path = args.fixtures / name
        if args.write:
            path.write_bytes(data)
        # The gzip bytes depend on the version of zlib, so compare what is inside
        elif not path.exists() or unpacked(path.read_bytes()) != unpacked(data):
            raise SystemExit(f"{path} differs from its generator")


def unpacked(data):
    return gzip.decompress(data) if data[:2] == b"\x1f\x8b" else data


if __name__ == "__main__":
    main()
