"""Tests for the Landsat vs Sentinel-2 agreement statistics."""
import math
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import validation as v  # noqa: E402


class TestPearson:
    def test_perfect_positive(self):
        assert v.pearson([1, 2, 3, 4], [2, 4, 6, 8]) == pytest.approx(1.0)

    def test_perfect_negative(self):
        assert v.pearson([1, 2, 3, 4], [8, 6, 4, 2]) == pytest.approx(-1.0)

    def test_none_without_variance(self):
        assert v.pearson([5, 5, 5, 5], [1, 2, 3, 4]) is None

    def test_none_below_three_points(self):
        assert v.pearson([1, 2], [1, 2]) is None

    def test_agrees_with_scipy(self):
        xs = [0.31, 0.42, 0.38, 0.55, 0.61, 0.48]
        ys = [0.33, 0.45, 0.36, 0.58, 0.60, 0.51]
        from scipy import stats as sp
        assert v.pearson(xs, ys) == pytest.approx(float(sp.pearsonr(xs, ys)[0]))


class TestAgreement:
    def test_identical_sensors_give_perfect_agreement(self):
        pairs = [(0.3, 0.3), (0.4, 0.4), (0.5, 0.5), (0.6, 0.6)]
        got = v.agreement(pairs)
        assert got["r"] == pytest.approx(1.0)
        assert got["rmse"] == 0.0
        assert got["meanBias"] == 0.0
        assert got["n"] == 4

    def test_detects_a_pure_systematic_offset(self):
        # Sentinel-2 reads 0.05 higher everywhere: perfect correlation, bias
        # equal to RMSE, and no scatter once the offset is removed.
        pairs = [(0.3, 0.35), (0.4, 0.45), (0.5, 0.55), (0.6, 0.65)]
        got = v.agreement(pairs)
        assert got["r"] == pytest.approx(1.0)
        assert got["meanBias"] == pytest.approx(0.05)
        assert got["rmse"] == pytest.approx(0.05)
        assert got["sdDiff"] == pytest.approx(0.0, abs=1e-9)

    def test_distinguishes_scatter_from_bias(self):
        # Symmetric errors: RMSE is large, bias is zero.
        pairs = [(0.4, 0.45), (0.4, 0.35), (0.5, 0.55), (0.5, 0.45)]
        got = v.agreement(pairs)
        assert got["meanBias"] == pytest.approx(0.0)
        assert got["rmse"] == pytest.approx(0.05)
        assert got["sdDiff"] == pytest.approx(0.05)

    def test_bias_is_sentinel_minus_landsat(self):
        # Sentinel-2 lower than Landsat must give a negative bias.
        got = v.agreement([(0.5, 0.4), (0.6, 0.5)])
        assert got["meanBias"] < 0

    def test_drops_pairs_missing_either_sensor(self):
        pairs = [(0.3, 0.3), (0.4, None), (None, 0.5), (0.6, 0.6), (0.5, float("nan"))]
        assert v.agreement(pairs)["n"] == 2

    def test_reports_rather_than_crashes_with_no_overlap(self):
        got = v.agreement([])
        assert got["n"] == 0
        assert got["r"] is None
        assert "no year where both sensors" in got["note"]


class TestBuildValidation:
    def _rows(self):
        rows = []
        for zone in ("central_dune", "gongoni_forest"):
            for year in range(2015, 2027):
                for index in ("NDVI", "SAVI"):
                    rows.append({
                        "zoneId": zone, "index": index, "year": year,
                        "mean": 0.4 + (year - 2015) * 0.01,
                        "validPixels": 900, "totalPixels": 1000, "nScenes": 4,
                    })
        return rows

    def _s2(self):
        out = []
        for zone in ("central_dune", "gongoni_forest"):
            for year in range(2018, 2027):
                for index in ("NDVI", "SAVI"):
                    out.append({"zoneId": zone, "index": index, "year": year,
                                "mean": 0.4 + (year - 2015) * 0.01 + 0.02})
        return out

    def test_only_compares_years_sentinel_2_covers(self):
        payload = v.build_validation(self._rows(), self._s2(), ("NDVI", "SAVI"),
                                     ["central_dune", "gongoni_forest"], 0.7)
        per_zone = payload["perIndex"]["NDVI"]["perZone"]["central_dune"]
        # 2018-2026 inclusive, never the 2015-2017 Landsat-only years.
        assert per_zone["years"] == [2018, 2026]
        assert per_zone["n"] == 9

    def test_reports_per_zone_and_overall(self):
        payload = v.build_validation(self._rows(), self._s2(), ("NDVI", "SAVI"),
                                     ["central_dune", "gongoni_forest"], 0.7)
        for index in ("NDVI", "SAVI"):
            block = payload["perIndex"][index]
            assert set(block["perZone"]) == {"central_dune", "gongoni_forest"}
            for zid in block["perZone"]:
                for key in ("r", "rmse", "meanBias", "n"):
                    assert block["perZone"][zid][key] is not None
            assert block["overall"]["n"] == 18

    def test_recovers_the_known_offset(self):
        payload = v.build_validation(self._rows(), self._s2(), ("NDVI",),
                                     ["central_dune"], 0.7)
        overall = payload["perIndex"]["NDVI"]["overall"]
        assert overall["meanBias"] == pytest.approx(0.02, abs=1e-6)
        assert overall["r"] == pytest.approx(1.0)

    def test_says_plainly_that_this_is_not_ground_truth(self):
        payload = v.build_validation(self._rows(), self._s2(), ("NDVI",),
                                     ["central_dune"], 0.7)
        assert "not ground truth" in payload["note"]
        assert "not a classification accuracy assessment" in payload["note"]

    def test_handles_sentinel_2_being_absent_entirely(self):
        payload = v.build_validation(self._rows(), [], ("NDVI",), ["central_dune"], 0.7)
        assert payload["perIndex"]["NDVI"]["overall"]["n"] == 0


class TestDataQuality:
    def test_reports_scenes_and_valid_pixel_share_per_year(self):
        rows = [{"zoneId": "a", "index": "NDVI", "year": 2020, "mean": 0.5,
                 "validPixels": 800, "totalPixels": 1000, "nScenes": 5}]
        got = v.data_quality(rows, ("NDVI",), 0.7)
        assert got["rows"][0]["year"] == 2020
        assert got["rows"][0]["scenes"] == 5
        assert got["rows"][0]["validPixelPct"] == pytest.approx(80.0)
        assert got["rows"][0]["lowQuality"] is False

    def test_flags_a_thin_year_without_dropping_it(self):
        rows = [{"zoneId": "a", "index": "NDVI", "year": 2008, "mean": 0.5,
                 "validPixels": 300, "totalPixels": 1000, "nScenes": 1}]
        got = v.data_quality(rows, ("NDVI",), 0.7)
        assert got["rows"][0]["lowQuality"] is True
        assert got["rows"][0]["lowQualityZones"] == ["a"]
        assert len(got["rows"]) == 1          # flagged, still present

    def test_lists_every_year_in_order(self):
        rows = [{"zoneId": "a", "index": "NDVI", "year": y, "mean": 0.5,
                 "validPixels": 900, "totalPixels": 1000, "nScenes": 3}
                for y in (2020, 2001, 2010)]
        got = v.data_quality(rows, ("NDVI",), 0.7)
        assert [r["year"] for r in got["rows"]] == [2001, 2010, 2020]
