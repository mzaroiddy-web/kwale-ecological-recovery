"""Tests for the CHIRPS season logic: which seasons may be published, and labels."""
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import update_indices as u  # noqa: E402


class TestVersionDiscipline:
    def test_uses_chirps_version_3_only(self):
        assert u.CHIRPS_VERSION == "3.0"
        assert "V3" in u.CHIRPS_COLLECTION
        # v2.0 must not appear anywhere in the configured source: mixing the two
        # would put a step change in the series that no weather produced.
        assert "UCSB-CHG" not in u.CHIRPS_COLLECTION

    def test_publishes_the_citation(self):
        assert "version 3" in u.CHIRPS_CITATION
        assert "10.15780/G2JQ0P" in u.CHIRPS_CITATION

    def test_uses_the_wmo_standard_normal_baseline(self):
        assert u.CHIRPS_CLIM_YEARS == (1991, 2020)

    def test_season_runs_october_to_march(self):
        assert u.CHIRPS_SEASON_START == (10, 1)
        assert u.CHIRPS_SEASON_END == (4, 1)        # exclusive


class TestCompleteSeasons:
    def test_publishes_a_season_whose_march_is_covered(self):
        complete, dropped = u.chirps_complete_seasons([2024, 2025], "2025-06-15")
        assert complete == [2024, 2025]
        assert dropped == []

    def test_withholds_a_season_whose_march_has_not_happened(self):
        complete, dropped = u.chirps_complete_seasons([2025, 2026, 2027], "2026-10-30")
        assert complete == [2025, 2026]
        assert dropped == [2027]

    def test_boundary_is_inclusive_on_31_march(self):
        # Covered exactly to 31 March: the season is complete.
        assert u.chirps_complete_seasons([2026], "2026-03-31")[0] == [2026]
        # One day short: it is not.
        assert u.chirps_complete_seasons([2026], "2026-03-30")[0] == []

    def test_withholds_everything_when_coverage_is_unknown(self):
        complete, dropped = u.chirps_complete_seasons([2024, 2025], None)
        assert complete == []
        assert dropped == [2024, 2025]


class TestRegimeLabels:
    @pytest.mark.parametrize("anom,expected", [
        (-40, "Very Dry"), (-25, "Very Dry"),
        (-24, "Dry"), (-15, "Dry"),
        (-14, "Below Normal"), (-5, "Below Normal"),
        (-4, "Near Normal"), (0, "Near Normal"), (4, "Near Normal"),
        (5, "Slightly Wet"), (9, "Slightly Wet"),
        (10, "Wet"), (24, "Wet"),
        (25, "Very Wet"), (140, "Very Wet"),
    ])
    def test_classes_are_wet_dry_only(self, anom, expected):
        assert u.classify_rainfall_regime(anom) == expected

    def test_names_no_climate_driver(self):
        # A CHIRPS total is evidence of rain, not of El Nino or a dipole: the
        # labels must not assert a cause this project never tests.
        labels = {u.classify_rainfall_regime(a) for a in range(-60, 160, 1)}
        joined = " ".join(labels)
        for banned in ("Nino", "Niño", "Nina", "Niña", "IOD", "pIOD", "ENSO"):
            assert banned not in joined
