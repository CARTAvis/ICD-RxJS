import unittest

import numpy as np

from spatial_raster import decimate, downsample, line_profile, samples


class SpatialRasterTest(unittest.TestCase):
    def test_ordered_extrema_and_partial_block(self):
        values = np.array([9, 2, 4, np.nan, *([np.nan] * 4), -3, 5, 0, 1, 8])
        self.assertEqual(samples(decimate(values, 0, 13, 2)), [9, 2, None, None, -3, 5, 8, 8])
        self.assertEqual(samples(decimate(values, 1, 9, 2)), [None, None, -3, 5])

    def test_perpendicular_width_and_clipping(self):
        data = np.array([[1., 2., 3.], [5., np.nan, 9.], [20., 21., 22.]])
        self.assertEqual(line_profile(data, [(0, 0), (2, 0)], 3), [6, 2, 3])
        self.assertEqual(line_profile(data, [(2, 0), (2, 2)], 3), [21.5, 9, 2.5])

    def test_polyline_joint(self):
        data = np.arange(9).reshape(3, 3)
        self.assertEqual(line_profile(data, [(0, 0), (2, 0), (2, 2)], 1), [0, 1, 2, 5, 8])

    def test_partial_blocks_and_masks(self):
        data = np.array([[np.nan, np.nan, 3.], [np.nan, np.nan, 7.], [5., np.nan, 9.]])
        np.testing.assert_equal(downsample(data, 2), [[np.nan, 5], [5, 9]])
        self.assertEqual(samples(downsample(data, 4)), [6])

    def test_oblique_width_differs_from_width_3(self):
        data = np.arange(17 * 17, dtype=np.float32).reshape(17, 17)
        w1 = line_profile(data, [(2, 2), (10, 10)], 1)
        w3 = line_profile(data, [(2, 2), (10, 10)], 3)
        w5 = line_profile(data, [(2, 2), (10, 10)], 5)
        self.assertNotEqual(w1, w3)
        self.assertNotEqual(w3, w5)
