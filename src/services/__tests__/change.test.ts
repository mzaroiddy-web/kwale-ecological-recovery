/**
 * The change helpers only reshape what the engine published, so these tests
 * are about one thing: that the reshaping never changes which direction is bad.
 */
import { describe, expect, it } from 'vitest';
import {
  changeClassLabels,
  changeIntervals,
  changeInverted,
  changeKey,
  changeKeyLabels,
  changeLayerAvailable,
  changeLegendOrder,
  changeSurfaceClasses,
  collapseClassPct,
} from '../change';
import type { ChangeMeta } from '../IndexService';

/** Shaped exactly as engine/update_indices.py writes meta.change. */
const META: ChangeMeta = {
  urlTemplate: 'data/change_vectors/{index}/{from}_{to}.geojson',
  epochs: [2000, 2005, 2010, 2015, 2020, 2025],
  epochHalfWidth: 1,
  epochWindows: { '2000': [2000, 2001], '2015': [2014, 2015, 2016] },
  intervals: [
    { from: 2000, to: 2005 },
    { from: 2005, to: 2010 },
    { from: 2013, to: 2026 },
  ],
  extraIntervals: [{ from: 2013, to: 2026 }],
  available: ['NDVI:2000_2005', 'NDVI:2013_2026', 'LST:2000_2005'],
  thresholds: {
    NDVI: { moderate: 0.05, strong: 0.15 },
    SAVI: { moderate: 0.05, strong: 0.15 },
    LST: { moderate: 1, strong: 3 },
  },
  inverted: { NDVI: false, SAVI: false, LST: true },
  classes: [
    { c: 0, key: 'strong_loss', label: 'Strong loss' },
    { c: 1, key: 'loss', label: 'Loss' },
    { c: 2, key: 'stable', label: 'Stable' },
    { c: 3, key: 'gain', label: 'Gain' },
    { c: 4, key: 'strong_gain', label: 'Strong gain' },
  ],
  palettes: {
    NDVI: ['#8C510A', '#D8B365', '#F5F5F5', '#7FBC41', '#276419'],
    SAVI: ['#8C510A', '#D8B365', '#F5F5F5', '#7FBC41', '#276419'],
    LST: ['#B2182B', '#EF8A62', '#F5F5F5', '#67A9CF', '#2166AC'],
  },
  statsFile: 'data/change_stats.json',
};

describe('changeKey', () => {
  it('matches the filename the engine writes', () => {
    expect(changeKey('NDVI', 2015, 2020)).toBe('NDVI:2015_2020');
  });
});

describe('changeLayerAvailable', () => {
  it('is true only for a layer the engine recorded', () => {
    expect(changeLayerAvailable(META, 'NDVI', 2000, 2005)).toBe(true);
    expect(changeLayerAvailable(META, 'SAVI', 2000, 2005)).toBe(false);
    expect(changeLayerAvailable(META, 'NDVI', 2005, 2010)).toBe(false);
  });

  it('is false when there is no change metadata at all', () => {
    expect(changeLayerAvailable(undefined, 'NDVI', 2000, 2005)).toBe(false);
  });

  it('falls back to trying the fetch when the run recorded no list', () => {
    // An empty list means "did not say", not "wrote nothing": refusing to try
    // would hide layers that are sitting on disk.
    const quiet: ChangeMeta = { ...META, available: [] };
    expect(changeLayerAvailable(quiet, 'SAVI', 2005, 2010)).toBe(true);
  });
});

describe('changeIntervals', () => {
  it('offers only intervals that exist for that index', () => {
    expect(changeIntervals(META, 'NDVI')).toEqual([
      { from: 2000, to: 2005 },
      { from: 2013, to: 2026 },
    ]);
    expect(changeIntervals(META, 'LST')).toEqual([{ from: 2000, to: 2005 }]);
    expect(changeIntervals(META, 'SAVI')).toEqual([]);
  });

  it('is empty without metadata', () => {
    expect(changeIntervals(undefined, 'NDVI')).toEqual([]);
  });

  it('sorts oldest first', () => {
    const shuffled: ChangeMeta = {
      ...META,
      intervals: [
        { from: 2013, to: 2026 },
        { from: 2000, to: 2005 },
      ],
    };
    expect(changeIntervals(shuffled, 'NDVI').map((i) => i.from)).toEqual([2000, 2013]);
  });
});

describe('changeInverted', () => {
  it('reports LST as inverted and vegetation as not', () => {
    expect(changeInverted(META, 'LST')).toBe(true);
    expect(changeInverted(META, 'NDVI')).toBe(false);
    expect(changeInverted(undefined, 'LST')).toBe(false);
  });
});

describe('changeSurfaceClasses', () => {
  it('maps every class code to the engine palette entry of the same code', () => {
    const classes = changeSurfaceClasses(META, 'NDVI');
    expect(classes.map((c) => c.c)).toEqual([0, 1, 2, 3, 4]);
    expect(classes.map((c) => c.color)).toEqual(META.palettes.NDVI);
  });

  it('puts vegetation loss at negative NDVI deltas', () => {
    const byCode = new Map(changeSurfaceClasses(META, 'NDVI').map((c) => [c.c, c]));
    expect(byCode.get(0)!.max).toBeCloseTo(-0.15);
    expect(byCode.get(0)!.min).toBe(Number.NEGATIVE_INFINITY);
    expect(byCode.get(1)!.min).toBeCloseTo(-0.15);
    expect(byCode.get(1)!.max).toBeCloseTo(-0.05);
    expect(byCode.get(2)!.min).toBeCloseTo(-0.05);
    expect(byCode.get(2)!.max).toBeCloseTo(0.05);
    expect(byCode.get(4)!.min).toBeCloseTo(0.15);
    expect(byCode.get(4)!.max).toBe(Number.POSITIVE_INFINITY);
  });

  it('puts thermal loss at POSITIVE LST deltas, because warming is the damage', () => {
    // This is the whole reason the bounds are un-flipped: a reader seeing
    // "strong loss" next to -3 C would read the legend backwards.
    const byCode = new Map(changeSurfaceClasses(META, 'LST').map((c) => [c.c, c]));
    expect(byCode.get(0)!.min).toBeCloseTo(3);
    expect(byCode.get(0)!.max).toBe(Number.POSITIVE_INFINITY);
    expect(byCode.get(0)!.color).toBe('#B2182B'); // red
    expect(byCode.get(4)!.min).toBe(Number.NEGATIVE_INFINITY);
    expect(byCode.get(4)!.max).toBeCloseTo(-3);
    expect(byCode.get(4)!.color).toBe('#2166AC'); // blue
    expect(byCode.get(2)!.min).toBeCloseTo(-1);
    expect(byCode.get(2)!.max).toBeCloseTo(1);
  });

  it('returns nothing when the engine published no palette for the index', () => {
    const noPalette: ChangeMeta = { ...META, palettes: {} };
    expect(changeSurfaceClasses(noPalette, 'NDVI')).toEqual([]);
    expect(changeSurfaceClasses(undefined, 'NDVI')).toEqual([]);
  });
});

describe('labels and order', () => {
  it('orders the legend worst to best', () => {
    expect(changeLegendOrder(META)).toEqual([0, 1, 2, 3, 4]);
  });

  it('takes the wording from the engine, not from the app', () => {
    expect(changeClassLabels(META)[0]).toBe('Strong loss');
    expect(changeKeyLabels(META).strong_gain).toBe('Strong gain');
  });

  it('is empty without metadata', () => {
    expect(changeLegendOrder(undefined)).toEqual([]);
    expect(changeClassLabels(undefined)).toEqual({});
  });
});

describe('collapseClassPct', () => {
  it('sums the two loss classes and the two gain classes', () => {
    const got = collapseClassPct({
      strong_loss: 10,
      loss: 15,
      stable: 50,
      gain: 20,
      strong_gain: 5,
    });
    expect(got).toEqual({ loss: 25, stable: 50, gain: 25 });
  });

  it('keeps null distinct from zero', () => {
    // A zone with no valid pixels has no shares. Reporting 0 % loss there
    // would read as "nothing got worse", which is not what the data says.
    expect(collapseClassPct({
      strong_loss: null,
      loss: null,
      stable: null,
      gain: null,
      strong_gain: null,
    })).toEqual({ loss: null, stable: null, gain: null });
    expect(collapseClassPct(undefined)).toEqual({ loss: null, stable: null, gain: null });
  });

  it('adds up the classes it does have', () => {
    expect(collapseClassPct({ strong_loss: 4, loss: null, stable: 96 })).toEqual({
      loss: 4,
      stable: 96,
      gain: null,
    });
  });

  it('ignores non-finite values rather than propagating NaN', () => {
    expect(collapseClassPct({ loss: Number.NaN, strong_loss: 3 }).loss).toBe(3);
  });
});
