import unittest

import numpy as np

import moment_pv_products as products


class MomentTest(unittest.TestCase):
    def test_all_moments_by_hand(self):
        # Intensities 1, 3 at 10 and 20 km/s: mean coordinate 17.5, variance 18.75. The running sums
        # 1, 4 reach half of 4 a third of the way into the channel from 15 to 25 km/s.
        spectrum = np.array([1, 3], dtype=np.float32)
        moments = products.spectrum_moments(spectrum, np.array([True, True]), np.array([10.0, 20.0]), 10)
        expected = [2, 40, 17.5, np.sqrt(18.75), 2, 15 + 10 / 3, np.sqrt(2), np.sqrt(5), 1, 3, 20, 1, 10]
        np.testing.assert_allclose(moments, expected)

    def test_single_and_empty_spectra_mask_moments(self):
        coords = np.array([10.0, 20.0, 30.0])
        spectrum = np.array([np.nan, 2, 5], dtype=np.float32)
        single = products.spectrum_moments(spectrum, np.array([False, True, False]), coords, 10)
        self.assertEqual(single[:3], [2, 20, 20])
        self.assertTrue(np.isnan(single[3]) and np.isnan(single[6]))
        self.assertTrue(np.isnan(products.spectrum_moments(spectrum, np.zeros(3, bool), coords, 10)).all())
        constant = products.spectrum_moments(np.array([2, 2, 2], dtype=np.float32), np.ones(3, bool), coords, 10)
        self.assertTrue(np.isnan(constant[6]))

    def test_median_coordinate_interpolates_the_running_sum_of_absolute_values_between_channel_edges(self):
        coords = np.array([10.0, 20.0, 30.0])
        # Running sums 1, 5, 7: half of 7 is reached 2.5 / 4 of the way into the channel from 15 to 25.
        self.assertAlmostEqual(products.median_coordinate(np.array([1, -4, 2], dtype=np.float32), coords, 10), 21.25)
        # Running sums 4, 5, 6: half of 6 is reached 3 / 4 of the way into the channel from 5 to 15.
        self.assertAlmostEqual(products.median_coordinate(np.array([4, 1, 1], dtype=np.float32), coords, 10), 12.5)
        # A symmetric spectrum has its median at its center.
        self.assertAlmostEqual(products.median_coordinate(np.ones(4, dtype=np.float32), np.arange(4.0), 1), 1.5)
        # The example of CARTAvis/carta-backend#1740 on a decreasing axis.
        values = np.array([1, 3, 1, 1], dtype=np.float32)
        self.assertAlmostEqual(products.median_coordinate(values, -np.arange(4.0), -1), -(0.5 + 2 / 3))

    def test_dispersion_of_one_nonzero_value_is_masked(self):
        coords = np.array([10.0, 20.0, 30.0])
        moments = products.spectrum_moments(np.array([0, 3, 0], dtype=np.float32), np.ones(3, bool), coords, 10)
        self.assertEqual(moments[2], 20)
        self.assertTrue(np.isnan(moments[3]))


class CutTest(unittest.TestCase):
    def test_line_centers_run_from_the_second_point(self):
        centers = products.line_centers([{"x": 10, "y": 5}, {"x": 14, "y": 5}])
        self.assertEqual([tuple(center) for center, _ in centers], [(14, 5), (13, 5), (12, 5), (11, 5), (10, 5)])
        self.assertEqual(centers[0][1], 180)

    def test_polyline_skips_the_repeated_vertex(self):
        centers = products.polyline_centers([{"x": 0, "y": 0}, {"x": 2, "y": 0}, {"x": 2, "y": 2}])
        np.testing.assert_allclose([center for center, _ in centers], [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]], atol=1e-6)
        segments = products.polyline_segments([{"x": 0, "y": 0}, {"x": 2, "y": 0}, {"x": 2, "y": 2}])
        self.assertEqual(len(segments), 2)
        np.testing.assert_allclose([center for center, _ in segments[-1]], [[2, 1], [2, 2]], atol=1e-6)

    def test_axis_aligned_box_includes_its_edges(self):
        # A horizontal cut of width 2 averages three rows: the edges at one pixel are inside.
        mask = products.box_mask((5, 5), np.array([2.0, 2.0]), 180.0, 1, 2)
        self.assertEqual(np.argwhere(mask).tolist(), [[1, 2], [2, 2], [3, 2]])

    def test_rotated_box_refuses_ambiguous_pixels(self):
        with self.assertRaisesRegex(ValueError, "edge"):
            products.box_mask((9, 9), np.array([4.0, 4.0]), 45.0, 3, 2 * np.sqrt(2))
        # casacore adds pixel (217, 218), which is 0.025 pixel outside this box.
        corners = products.box_corners(np.array([217.33205, 216.5547]), -146.30994, 1, 3)
        self.assertEqual(products.left_of_box_rows(corners), [218])

    def test_cut_rows_average_finite_pixels(self):
        cube = np.array([[[1, 2, 3], [4, np.nan, 6], [7, 8, 9]], [[np.nan] * 3] * 3], dtype=np.float32)
        rows = products.cut_rows(cube, [(np.array([1.0, 1.0]), 90.0)], 3)
        self.assertEqual(rows, [[5.0], [None]])


class PreviewTest(unittest.TestCase):
    def test_block_mean_keeps_partial_blocks_and_skips_nan(self):
        plane = np.array([[1, 3, 5], [np.nan, 5, 7], [np.nan, np.nan, 9]], dtype=np.float32)
        np.testing.assert_array_equal(products.block_mean(plane, 2), [[3, 6], [np.nan, 9]])

    def test_rebin_cube_keeps_partial_channel_group_as_nan_and_propagates_nan(self):
        cube = np.array([[[1.0]], [[3.0]], [[np.nan]], [[4.0]], [[9.0]]], dtype=np.float32)
        np.testing.assert_array_equal(products.rebin_cube(cube, 1, 2), [[[2.0]], [[np.nan]], [[np.nan]]])


if __name__ == "__main__":
    unittest.main()
