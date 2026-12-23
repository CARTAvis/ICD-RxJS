import tempfile
import unittest
from pathlib import Path

import numpy as np
from astropy.io import fits

import image_products as products


class ImageProductsTest(unittest.TestCase):
    def setUp(self):
        self.cube = np.array([
            [[1, 2, 3], [4, -5, 6], [7, 8, 9]],
            [[np.nan, 2, 4], [np.nan, np.nan, np.nan], [7, 8, 9]],
            [[np.nan] * 3] * 3,
        ], dtype=np.float32)

    def test_moments_and_empty_channel(self):
        # Two equal intensities at 4 and 2 km/s, separated by 2 km/s.
        moments = products.spectrum_moments(self.cube[:, 0, 1], np.array([4, 2, 0]), 1, 3)
        self.assertEqual(moments, [2, 8, 3, 1, 2, 3, 0, 2, 0, 2, 4, 2, 4])
        self.assertEqual(products.region_sums(self.cube), [35, 30, None])

    def test_single_included_channel_masks_dispersion(self):
        moments = products.spectrum_moments(self.cube[:, 0, 2], np.array([4, 2, 0]), 1, 3)
        self.assertEqual(moments[1], 6)
        self.assertIsNone(moments[3])
        self.assertIsNone(moments[6])

    def test_median_coordinate_uses_absolute_values(self):
        # Running sums of |1|, |-3|: 1, 4. Half of 4 is a third of the way into the channel from 3 to 1 km/s.
        moments = products.spectrum_moments(np.array([1, -3, np.nan], dtype=np.float32), np.array([4, 2, 0]), -10, 10)
        self.assertAlmostEqual(moments[5], 3 - 2 / 3)

    def test_line_offset_count_rounds_half_away_from_zero(self):
        self.assertEqual(products.line_offset_count(1), 1)
        self.assertEqual(products.line_offset_count(2), 3)  # (2-1)/2 = 0.5 -> lround = 1
        self.assertEqual(products.line_offset_count(4), 5)  # (4-1)/2 = 1.5 -> lround = 2
        self.assertEqual(products.line_offset_count(20), 21)

    def test_diagonal_aperture_separates_along_and_across_widths(self):
        # Fill a 9x9 cube with distance from the diagonal so width 5 includes more than width 3.
        y, x = np.indices((9, 9))
        plane = np.abs(y - x).astype(np.float64)
        cube = plane[None, :, :]
        rows3 = products.diagonal_pv_rows(cube, 0, 4.0, [0], width=3, overlap=3)
        rows5 = products.diagonal_pv_rows(cube, 0, 4.0, [0], width=5, overlap=3)
        self.assertGreater(rows5[0][0], rows3[0][0])

    def test_ellipse_and_flux_density(self):
        # Unit radii select the center and four adjacent pixels. One beam covers two pixels.
        mask = products.region_mask((3, 3), "ELLIPSE", [(1, 1), (1, 1)])
        stats = products.masked_statistics(self.cube[0], mask, 1, 2)
        self.assertEqual(stats["NumPixels"], 5)
        self.assertEqual(stats["Sum"], 15)
        self.assertEqual(stats["FluxDensity"], 7.5)
        self.assertEqual(products.masked_statistics(self.cube[1], mask, 1, 2)["NumPixels"], 2)
        # CARTA measures the first ellipse radius along +y, not +x.
        asym = products.region_mask((5, 5), "ELLIPSE", [(2, 2), (2, 1)])
        self.assertTrue(asym[0, 2] and asym[4, 2])
        self.assertFalse(asym[2, 0] or asym[2, 4])

    def test_vertical_aperture_averages_columns_and_ignores_nan(self):
        rows = products.vertical_rows(self.cube)
        self.assertEqual(rows[0], [8, 1.666666666667, 2])
        self.assertEqual(rows[1], [8, None, 3])
        self.assertEqual(rows[2], [None, None, None])

    def test_verify_saved_file_accepts_synthetic_exports_and_rejects_mismatch(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            # Saved crop: 2 channels x 2x2 pixels x 1 stokes, descending FREQ.
            crop_data = np.array([[[[1.0, 2.0], [3.0, np.nan]], [[5.0, 6.0], [7.0, 8.0]]]], dtype=np.float32)
            crop_hdu = fits.PrimaryHDU(crop_data)
            crop_hdu.header.update(
                CTYPE1="RA---SIN", CTYPE2="DEC--SIN", CTYPE3="FREQ", CTYPE4="STOKES",
                CUNIT1="deg", CUNIT2="deg", CUNIT3="Hz",
                CRPIX1=1.0, CRPIX2=1.0, CRPIX3=1.0, CRPIX4=1.0,
                CRVAL1=45.0, CRVAL2=20.0, CRVAL3=1.0e9, CRVAL4=1.0,
                CDELT1=-1.0 / 3600, CDELT2=1.0 / 3600, CDELT3=-1.0e6, CDELT4=1.0,
                RADESYS="ICRS", EQUINOX=2000.0, SPECSYS="LSRK", RESTFRQ=1.0e9,
            )
            crop_path = root / "crop.fits"
            crop_hdu.writeto(crop_path)
            crop_expected = {
                "shape": [2, 2, 2, 1],
                "axes": ["RA---SIN", "DEC--SIN", "FREQ", "STOKES"],
                "spectralFrame": "LSRK",
                "restFrequency": 1.0e9,
                "frequenciesHz": [1.0e9, 0.999e9],
                "velocitiesKmS": [0.0, 299.792458],
                "sky": [{"point": {"x": 0, "y": 0}, "raDeg": 45.0, "decDeg": 20.0}],
                "planes": [[1.0, 2.0, 3.0, None], [5.0, 6.0, 7.0, 8.0]],
            }
            products.verify_saved_file(crop_path, "saved-crop", crop_expected)

            bad_crop = {**crop_expected, "planes": [[9.0, 2.0, 3.0, None], [5.0, 6.0, 7.0, 8.0]]}
            with self.assertRaises(AssertionError):
                products.verify_saved_file(crop_path, "saved-crop", bad_crop)

            # Reversed PV export: FREQ x OFFSET x STOKES.
            pv_data = np.ones((1, 3, 2), dtype=np.float32)
            pv_hdu = fits.PrimaryHDU(pv_data)
            pv_hdu.header.update(
                CTYPE1="FREQ", CTYPE2="OFFSET", CTYPE3="STOKES",
                CUNIT1="Hz", CUNIT2="arcsec",
                CRPIX1=1.0, CRPIX2=2.0, CRPIX3=1.0,
                CRVAL1=1.0e9, CRVAL2=0.0, CRVAL3=1.0,
                CDELT1=1.0e6, CDELT2=1.0, CDELT3=1.0,
                BUNIT="Jy/beam", SPECSYS="LSRK", RESTFRQ=1.0e9,
            )
            pv_path = root / "pv.fits"
            pv_hdu.writeto(pv_path)
            pv_expected = {
                "rows": [[1.0, 1.0], [1.0, 1.0], [1.0, 1.0]],
                "coordinates": {
                    "brightnessUnit": "Jy/beam",
                    "spectralFrame": "LSRK",
                    "restFrequency": 1.0e9,
                    "frequenciesHz": [1.0e9, 1.001e9],
                    "velocitiesKmS": [0.0, -299.792458],
                    "offsetsArcsec": [-1.0, 0.0, 1.0],
                },
            }
            products.verify_saved_file(pv_path, "wide-pv-diagram", pv_expected)
