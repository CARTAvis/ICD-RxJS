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

    def test_vertical_and_reversed_ramps(self):
        [horiz] = ramp_paths(images()["ramp-vertical"], 13.25)
        self.assertEqual(len(horiz), 20)
        self.assertEqual(horiz[0], [0.5, 11.75])
        self.assertEqual(horiz[-1], [19.5, 11.75])
        [vert] = ramp_paths(images()["ramp-reversed"], 13.25)
        self.assertEqual(len(vert), 16)
        self.assertEqual(vert[0], [15.75, 0.5])
        self.assertEqual(vert[-1], [15.75, 15.5])

    def test_single_pixel_peak(self):
        data = np.zeros((3, 3))
        data[1, 1] = 4
        (ring,) = peak_paths(data, 1, 1, 0)
        self.assertEqual(ring[0], ring[-1])
        self.assertCountEqual(ring[:-1], [[1.5, 0.75], [1.5, 2.25], [0.75, 1.5], [2.25, 1.5]])

    def test_gaussian_impulse_and_nan_refill(self):
        impulse = np.zeros((5, 5))
        impulse[2, 2] = 1
        grid, scale, offset = smooth(impulse, "GaussianBlur", 3)
        self.assertEqual((scale, offset), (1, 2))
        self.assertAlmostEqual(grid.item(), (1 + 2 * np.exp(-0.5) + 2 * np.exp(-2)) ** -2)
        masked_grid, m_scale, m_offset = smooth(images()["masked"].astype(float), "GaussianBlur", 3)
        self.assertEqual((m_scale, m_offset), (1, 2))
        self.assertTrue(np.isnan(masked_grid[4:7]).all())
        self.assertTrue(np.isfinite(masked_grid[3]).all())
        np.testing.assert_allclose(masked_grid[3], 3 * np.arange(2, 18) + 2)

    def test_gaussian_restores_isolated_nans_after_both_passes(self):
        # Smoothing.cc keeps the horizontal pass finite at an isolated NaN and
        # restores it only after the vertical pass. The horizontal pass at the NaN
        # averages its symmetric neighbours, so the pixels above and below it stay exact.
        y, x = np.indices((7, 7), dtype=float)
        data = 3 * x + 5 * y
        data[3, 3] = np.nan
        grid, _, offset = smooth(data, "GaussianBlur", 3)
        self.assertEqual(offset, 2)
        self.assertTrue(np.isnan(grid[1, 1]))
        self.assertEqual(np.isnan(grid).sum(), 1)
        self.assertAlmostEqual(grid[0, 1], 3 * 3 + 5 * 2)
        self.assertAlmostEqual(grid[2, 1], 3 * 3 + 5 * 4)

    def test_block_centres_and_partial_blocks(self):
        grid, scale, offset = smooth(np.arange(16).reshape(4, 4), "BlockAverage", 2)
        np.testing.assert_array_equal(grid, [[2.5, 4.5], [10.5, 12.5]])
        self.assertEqual((scale, offset), (2, 0))
        odd = np.array([[1.0, 3.0, 5.0], [3.0, np.nan, 7.0], [np.nan, np.nan, np.nan]])
        odd_grid, _, _ = smooth(odd, "BlockAverage", 2)
        np.testing.assert_allclose(odd_grid[:1], [[7 / 3, 6.0]])
        self.assertTrue(np.isnan(odd_grid[1]).all())

    def test_peak_paths_validation_and_block_average_factors(self):
        with_nan = images()["peak"].astype(float)
        with_nan[0, 0] = np.nan
        with self.assertRaises(ValueError):
            peak_paths(with_nan, 13.25, 1, 0)
        with self.assertRaises(ValueError):
            peak_paths(images()["peak"].astype(float), 50.0, 1, 0)
        two_peaks = np.zeros((3, 7))
        two_peaks[1, 1] = 4.0
        two_peaks[1, 5] = 4.0
        with self.assertRaises(ValueError):
            peak_paths(two_peaks, 1.5, 1, 0)
        peak = images()["peak"].astype(float)
        for factor in (2, 3, 4):
            grid, scale, offset = smooth(peak, "BlockAverage", factor)
            (ring,) = peak_paths(grid, 32.35, scale, offset)
            self.assertEqual(ring[0], ring[-1])
            self.assertGreaterEqual(len(ring) - 1, 4)
