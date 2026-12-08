"""Tests for the engine's pure logic: epoch windows and change classing.

These need no Earth Engine call. They pin the numbers the published change
layers are cut at, so a threshold cannot be edited without a test saying so.

Run:  python -m pytest engine/tests -q
"""
import inspect
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

import update_indices as u  # noqa: E402

YEARS = list(range(2000, 2027))


class TestEpochWindow:
    def test_centres_three_years_on_the_epoch(self):
        assert u.epoch_window(2015, YEARS) == [2014, 2015, 2016]
        assert u.epoch_window(2010, YEARS) == [2009, 2010, 2011]

    def test_clips_at_the_start_of_the_record(self):
        # 1999 does not exist, so the first epoch averages two years, not three.
        assert u.epoch_window(2000, YEARS) == [2000, 2001]

    def test_clips_at_the_end_of_the_record(self):
        # The forward year is missing until that season has closed.
        assert u.epoch_window(2026, YEARS) == [2025, 2026]
        assert u.epoch_window(2026, list(range(2000, 2026))) == [2025]

    def test_is_empty_when_no_year_is_in_range(self):
        assert u.epoch_window(1995, YEARS) == []
        assert u.epoch_window(2040, YEARS) == []

    def test_ignores_gaps_rather_than_inventing_years(self):
        sparse = [2014, 2016]
        assert u.epoch_window(2015, sparse) == [2014, 2016]


class TestChangeIntervals:
    def test_pairs_consecutive_epochs_and_adds_the_thesis_period(self):
        assert u.change_intervals(YEARS) == [
            (2000, 2005), (2005, 2010), (2010, 2015),
            (2015, 2020), (2020, 2025), (2013, 2026),
        ]

    def test_drops_epochs_with_no_imagery(self):
        # Only 2000-2011 on record: 2015 onwards cannot be built, and neither
        # can the 2013-2026 extra.
        got = u.change_intervals(list(range(2000, 2012)))
        assert got == [(2000, 2005), (2005, 2010)]

    def test_never_duplicates_an_interval_already_present(self):
        epochs = u.CHANGE_EPOCHS
        intervals = u.change_intervals(YEARS)
        assert len(intervals) == len(set(intervals))
        assert len(intervals) == len(epochs) - 1 + len(u.CHANGE_EXTRA_INTERVALS)


class TestChangeClassing:
    @pytest.mark.parametrize("index", ["NDVI", "SAVI"])
    @pytest.mark.parametrize("delta,expected", [
        (-0.40, 0), (-0.15, 0),            # strong loss, boundary included
        (-0.149, 1), (-0.05, 1),           # loss, boundary included
        (-0.049, 2), (0.0, 2), (0.049, 2), # stable
        (0.05, 3), (0.149, 3),             # gain
        (0.15, 4), (0.40, 4),              # strong gain
    ])
    def test_vegetation_thresholds(self, index, delta, expected):
        assert u.change_class_of(delta, index) == expected

    @pytest.mark.parametrize("delta,expected", [
        (-6.0, 4), (-3.0, 4),              # strong cooling is a strong gain
        (-2.9, 3), (-1.0, 3),              # cooling is a gain
        (-0.9, 2), (0.0, 2), (0.9, 2),     # stable
        (1.0, 1), (2.9, 1),                # warming is a loss
        (3.0, 0), (6.0, 0),                # strong warming is a strong loss
    ])
    def test_warming_counts_as_loss_for_lst(self, delta, expected):
        assert u.change_class_of(delta, "LST") == expected

    def test_lst_is_the_only_inverted_index(self):
        assert u.CHANGE_INVERTED == {"NDVI": False, "SAVI": False, "LST": True}

    def test_thresholds_are_the_documented_ones(self):
        assert u.CHANGE_THRESHOLDS["NDVI"] == (0.05, 0.15)
        assert u.CHANGE_THRESHOLDS["SAVI"] == (0.05, 0.15)
        assert u.CHANGE_THRESHOLDS["LST"] == (1.0, 3.0)

    def test_passes_through_a_missing_delta(self):
        assert u.change_class_of(None, "NDVI") is None

    def test_declares_five_classes_worst_to_best(self):
        codes = [c for c, _k, _l in u.CHANGE_CLASSES]
        keys = [k for _c, k, _l in u.CHANGE_CLASSES]
        assert codes == [0, 1, 2, 3, 4]
        assert keys == ["strong_loss", "loss", "stable", "gain", "strong_gain"]

    def test_every_index_has_a_five_colour_diverging_palette(self):
        for index in u.INDICES:
            assert len(u.change_palette(index)) == 5
        # Temperature gets the blue-red ramp, vegetation the brown-green one.
        assert u.change_palette("LST") != u.change_palette("NDVI")


class TestChangeTargets:
    def test_full_mode_rebuilds_every_index_and_interval(self, tmp_path, monkeypatch):
        monkeypatch.setattr(u, "OUT", str(tmp_path))
        targets = u.change_targets("full", YEARS, 2026)
        assert len(targets) == len(u.change_intervals(YEARS)) * len(u.INDICES)

    def test_incremental_rebuilds_only_intervals_touching_the_new_year(self, tmp_path, monkeypatch):
        monkeypatch.setattr(u, "OUT", str(tmp_path))
        # Pre-create every layer, so nothing is rebuilt merely for being missing.
        for index in u.INDICES:
            folder = tmp_path / u.CHANGE_DIR / index
            folder.mkdir(parents=True, exist_ok=True)
            for a, b in u.change_intervals(YEARS):
                (folder / f"{a}_{b}.geojson").write_text("{}", encoding="utf-8")

        targets = u.change_targets("incremental", YEARS, 2026)
        pairs = sorted({(a, b) for _i, a, b in targets})
        # 2026 sits in the windows of epoch 2025 and epoch 2026 only.
        assert pairs == [(2013, 2026), (2020, 2025)]

    def test_incremental_backfills_a_missing_layer(self, tmp_path, monkeypatch):
        monkeypatch.setattr(u, "OUT", str(tmp_path))
        targets = u.change_targets("incremental", YEARS, 2026)
        # Nothing on disk, so every interval is a target even though only the
        # newest epochs moved.
        assert len(targets) == len(u.change_intervals(YEARS)) * len(u.INDICES)


# ---------------------------------------------------------------------------
# palette orientation


def test_change_palettes_are_indexed_by_class_code():
    """Entry 0 is strong loss and entry 4 strong gain, for every index."""
    for index in ("NDVI", "SAVI", "LST"):
        palette = u.change_palette(index)
        assert len(palette) == len(u.CHANGE_CLASSES)


def test_lst_change_palette_paints_warming_red():
    """Loss is warming for LST, so the red end must sit at the loss end.

    The palette is indexed by class code, so an honest blue-to-red listing
    would put blue on class 0 and colour the strongest warming as if it were
    the strongest cooling.
    """
    palette = u.change_palette("LST")
    strong_loss, _, _ = u.CHANGE_CLASSES[0]
    strong_gain = u.CHANGE_CLASSES[-1][0]
    assert palette[strong_loss] == "B2182B"      # red: hottest
    assert palette[strong_gain] == "2166AC"      # blue: coolest
    assert palette[2] == "F5F5F5"                # stable stays neutral


def test_vegetation_change_palette_paints_loss_brown():
    palette = u.change_palette("NDVI")
    assert palette[0] == "8C510A"                # bare ground brown
    assert palette[4] == "276419"                # dense vegetation green
    assert u.change_palette("SAVI") == palette


class TestMeanDeltaRead:
    """The null-mean-delta bug: reduceRegions names outputs <band>_<output>."""

    def test_reads_the_key_reduce_regions_actually_writes(self):
        props = {"zone_id": "south_dune", "delta_mean": 0.0421, "c_hist": {"2": 10.0}}
        assert u.read_mean_delta(props) == pytest.approx(0.0421)

    def test_passes_through_a_genuine_null(self):
        # A zone with no valid pixels in the interval has no mean. That is data,
        # not a fault, and must not raise.
        props = {"zone_id": "north_dune", "delta_mean": None}
        assert u.read_mean_delta(props) is None

    def test_raises_when_the_key_is_absent(self):
        # What the bug looked like: delta_delta present, delta_mean never
        # written, and .get() quietly reporting None for every zone.
        props = {"zone_id": "south_dune", "delta_delta": 0.0421}
        with pytest.raises(KeyError, match="delta_mean"):
            u.read_mean_delta(props)

    def test_the_mean_reducer_output_is_not_renamed(self):
        # Renaming it is what broke the read, so pin the source text: the
        # reducer and the key have to agree and nothing else checks that.
        source = inspect.getsource(u.change_zone_stats)
        assert 'ee.Reducer.mean()' in source
        assert 'setOutputs(["delta"])' not in source
