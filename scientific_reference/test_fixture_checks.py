import math
import unittest

from fixture_checks import first_difference


class FixtureChecksTest(unittest.TestCase):
    def test_derived_values_allow_last_digit_rounding(self):
        calculated = {"rows": [[0.0022, None]], "frequenciesHz": [86750000000.0]}
        committed = {"rows": [[0.002200000001, None]], "frequenciesHz": [86750000000.00002]}
        self.assertIsNone(first_difference(committed, calculated, {"rows", "frequenciesHz"}))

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
