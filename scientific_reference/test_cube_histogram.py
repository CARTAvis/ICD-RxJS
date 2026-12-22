import tempfile
import unittest
from pathlib import Path

import numpy as np
from astropy.io import fits

from cube_histogram import reference


class CubeHistogramTest(unittest.TestCase):
    def test_finite_values_edges_and_sample_stddev(self):
        cube = np.array([[[0, 1], [1, np.nan]], [[2, 2], [np.inf, np.nan]]], dtype=np.float32)
        with tempfile.TemporaryDirectory() as directory:
            image = Path(directory) / "tiny.fits"
            fits.PrimaryHDU(cube).writeto(image)
            histogram = reference(image)["histogram"]

        self.assertEqual(histogram["bins"], [1, 4])
        self.assertEqual(histogram["numBins"], 2)
        self.assertEqual(histogram["binWidth"], 1)
        self.assertEqual(histogram["firstBinCenter"], 0.5)
        self.assertAlmostEqual(histogram["mean"], 1.2)
        self.assertAlmostEqual(histogram["stdDev"], 0.7 ** 0.5)

    def test_bin_width_rounds_only_after_division(self):
        cube = np.array([[[0.1, 0.4, 1.0]] * 3], dtype=np.float32)
        with tempfile.TemporaryDirectory() as directory:
            image = Path(directory) / "edges.fits"
            fits.PrimaryHDU(cube).writeto(image)
            histogram = reference(image)["histogram"]
        self.assertEqual(histogram["binWidth"], float(np.float32(0.3)))
