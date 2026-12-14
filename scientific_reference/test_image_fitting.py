import unittest

import numpy as np
from scipy.stats import median_abs_deviation

from image_fitting import SOURCES, component, fit, model, synthetic_image


class ImageFittingTest(unittest.TestCase):
    def test_half_maxima_and_beam_area(self):
        # At PA zero the major axis points up. A beam-sized source has flux equal to its peak.
        p = np.array([10., 10., 6., 8., 4., 0., 1.])
        self.assertAlmostEqual(model(p)[14, 10], 4)
        self.assertAlmostEqual(model(p)[10, 12], 4)
        p[5] = 90
        self.assertAlmostEqual(model(p)[10, 14], 4)
        self.assertEqual(component([10, 10, 6, 3, 2, 0])["flux"], 6)

    def test_sources_and_background_uncertainty(self):
        for sources in SOURCES.values():
            image = synthetic_image(sources).data.astype(float)
            valid = np.isfinite(image)
            self.assertEqual(valid.sum(), 1020)
            result = fit(image, sources)
            values = []
            for truth, fitted in zip(sources, result["fit"], strict=True):
                row = [fitted[k] for k in ("x", "y", "amp", "major", "minor", "pa")]
                np.testing.assert_array_less(np.abs(np.subtract(row, truth)), [.02, .02, .02, .02, .02, .2])
                values.extend(row)
            # Cross-check the covariance by projecting the constant column off the
            # source derivatives, computed independently with central differences.
            p = np.array([*values, result["offset"]])
            design = np.column_stack([(model(p+h)-model(p-h))[valid] / 2e-5
                                      for h in np.eye(len(p))[:-1] * 1e-5])
            ones = np.ones(valid.sum())
            projected = ones - design @ np.linalg.lstsq(design, ones, rcond=None)[0]
            noise = median_abs_deviation(image[valid], scale="normal")
            self.assertAlmostEqual(result["offsetError"], noise / np.linalg.norm(projected), places=10)
