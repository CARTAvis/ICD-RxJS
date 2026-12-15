import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from astropy.wcs import WCS

from exports import crop_reference, flux_jy, inputs, references, region_reference
from fixture_checks import first_difference, fixture_json


class ExportTests(unittest.TestCase):
    def test_fixture_round_trip(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            committed = json.loads(fixture_json(references(folder, True)))
            calculated = references(folder, False)
            self.assertIsNone(first_difference(committed, calculated))
            committed["regions"][1]["lon"] += 0.01
            self.assertIn("regions[1].lon", first_difference(committed, calculated))

    def test_world_angles(self):
        for file, hdus in inputs().items():
            result = region_reference(file, WCS(hdus[0].header).celestial)
            rotated = file == "export-ref-cube.fits"
            self.assertAlmostEqual(result["angle"], 53 if rotated else 23, delta=0.001)
            np.testing.assert_allclose(result["arcsec"], [8, 4] if rotated else [12, 6])

    def test_selection_and_beams(self):
        cube = inputs()["export-ref-cube.fits"]
        result = crop_reference(cube, slice(1, 4), slice(1, 3))
        self.assertEqual(result["shape"], [9, 7, 3, 2])
        self.assertEqual(result["stokesCodes"], [2, 3])
        self.assertEqual(result["frequenciesHz"], [1418750000, 1417500000, 1416250000])
        self.assertAlmostEqual(result["pixelAreaArcsec2"], 4)
        last = result["planes"][-1]
        self.assertEqual(last["values"][0], 2652)
        self.assertIsNone(last["values"][11])
        self.assertEqual((last["majorAxis"], last["minorAxis"], last["pa"]), (17, 10, -8))

    def test_one_beam_of_finite_pixels(self):
        # Two pixels each covering half a 4 x 2 arcsec Gaussian beam.
        area = np.pi / np.log(2)
        self.assertAlmostEqual(flux_jy([2, np.nan, 4], area, 4, 2), 3)
