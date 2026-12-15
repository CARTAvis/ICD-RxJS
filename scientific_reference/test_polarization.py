import unittest

import numpy as np

from polarization import percent, profiles, synthetic_cube, vectors


class PolarizationTest(unittest.TestCase):
    def setUp(self):
        self.cube = synthetic_cube().data
        self.plane = self.cube[:, 0]

    def test_region(self):
        # Asymmetric 3x2 box (y=0..1, x=0..2) so an x/y swap changes channel 0.
        result = profiles(self.cube[:, :, :2, :3])
        # Channel 1 forms a 3-4-5 triangle and a 5-12-13 triangle.
        self.assertEqual(result["Plinearz"][1], 5)
        self.assertEqual(result["Ptotalz"][1], 13)
        self.assertEqual(result["PFlinearz"][1], 25)
        self.assertEqual(result["PFtotalz"][1], 65)
        self.assertIsNone(result["PFtotalz"][3])
        self.assertAlmostEqual(result["Panglez"][2], 116.56505117707799)
        self.assertNotEqual(profiles(self.cube[:, :, :2, :3])["Qz"][0], profiles(self.cube[:, :, :3, :2])["Qz"][0])

    def test_axes_and_masks(self):
        raw = vectors(self.plane, gate="Plinear")
        self.assertEqual(raw["angle"][:4], [0, 45, 90, 135])
        self.assertEqual(raw["intensity"][15:19], [5, None, None, 4])
        fraction = vectors(self.plane, fractional=True)
        self.assertIsNone(fraction["intensity"][12])
        self.assertIsNone(fraction["angle"][15])
        self.assertEqual(vectors(self.plane, threshold=5)["intensity"][6:8], [5, None])
        self.assertEqual(vectors(self.plane, gate="Plinear", threshold=5)["intensity"][3:6:2], [None, 5])

        # Fractional Plinear threshold compares against percentages (>= 50% at row 1).
        frac_lin = vectors(self.plane, gate="Plinear", fractional=True, threshold=50)
        self.assertEqual(frac_lin["intensity"][5], 50.0)
        self.assertEqual(frac_lin["angle"][5], 26.56505117707799)
        self.assertIsNone(frac_lin["intensity"][0])  # 30% < 50%
        self.assertIsNone(frac_lin["angle"][12])  # i == 0 -> fractional NaN masks PA
        self.assertIsNone(frac_lin["angle"][15])  # i == NaN -> fractional NaN masks PA

        # Fractional Plinear without threshold still masks PA wherever fractional pi is NaN.
        frac_lin_nocut = vectors(self.plane, gate="Plinear", fractional=True)
        self.assertIsNone(frac_lin_nocut["angle"][12])
        self.assertIsNone(frac_lin_nocut["angle"][15])

    def test_debias_and_average(self):
        debiased = vectors(self.plane, errors=[1, 3])
        self.assertEqual(debiased["intensity"][0], 2)
        self.assertIsNone(debiased["intensity"][10])
        # Without I flag (gate="I" no threshold/fractional, or gate="Plinear" non-fractional),
        # negative debiased power also masks PA.
        self.assertIsNone(debiased["angle"][10])
        self.assertIsNone(vectors(self.plane, gate="Plinear", errors=[1, 3])["angle"][10])

        # Opposite vectors cancel before the norm is taken.
        planes = np.array([[[10, 10]], [[3, -3]], [[4, -4]]])
        self.assertEqual(vectors(planes, mip=2)["intensity"], [0])

        # mip=3 on a 4x5 plane covers 3x3, 3x2, 1x3, and 1x2 partial blocks;
        # mip=4 covers a full 4x4 block and a partial 4x1 SSE right-edge block.
        partial3 = vectors(self.plane, mip=3, fractional=True)
        self.assertEqual((partial3["width"], partial3["height"]), (2, 2))
        self.assertTrue(all(val is not None for val in partial3["intensity"]))
        partial4 = vectors(self.plane, mip=4, fractional=True)
        self.assertEqual((partial4["width"], partial4["height"]), (2, 1))
        self.assertTrue(all(val is not None for val in partial4["intensity"]))

    def test_percent_rejects_nonzero_over_zero(self):
        with self.assertRaises(ValueError):
            percent(np.array([1.0]), np.array([0.0]))
