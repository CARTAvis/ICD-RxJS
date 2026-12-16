import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from astropy.wcs import WCS

from exports import (CROP_CENTER, CROP_SIZE, channel_stride_reference, crop_reference, crop_slices, flux_jy,
                     inputs, references, region_reference, skew_reference)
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
            if file == "export-ref-skew.fits":
                continue
            result = region_reference(file, WCS(hdus[0].header).celestial)
            rotated = file == "export-ref-cube.fits"
            self.assertAlmostEqual(result["angle"], 53 if rotated else 23, delta=0.001)
            np.testing.assert_allclose(result["arcsec"], [8, 4] if rotated else [12, 6])

    def test_selection_and_beams(self):
        cube = inputs()["export-ref-cube.fits"]
        result = crop_reference(cube, [1, 3, 1], [1, 2, 1], False)
        self.assertEqual(result["shape"], [9, 7, 3, 2])
        self.assertEqual(result["stokesCodes"], [2, 3])
        self.assertEqual(result["frequenciesHz"], [1418750000, 1417500000, 1416250000])
        self.assertAlmostEqual(result["pixelAreaArcsec2"], 4)
        last = result["planes"][-1]
        self.assertEqual(last["values"][0], 2652)
        self.assertIsNone(last["values"][11])
        self.assertEqual((last["majorAxis"], last["minorAxis"], last["pa"]), (17, 10, -8))

    def test_crop_follows_centre_and_size(self):
        self.assertEqual(crop_slices(CROP_CENTER, CROP_SIZE), (slice(3, 10), slice(4, 13)))
        self.assertEqual(crop_slices({"x": 8.5, "y": 6}, {"x": 3, "y": 1}), (slice(6, 7), slice(7, 11)))

    def test_dropped_and_kept_axes(self):
        cube = inputs()["export-ref-cube.fits"]
        # One channel and two Stokes drop FREQ, not the last axis.
        stokes = crop_reference(cube, [2, 2, 1], [1, 2, 1], False)
        self.assertEqual(stokes["axes"], ["RA---TAN", "DEC--TAN", "STOKES"])
        self.assertEqual(stokes["shape"], [9, 7, 2])
        self.assertEqual((stokes["frequenciesHz"], stokes["stokesCodes"]), ([], [2, 3]))
        flat = crop_reference(cube, [2, 2, 1], [2, 2, 1], False)
        self.assertEqual((flat["axes"], flat["frequenciesHz"], flat["stokesCodes"]),
                         (["RA---TAN", "DEC--TAN"], [], []))
        kept = crop_reference(cube, [2, 2, 1], [1, 1, 1], True)
        self.assertEqual(kept["shape"], [9, 7, 1, 1])
        self.assertEqual((kept["frequenciesHz"], kept["stokesCodes"]), ([1417500000], [2]))

    def test_strides(self):
        cube = inputs()["export-ref-cube.fits"]
        result = crop_reference(cube, [1, 3, 1], [0, 2, 2], False)
        self.assertEqual(result["stokesCodes"], [1, 3])
        self.assertEqual(result["planes"][-1]["values"][0], 2000 + 600 + 16 * 3 + 4)
        stride = channel_stride_reference(cube, [1, 3, 2], [1, 1, 1])
        self.assertEqual(stride["frequenciesHz"], [1418750000, 1416250000])
        self.assertEqual(len(stride["unstridedFrequenciesHz"]), 3)

    def test_sheared_pixel_area(self):
        result = skew_reference("export-ref-skew.fits", inputs()["export-ref-skew.fits"])
        # |det PC| = 1.05; the PC row lengths multiply to sqrt(1.53 * 0.82) = 1.12.
        self.assertAlmostEqual(result["pixelAreaArcsec2"], 4 * 1.05)
        self.assertAlmostEqual(result["incrementAreaArcsec2"], 4 * np.sqrt(1.53 * 0.82))
        self.assertAlmostEqual(result["incrementFluxJy"] / result["fluxJy"], np.sqrt(1.53 * 0.82) / 1.05)

    def test_one_beam_of_finite_pixels(self):
        # Two pixels each covering half a 4 x 2 arcsec Gaussian beam.
        area = np.pi / np.log(2)
        self.assertAlmostEqual(flux_jy([2, np.nan, 4], area, 4, 2), 3)
