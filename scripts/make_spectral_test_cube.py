#!/usr/bin/env python3
"""Write a synthetic FITS cube for the region analysis concurrency tests.

Usage: make_spectral_test_cube.py <out.fits> [nx ny nz]
The default, 600 x 600 x 1000 (1.4 GB), makes a region spectral profile take a few seconds.
Put the cube in the set_QA folder as cube_600x600x1000.fits. Needs no packages beyond Python.
"""
import array
import random
import sys

out = sys.argv[1]
nx, ny, nz = (int(v) for v in sys.argv[2:5]) if len(sys.argv) >= 5 else (600, 600, 1000)
cards = [("SIMPLE", "T"), ("BITPIX", "-32"), ("NAXIS", "3"), ("NAXIS1", str(nx)), ("NAXIS2", str(ny)), ("NAXIS3", str(nz)),
         ("CTYPE1", "'RA---SIN'"), ("CRVAL1", "0.0"), ("CDELT1", "-1.0E-4"), ("CRPIX1", str(nx / 2)), ("CUNIT1", "'deg     '"),
         ("CTYPE2", "'DEC--SIN'"), ("CRVAL2", "0.0"), ("CDELT2", "1.0E-4"), ("CRPIX2", str(ny / 2)), ("CUNIT2", "'deg     '"),
         ("CTYPE3", "'FREQ    '"), ("CRVAL3", "1.0E11"), ("CDELT3", "1.0E5"), ("CRPIX3", "1.0"), ("CUNIT3", "'Hz      '"),
         ("BUNIT", "'Jy/beam '"), ("BMAJ", "5.0E-4"), ("BMIN", "5.0E-4"), ("BPA", "0.0")]
header = "".join(f"{key:<8}= {value:>20}".ljust(80) for key, value in cards) + "END".ljust(80)
header += " " * ((2880 - len(header) % 2880) % 2880)

random.seed(1)
base = array.array("f", [random.gauss(0, 1) for _ in range(nx * ny)])
with open(out, "wb") as f:
    f.write(header.encode())
    written = 0
    for z in range(nz):
        plane = array.array("f", (v + 0.01 * z for v in base))
        plane.byteswap()  # FITS is big-endian
        f.write(plane.tobytes())
        written += len(plane) * 4
    f.write(b"\0" * ((2880 - written % 2880) % 2880))
