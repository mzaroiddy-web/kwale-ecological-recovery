/**
 * Contract tests against the real public/data files.
 *
 * Three separate bugs in this project had the same shape: the engine wrote a
 * key under one name, the app read another, and the read was optional -- a
 * `.get()` or a `?.` -- so the missing value came through as null. Null is a
 * legitimate answer everywhere in this data (a zone with too few valid pixels
 * genuinely has no mean), which is precisely why those bugs survived: the
 * report printed an em dash, and an em dash is what a real data gap looks
 * like.
 *
 * - change_stats.json published `meanDelta: null` for all 144 rows, because the
 *   reducer's output had been renamed to `delta_delta`.
 * - tests.json publishes the Spearman coefficient as `r`; the report asked for
 *   `rho`, so every Spearman column was blank beside a populated p-value.
 *
 * A type cannot catch either: both sides typecheck against a schema where the
 * field is optional. So these tests read the published files and assert that
 * the fields the report cannot do without are present AND that at least some
 * of them carry a number. "Present but null everywhere" is the failure mode,
 * so presence alone is not enough to test.
 */
import { describe, expect, it } from 'vitest';
import changeStatsRaw from '../../../public/data/change_stats.json?raw';
import metaRaw from '../../../public/data/meta.json?raw';
import testsRaw from '../../../public/data/tests.json?raw';
import validationRaw from '../../../public/data/validation.json?raw';
import type {
  ChangeStatsResponse,
  MetaResponse,
  TestsPayload,
  ValidationPayload,
} from '../IndexService';

const changeStats = JSON.parse(changeStatsRaw) as ChangeStatsResponse;
const meta = JSON.parse(metaRaw) as MetaResponse;
const tests = JSON.parse(testsRaw) as TestsPayload;
const validation = JSON.parse(validationRaw) as ValidationPayload;

/** How many of a list of values are a finite number. */
function numericCount(values: Array<number | null | undefined>): number {
  return values.filter((v) => typeof v === 'number' && Number.isFinite(v)).length;
}

describe('change_stats.json', () => {
  it('has rows', () => {
    expect(changeStats.rows.length).toBeGreaterThan(0);
  });

  it('spells the mean delta the way the report reads it', () => {
    for (const row of changeStats.rows) {
      expect(row, `${row.zoneId} ${row.index} ${row.from}-${row.to}`).toHaveProperty(
        'meanDelta',
      );
    }
  });

  /*
   * The regression itself. Every row carried a null here, and nothing failed.
   */
  it('publishes a real mean delta for most rows, not a null for all of them', () => {
    const numeric = numericCount(changeStats.rows.map((r) => r.meanDelta));
    expect(numeric).toBeGreaterThan(changeStats.rows.length / 2);
  });

  it('names a class share for every class meta declares', () => {
    const keys = meta.change?.classes.map((c) => c.key) ?? [];
    expect(keys.length).toBeGreaterThan(0);
    for (const row of changeStats.rows) {
      for (const key of keys) {
        expect(row.classPct, `${row.zoneId} ${row.index}`).toHaveProperty(key);
      }
    }
  });

  it('sums each row to 100 % of its valid pixels, or to nothing at all', () => {
    for (const row of changeStats.rows) {
      const shares = Object.values(row.classPct).filter(
        (v): v is number => typeof v === 'number',
      );
      if (shares.length === 0) continue;
      const total = shares.reduce((s, v) => s + v, 0);
      // Shares are rounded to two decimals, so allow for the rounding.
      expect(total, `${row.zoneId} ${row.index} ${row.from}-${row.to}`).toBeCloseTo(100, 0);
    }
  });

  it('reports every interval meta says is available', () => {
    const published = new Set(
      changeStats.rows.map((r) => `${r.index}:${r.from}_${r.to}`),
    );
    for (const key of meta.change?.available ?? []) {
      expect(published.has(key), `${key} has a layer but no statistics`).toBe(true);
    }
  });
});

describe('tests.json', () => {
  it('reports both coefficients under the name the file actually uses', () => {
    expect(tests.correlations.length).toBeGreaterThan(0);
    for (const row of tests.correlations) {
      for (const result of [row.spearman, row.pearson]) {
        if (result === null || result.note) continue;
        expect(result, `${row.x} x ${row.y} ${result.method}`).toHaveProperty('r');
      }
    }
  });

  /*
   * The second regression: a populated p beside a blank coefficient.
   */
  it('never publishes a p-value without its coefficient', () => {
    for (const row of tests.correlations) {
      for (const result of [row.spearman, row.pearson]) {
        if (result === null || result.p === null || result.p === undefined) continue;
        expect(
          typeof result.r === 'number' && Number.isFinite(result.r),
          `${row.x} x ${row.y} ${result.method} has p but no r`,
        ).toBe(true);
      }
    }
  });

  it('carries the autocorrelation caveat, which every table prints', () => {
    expect(tests.caveat).toBeTruthy();
    expect(tests.caveat.toLowerCase()).toContain('autocorrelation');
  });

  it('gives each reported parameter a statistic, a p and an effect size', () => {
    for (const [index, perIndex] of Object.entries(tests.perIndex)) {
      for (const [name, test] of [
        ['kruskalWallis', perIndex.kruskalWallis],
        ['anova', perIndex.anova],
      ] as const) {
        expect(typeof test.statistic, `${index} ${name} statistic`).toBe('number');
        expect(typeof test.p, `${index} ${name} p`).toBe('number');
        expect(typeof test.effectSize, `${index} ${name} effect size`).toBe('number');
        expect(test.effectSizeName, `${index} ${name} effect size name`).toBeTruthy();
      }
    }
  });
});

describe('validation.json', () => {
  it('gives every agreement row an n, an r, an RMSE and a bias', () => {
    const entries = Object.entries(validation.perIndex);
    expect(entries.length).toBeGreaterThan(0);
    for (const [index, perIndex] of entries) {
      for (const [label, agreement] of [
        ['overall', perIndex.overall] as const,
        ...Object.entries(perIndex.perZone),
      ]) {
        expect(typeof agreement.n, `${index} ${label} n`).toBe('number');
        for (const field of ['r', 'rmse', 'meanBias'] as const) {
          expect(agreement, `${index} ${label}`).toHaveProperty(field);
        }
      }
    }
  });

  it('reports a valid-pixel share and a scene count for every year', () => {
    const rows = validation.dataQuality.rows;
    expect(rows.length).toBeGreaterThan(0);
    expect(numericCount(rows.map((r) => r.validPixelPct))).toBeGreaterThan(rows.length / 2);
    for (const row of rows) {
      expect(typeof row.scenes, `${row.year} scenes`).toBe('number');
      expect(Array.isArray(row.lowQualityZones), `${row.year} zones`).toBe(true);
    }
  });

  /*
   * Sentinel-2 has no thermal band, so LST cannot be cross-checked against it.
   * Pinned so a future run that appears to validate LST is treated as a fault
   * rather than as good news.
   */
  it('does not claim to cross-check land surface temperature', () => {
    expect(validation.indices).not.toContain('LST');
    expect(validation.perIndex.LST).toBeUndefined();
  });
});
