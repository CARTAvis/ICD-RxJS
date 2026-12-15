import json
import unittest

import numpy as np

import image_products as products
from fixture_checks import first_difference, fixture_json


class RegionProfilesTest(unittest.TestCase):
    def test_partial_single_and_empty_channels(self):
        cube = np.array([[[1, 3], [np.nan, 9]], [[np.nan, -2], [np.inf, 9]],
                         [[np.nan, np.nan], [np.nan, 9]]], dtype=np.float32)
        mask = np.array([[True, True], [True, False]])
        result = products.region_spectra(cube, mask, 1, 2)
        self.assertIsNone(first_difference(json.loads(fixture_json(result)), result))
        self.assertEqual(result["NumPixels"], [2, 1, 0])
        self.assertEqual(result["Mean"], [2, -2, None])
        self.assertEqual(result["Sum"], [4, -2, None])
        self.assertEqual(result["SumSq"], [10, 4, None])
        self.assertEqual(result["RMS"], [5 ** 0.5, 2, None])
        self.assertEqual(result["Sigma"], [2 ** 0.5, 0, None])
        self.assertEqual(result["FluxDensity"], [2, -1, None])
        self.assertEqual(result["Min"], [1, -2, None])
        self.assertEqual(result["Max"], [3, -2, None])
        self.assertEqual(result["Extrema"], [3, -2, None])

    def test_inclusive_triangle_and_rotated_rectangle(self):
        triangle = products.region_mask((3, 3), "POLYGON", [(0, 0), (2, 0), (0, 2)], 0)
        np.testing.assert_array_equal(triangle, [[1, 1, 1], [1, 1, 0], [1, 0, 0]])
        clockwise = products.region_mask((3, 3), "POLYGON", [(0, 0), (0, 2), (2, 0)], 0)
        np.testing.assert_array_equal(clockwise, triangle)
        box = products.region_mask((3, 3), "RECTANGLE", [(1, 1), (2, 0.5)], 90)
        np.testing.assert_array_equal(box, [[0, 1, 0]] * 3)

    def test_fixed_histogram_excludes_outliers_and_includes_both_bounds(self):
        plane = np.array([[-1, 0, 1], [2, 3, np.nan]], dtype=np.float32)
        hist = products.region_histogram(plane, np.ones_like(plane, dtype=bool), 2, (0, 2))
        self.assertEqual(hist["bins"], [1, 2])
        self.assertEqual(hist["binWidth"], 1)
        self.assertEqual(hist["firstBinCenter"], 0.5)
        self.assertEqual(hist["mean"], 1)
        self.assertEqual(hist["stdDev"], 2.5 ** 0.5)

    def test_automatic_histogram_uses_spatial_extent_before_masking(self):
        plane = np.array([[0, 1, 2], [3, np.nan, np.nan], [np.nan] * 3], dtype=np.float32)
        mask = np.ones_like(plane, dtype=bool)
        self.assertEqual(products.region_histogram(plane, mask)["bins"], [1, 1, 2])
        empty = products.region_histogram(plane, ~mask)
        self.assertEqual(empty["bins"], [0])
        self.assertIsNone(empty["mean"])
