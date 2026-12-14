import unittest

import numpy as np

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
        self.assertEqual(moments, [2, 8, 3, 1, 2, 4, 0, 2, 0, 2, 4, 2, 4])
        self.assertEqual(products.region_sums(self.cube), [35, 30, None])

    def test_single_included_channel_masks_dispersion(self):
        moments = products.spectrum_moments(self.cube[:, 0, 2], np.array([4, 2, 0]), 1, 3)
        self.assertEqual(moments[1], 6)
        self.assertIsNone(moments[3])
        self.assertIsNone(moments[6])

    def test_ellipse_and_flux_density(self):
        # Unit radii select the center and four adjacent pixels. One beam covers two pixels.
        mask = products.ellipse_mask((3, 3), {"x": 1, "y": 1}, {"x": 1, "y": 1})
        stats = products.masked_statistics(self.cube[0], mask, 1, 2)
        self.assertEqual(stats["NumPixels"], 5)
        self.assertEqual(stats["Sum"], 15)
        self.assertEqual(stats["FluxDensity"], 7.5)
        self.assertEqual(products.masked_statistics(self.cube[1], mask, 1, 2)["NumPixels"], 2)

    def test_vertical_aperture_averages_columns_and_ignores_nan(self):
        rows = products.vertical_rows(self.cube)
        self.assertEqual(rows[0], [8, 1.666666666667, 2])
        self.assertEqual(rows[1], [8, None, 3])
        self.assertEqual(rows[2], [None, None, None])
