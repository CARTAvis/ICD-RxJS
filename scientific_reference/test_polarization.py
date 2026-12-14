import unittest

import numpy as np

from polarization import profiles, synthetic_cube, vectors


class PolarizationTest(unittest.TestCase):
    def setUp(self):
        self.cube = synthetic_cube().data
        self.plane = self.cube[:, 0]

    def test_region(self):
        result = profiles(self.cube[:, :, :3, :3])
        # Channel 1 forms a 3-4-5 triangle and a 5-12-13 triangle.
        self.assertEqual(result["Plinearz"][1], 5)
        self.assertEqual(result["Ptotalz"][1], 13)
        self.assertEqual(result["PFlinearz"][1], 25)
        self.assertEqual(result["PFtotalz"][1], 65)
        self.assertIsNone(result["PFtotalz"][3])
        self.assertAlmostEqual(result["Panglez"][2], 116.56505117707799)

    def test_axes_and_masks(self):
        raw = vectors(self.plane, gate="Plinear")
        self.assertEqual(raw["angle"][:4], [0, 45, 90, 135])
        self.assertEqual(raw["intensity"][12:], [5, None, None, 4])
        fraction = vectors(self.plane, fractional=True)
        self.assertIsNone(fraction["intensity"][10])
        self.assertIsNone(fraction["angle"][12])
        self.assertEqual(vectors(self.plane, threshold=5)["intensity"][5:7], [5, None])
        self.assertEqual(vectors(self.plane, gate="Plinear", threshold=5)["intensity"][3:5], [None, 5])

    def test_debias_and_average(self):
        debiased = vectors(self.plane, errors=[1, 3])
        self.assertEqual(debiased["intensity"][0], 2)
        self.assertIsNone(debiased["intensity"][8])
        # Opposite vectors cancel before the norm is taken.
        planes = np.array([[[10, 10]], [[3, -3]], [[4, -4]]])
        self.assertEqual(vectors(planes, mip=2)["intensity"], [0])
