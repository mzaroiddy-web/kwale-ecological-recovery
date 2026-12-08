"""Tests for the valid-pixel floor and the coverage-ceiling diagnostic."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import update_indices as u  # noqa: E402
import validation as v  # noqa: E402


class TestValidFloor:
    def test_withholds_the_central_dune_2001_case(self):
        # The real figure: 9 valid pixels of 1,666, published as 20.12 C against
        # 30-42 C in every other year for that zone.
        assert u.below_valid_floor(20.12, 9, 1666) is True

    def test_keeps_a_merely_low_quality_year(self):
        # 30% valid is below the 70% flagging threshold but well above the floor:
        # flagged, shown, never dropped.
        assert u.below_valid_floor(42.46, 500, 1666) is False

    def test_keeps_a_good_year(self):
        assert u.below_valid_floor(0.52, 1666, 1666) is False

    def test_boundary_sits_at_the_floor(self):
        total = 1000
        at = int(u.MIN_VALID_FRACTION * total)
        assert u.below_valid_floor(0.5, at, total) is False
        assert u.below_valid_floor(0.5, at - 1, total) is True

    def test_an_absent_mean_is_not_a_floor_breach(self):
        assert u.below_valid_floor(None, 0, 1666) is False

    def test_a_zone_with_no_pixels_is_not_a_floor_breach(self):
        assert u.below_valid_floor(0.5, 0, 0) is False

    def test_floor_is_below_the_flagging_threshold(self):
        # The floor must never swallow the flag-but-keep band, which is the
        # documented method.
        assert u.MIN_VALID_FRACTION < u.LOW_QUALITY


class TestCoverageCeiling:
    def test_flags_an_index_that_never_covers_the_zone(self):
        rows = []
        for year in range(2000, 2010):
            rows.append({"zoneId": "cd", "index": "NDVI", "year": year,
                         "validPixels": 1666, "totalPixels": 1666, "mean": 0.5})
            # Thermal never exceeds 40%: a hole in the source data, not cloud.
            rows.append({"zoneId": "cd", "index": "LST", "year": year,
                         "validPixels": 650, "totalPixels": 1666, "mean": 40.0})
        got = v.coverage_ceiling(rows, ("NDVI", "LST"))
        assert got["cd"]["NDVI"] == 100.0
        assert got["cd"]["LST"] < 45
        assert got["cd"]["structuralGap"] == ["LST"]

    def test_does_not_flag_a_merely_cloudy_zone(self):
        # Low in most years but reaching full coverage once: that is weather.
        rows = [{"zoneId": "z", "index": "LST", "year": y,
                 "validPixels": 200 if y != 2005 else 1000,
                 "totalPixels": 1000, "mean": 35.0} for y in range(2000, 2010)]
        rows += [{"zoneId": "z", "index": "NDVI", "year": y,
                  "validPixels": 1000, "totalPixels": 1000, "mean": 0.5}
                 for y in range(2000, 2010)]
        got = v.coverage_ceiling(rows, ("NDVI", "LST"))
        assert got["z"]["LST"] == 100.0
        assert got["z"]["structuralGap"] == []

    def test_takes_the_best_year_not_the_mean(self):
        rows = [{"zoneId": "z", "index": "NDVI", "year": 2000,
                 "validPixels": 10, "totalPixels": 100, "mean": 0.4},
                {"zoneId": "z", "index": "NDVI", "year": 2001,
                 "validPixels": 90, "totalPixels": 100, "mean": 0.4}]
        got = v.coverage_ceiling(rows, ("NDVI",))
        assert got["z"]["NDVI"] == 90.0

    def test_ignores_zone_years_with_no_pixels(self):
        rows = [{"zoneId": "z", "index": "NDVI", "year": 2000,
                 "validPixels": 0, "totalPixels": 0, "mean": None},
                {"zoneId": "z", "index": "NDVI", "year": 2001,
                 "validPixels": 50, "totalPixels": 100, "mean": 0.4}]
        got = v.coverage_ceiling(rows, ("NDVI",))
        assert got["z"]["NDVI"] == 50.0
