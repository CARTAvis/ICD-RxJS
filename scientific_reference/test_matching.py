import unittest

import numpy as np
from astropy.wcs import WCS
from astropy.wcs.utils import pixel_to_pixel

from matching import channels, grid, rectangle


class MatchingTest(unittest.TestCase):
    def setUp(self):
        self.source = WCS(grid(False).header)
        self.target = WCS(grid(True).header)

    def test_reference_pixel_and_rotation(self):
        source, target = self.source.celestial, self.target.celestial
        np.testing.assert_allclose(pixel_to_pixel(source, target, 7, 7), [5, 8], atol=1e-7)
        # Four source pixels along x become five pixels rotated by -30 degrees.
        np.testing.assert_allclose(pixel_to_pixel(source, target, 11, 7),
                                   [5 + 5*np.sqrt(3)/2, 8 - 2.5], atol=1e-7)

    def test_inclusive_boundary_and_clipped_area(self):
        source, target = self.source.celestial, self.target.celestial
        expected = np.zeros((16, 16), dtype=bool)
        expected[4:11, 1:8] = True
        np.testing.assert_equal(rectangle(source, source, (4, 7), (6, 6)), expected)
        clipped = rectangle(source, target, (4, 7), (6, 6))
        self.assertTrue(clipped[:, 0].any())
        self.assertEqual(clipped.sum(), 48)
        self.assertLess(clipped.sum(), rectangle(source, target, (7, 7), (6, 6)).sum())

    def test_frame_and_velocity_conventions(self):
        pixels, ratio = channels(self.source, self.target)
        # The LSRK correction toward this phase centre is about 7.89 km/s.
        self.assertAlmostEqual((ratio - 1) * 299792.458, 7.89, places=2)
        self.assertTrue(np.all(np.diff(pixels) < 0))
        np.testing.assert_equal(np.rint(pixels), [7, 6, 5, 3, 2, 1, 0])
