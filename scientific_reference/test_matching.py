import unittest

import numpy as np
from astropy.wcs import WCS
from astropy.wcs.utils import pixel_to_pixel

from matching import ellipse, grid, rectangle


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

    def test_ellipse_turns_with_the_sky(self):
        source, target = self.source.celestial, self.target.celestial
        # On the source grid the long axis is vertical.
        mask = ellipse(source, source, (7, 7), (4.4, 1.9))
        self.assertTrue(mask[11, 7] and mask[7, 8])
        self.assertFalse(mask[7, 11])
        # A positive angle turns the top of the ellipse to the left.
        tilted = ellipse(source, source, (7, 7), (4.4, 1.9), 35)
        self.assertTrue(tilted[10, 5])
        self.assertFalse(tilted[10, 9])
        # On the target the source's +y axis points to the upper right, 30 degrees from vertical.
        np.testing.assert_allclose(pixel_to_pixel(source, target, 7, 11), [5 + 2.5, 8 + 5*np.sqrt(3)/2], atol=1e-7)
        turned = ellipse(source, target, (7, 7), (4.4, 1.9))
        self.assertTrue(turned[12, 7])
        self.assertFalse(turned[12, 3])

    def test_ellipse_rejects_pixel_centres_on_the_edge(self):
        source = self.source.celestial
        with self.assertRaises(ValueError):
            ellipse(source, source, (7, 7), (4, 2))
