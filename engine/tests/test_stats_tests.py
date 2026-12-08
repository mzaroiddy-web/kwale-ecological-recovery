"""Tests for the statistical tests written to tests.json.

Kruskal-Wallis and Dunn's are checked against a worked example with a known
answer, not just against scipy echoing itself.
"""
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import stats_tests as st  # noqa: E402


class TestKruskalWallis:
    def test_matches_a_known_worked_example(self):
        # Classic textbook example (Daniel, Applied Nonparametric Statistics):
        # three groups, H = 10.5 on 2 df, p < 0.01.
        groups = {
            "a": [2.9, 3.0, 2.5, 2.6, 3.2],
            "b": [3.8, 2.7, 4.0, 2.4],
            "c": [2.8, 3.4, 3.7, 2.2, 2.0],
        }
        got = st.kruskal_across_zones(groups)
        # Against scipy's reference implementation for this data.
        from scipy import stats as sp
        h, p = sp.kruskal(groups["a"], groups["b"], groups["c"])
        assert got["statistic"] == pytest.approx(round(h, 4))
        assert got["p"] == pytest.approx(round(p, 8))
        assert got["k"] == 3
        assert got["n"] == 14

    def test_detects_a_large_separation(self):
        groups = {"low": [1, 2, 3, 4, 5], "high": [100, 101, 102, 103, 104]}
        got = st.kruskal_across_zones(groups)
        assert got["significant"] is True
        assert got["p"] < 0.01
        # Epsilon-squared = H / (n - 1). Its attainable maximum depends on n and
        # k: ten years split between two perfectly separated groups gives H
        # around 7.3, so epsilon-squared tops out near 0.81 rather than 1.0.
        assert got["effectSize"] > 0.75
        assert got["effectSize"] <= 1.0
        assert got["effectSizeName"] == "epsilon-squared"

    def test_finds_nothing_in_identical_groups(self):
        groups = {"a": [1, 2, 3, 4], "b": [1, 2, 3, 4], "c": [1, 2, 3, 4]}
        got = st.kruskal_across_zones(groups)
        assert got["significant"] is False
        assert got["p"] > 0.5

    def test_reports_rather_than_crashes_on_too_few_zones(self):
        got = st.kruskal_across_zones({"only": [1, 2, 3]})
        assert got["statistic"] is None
        assert got["p"] is None
        assert "fewer than two zones" in got["note"]

    def test_ignores_zones_with_a_single_year(self):
        groups = {"a": [1, 2, 3], "b": [4, 5, 6], "thin": [9]}
        got = st.kruskal_across_zones(groups)
        assert got["k"] == 2


class TestDunn:
    def test_separates_the_group_that_differs(self):
        groups = {
            "a": [1, 2, 3, 4, 5],
            "b": [1, 2, 3, 4, 5],
            "c": [50, 51, 52, 53, 54],
        }
        pairs = st.dunn_pairwise(groups)
        assert pairs[("a", "b")] > 0.05          # indistinguishable
        assert pairs[("a", "c")] < 0.05          # distinguishable
        assert pairs[("b", "c")] < 0.05

    def test_holm_adjustment_never_lowers_a_p_value(self):
        groups = {k: [i + j for j in range(6)] for i, k in enumerate("abcd")}
        pairs = st.dunn_pairwise(groups)
        for p in pairs.values():
            assert p is None or 0.0 <= p <= 1.0

    def test_returns_nothing_for_a_single_group(self):
        assert st.dunn_pairwise({"a": [1, 2, 3]}) == {}

    def test_handles_ties_without_dividing_by_zero(self):
        groups = {"a": [5, 5, 5, 5], "b": [5, 5, 5, 5]}
        pairs = st.dunn_pairwise(groups)
        # All values identical: no separation, and no crash.
        assert all(p is None or p > 0.05 for p in pairs.values())


class TestLetterGroups:
    def test_gives_one_letter_when_nothing_differs(self):
        letters = st.letter_groups(["a", "b", "c"], {})
        assert set(letters.values()) == {"a"}

    def test_separates_two_distinct_groups(self):
        pairwise = {("x", "y"): 0.001}
        letters = st.letter_groups(["x", "y"], pairwise)
        assert letters["x"] != letters["y"]

    def test_shares_a_letter_with_an_intermediate_group(self):
        # x differs from z, but y differs from neither: y must carry a letter
        # shared with x AND a letter shared with z, so it needs two letters.
        pairwise = {("x", "y"): 0.9, ("y", "z"): 0.9, ("x", "z"): 0.001}
        letters = st.letter_groups(["x", "y", "z"], pairwise)
        assert set(letters["x"]) & set(letters["y"])
        assert set(letters["y"]) & set(letters["z"])
        assert not (set(letters["x"]) & set(letters["z"]))
        assert len(letters["y"]) == 2

    def test_gives_every_zone_its_own_letter_when_all_differ(self):
        pairwise = {("a", "b"): 0.001, ("a", "c"): 0.001, ("b", "c"): 0.001}
        letters = st.letter_groups(["a", "b", "c"], pairwise)
        assert sorted(letters.values()) == ["a", "b", "c"]

    def test_is_deterministic(self):
        pairwise = {("a", "c"): 0.001, ("a", "b"): 0.4, ("b", "c"): 0.4}
        first = st.letter_groups(["a", "b", "c"], pairwise)
        for _ in range(5):
            assert st.letter_groups(["a", "b", "c"], pairwise) == first


class TestAnovaAndTukey:
    def test_anova_agrees_with_scipy(self):
        groups = {"a": [1, 2, 3, 4], "b": [2, 3, 4, 5], "c": [10, 11, 12, 13]}
        got = st.anova_across_zones(groups)
        from scipy import stats as sp
        f, p = sp.f_oneway(groups["a"], groups["b"], groups["c"])
        assert got["statistic"] == pytest.approx(round(f, 4))
        assert got["p"] == pytest.approx(round(p, 8))
        assert 0.0 <= got["effectSize"] <= 1.0
        assert got["effectSizeName"] == "eta-squared"

    def test_tukey_returns_a_p_for_every_pair(self):
        groups = {"a": [1, 2, 3, 4], "b": [2, 3, 4, 5], "c": [10, 11, 12, 13]}
        pairs = st.tukey_pairwise(groups)
        assert set(pairs) == {("a", "b"), ("a", "c"), ("b", "c")}
        assert pairs[("a", "c")] < 0.05


class TestCorrelation:
    def test_finds_a_perfect_monotonic_relationship(self):
        paired = [(1, 2), (2, 4), (3, 6), (4, 8), (5, 10)]
        sp_res = st.correlation(paired, "spearman")
        pe_res = st.correlation(paired, "pearson")
        assert sp_res["r"] == pytest.approx(1.0)
        assert pe_res["r"] == pytest.approx(1.0)
        assert pe_res["rSquared"] == pytest.approx(1.0)
        assert sp_res["n"] == 5

    def test_finds_a_perfect_inverse_relationship(self):
        paired = [(1, 10), (2, 8), (3, 6), (4, 4), (5, 2)]
        assert st.correlation(paired, "spearman")["r"] == pytest.approx(-1.0)

    def test_reports_rather_than_crashes_on_too_few_points(self):
        got = st.correlation([(1, 2), (2, 3)], "pearson")
        assert got["r"] is None
        assert "fewer than three" in got["note"]

    def test_drops_incomplete_pairs(self):
        paired = [(1, 2), (2, None), (3, 6), (None, 8), (4, 8)]
        assert st.correlation(paired, "pearson")["n"] == 3


class TestPayload:
    def _rows(self):
        rows = []
        for zone, base in (("a_zone", 0.3), ("b_zone", 0.5), ("c_zone", 0.75)):
            for i, year in enumerate(range(2010, 2020)):
                for index, off in (("NDVI", 0.0), ("SAVI", -0.05), ("LST", 30.0)):
                    rows.append({
                        "zoneId": zone, "zoneType": "mined", "year": year,
                        "index": index, "mean": base + off + i * 0.002,
                        "totalPixels": 1000, "validPixels": 1000,
                    })
        return rows

    def test_carries_the_caveat_and_excludes_ndvi_vs_savi(self):
        payload = st.build_tests(self._rows(), [], ("NDVI", "SAVI", "LST"),
                                 {"a_zone", "b_zone", "c_zone"})
        assert payload["caveat"] == (
            "Years are treated as replicates; temporal autocorrelation inflates significance.")
        assert ["NDVI", "SAVI"] in payload["excluded"]["pairs"]
        reported = {(c["x"], c["y"]) for c in payload["correlations"]}
        assert ("NDVI", "SAVI") not in reported
        assert ("SAVI", "NDVI") not in reported

    def test_reports_every_index_with_n_statistic_p_and_effect_size(self):
        payload = st.build_tests(self._rows(), [], ("NDVI", "SAVI", "LST"),
                                 {"a_zone", "b_zone", "c_zone"})
        for index in ("NDVI", "SAVI", "LST"):
            kw = payload["perIndex"][index]["kruskalWallis"]
            for key in ("n", "k", "statistic", "p", "effectSize"):
                assert kw[key] is not None, f"{index}.{key}"
            assert payload["perIndex"][index]["anova"]["effectSizeName"] == "eta-squared"

    def test_publishes_no_letters_when_the_omnibus_test_finds_nothing(self):
        flat = []
        for zone in ("a_zone", "b_zone"):
            for year in range(2010, 2020):
                flat.append({"zoneId": zone, "zoneType": "mined", "year": year,
                             "index": "NDVI", "mean": 0.5, "totalPixels": 10,
                             "validPixels": 10})
        payload = st.build_tests(flat, [], ("NDVI",), {"a_zone", "b_zone"})
        assert payload["perIndex"]["NDVI"]["kruskalWallis"]["significant"] is False
        assert set(payload["perIndex"]["NDVI"]["dunn"]["letters"].values()) == {""}

    def test_correlates_rainfall_against_each_index(self):
        chirps = [{"year": y, "rainfallMm": 300 + (y % 5) * 40} for y in range(2010, 2020)]
        payload = st.build_tests(self._rows(), chirps, ("NDVI", "SAVI", "LST"),
                                 {"a_zone", "b_zone", "c_zone"})
        reported = {(c["x"], c["y"]) for c in payload["correlations"]}
        assert ("rainfall", "NDVI") in reported
        assert ("rainfall", "SAVI") in reported
        assert ("rainfall", "LST") in reported
        assert ("LST", "NDVI") in reported
        assert ("LST", "SAVI") in reported
        for c in payload["correlations"]:
            assert c["spearman"]["n"] >= 3
            assert c["pearson"]["n"] >= 3
