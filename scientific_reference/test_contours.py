import unittest

import numpy as np

from contours import images, peak_paths, ramp_paths, smooth


class ContourTests(unittest.TestCase):
    def test_split_ramp(self):
        lower, upper = ramp_paths(images()["masked"], 13.25)
        self.assertEqual(lower[0], [4.25, 0.5])
        self.assertEqual(lower[-1], [19.5, 5.5])
        self.assertEqual(upper[0], [19.5, 9.5])
        self.assertEqual(upper[-1], [4.25, 15.5])
        self.assertEqual(ramp_paths(images()["ramp"], 65), [])

    def test_single_pixel_peak(self):
        data = np.zeros((3, 3))
        data[1, 1] = 4
        ring, = peak_paths(data, 1, 1, 0)
        self.assertEqual(ring[0], ring[-1])
        self.assertCountEqual(ring[:-1], [[1.5, 0.75], [1.5, 2.25], [0.75, 1.5], [2.25, 1.5]])

    def test_gaussian_impulse(self):
        impulse = np.zeros((5, 5))
        impulse[2, 2] = 1
        grid, scale, offset = smooth(impulse, "GaussianBlur", 3)
        self.assertEqual((scale, offset), (1, 2))
        self.assertAlmostEqual(grid.item(), (1 + 2 * np.exp(-0.5) + 2 * np.exp(-2))**-2)

    def test_block_centres(self):
        grid, scale, offset = smooth(np.arange(16).reshape(4, 4), "BlockAverage", 2)
        np.testing.assert_array_equal(grid, [[2.5, 4.5], [10.5, 12.5]])
        self.assertEqual((scale, offset), (2, 0))
