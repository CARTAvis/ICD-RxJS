import math
import unittest

from fixture_checks import first_difference


class FixtureChecksTest(unittest.TestCase):
    def test_derived_values_allow_last_digit_rounding(self):
        calculated = {"rows": [[0.0022, None]], "frequenciesHz": [86750000000.0]}
        committed = {"rows": [[0.002200000001, None]], "frequenciesHz": [86750000000.00002]}
        self.assertIsNone(first_difference(committed, calculated, {"rows", "frequenciesHz"}))

    def test_solver_rounding_only_applies_to_selected_fields(self):
        computed = [{"fit": [1.0, 0.0], "input": 1.0}]
        stored = [{"fit": [1.000000001, 1e-11], "input": 1.0}]
        tolerance = (1e-8, 1e-10)
        self.assertIsNotNone(first_difference(stored, computed, {"fit"}))
        self.assertIsNone(first_difference(stored, computed, {"fit"}, tolerance=tolerance))
        stored[0]["input"] += 1e-11
        self.assertIsNotNone(first_difference(stored, computed, {"fit"}, tolerance=tolerance))

    def test_derived_value_mismatch_reports_index(self):
        self.assertEqual(
            first_difference({"rows": [[0, 4.0]]}, {"rows": [[0, 3.0]]}, {"rows"}),
            "rows[0][1]: committed 4.0, calculated 3.0",
        )

    def test_counts_masks_and_raw_pixels_compare_exactly(self):
        self.assertIsNotNone(first_difference({"bins": [4]}, {"bins": [3]}, {"mean"}))
        self.assertIsNotNone(first_difference({"rows": [0]}, {"rows": [None]}, {"rows"}))
        self.assertIsNotNone(first_difference({"planes": [math.nextafter(1.0, 2)]}, {"planes": [1.0]}))
        self.assertIsNotNone(first_difference({"source": {"hdu": False}}, {"source": {"hdu": 0}}))

    def test_reports_extra_fields_and_array_lengths(self):
        self.assertEqual(first_difference({"source": {}, "extra": 4}, {"source": {}}), "fixture.extra: unexpected field")
        self.assertEqual(first_difference({"bins": [1, 2]}, {"bins": [1]}), "bins: committed length 2, calculated length 1")

    def test_pv_angular_separation_rounding_across_platforms(self):
        mac = {"offsetsArcsec": [-4.000000489315195]}
        linux = {"offsetsArcsec": [-4.00000048932092]}
        fields = {"offsetsArcsec"}
        self.assertIsNone(first_difference(mac, linux, fields))
        self.assertIsNotNone(first_difference(mac, {"offsetsArcsec": [-4.00000049]}, fields))
        self.assertIsNotNone(first_difference({"rows": [0.0]}, {"rows": [6e-12]}, {"rows"}))
