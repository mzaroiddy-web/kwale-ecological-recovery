/**
 * The period filter's years must come from the delivered record.
 *
 * This guards a bug that shipped: the period preset buttons were rebuilt only
 * when the NUMBER of presets changed. There are two presets before meta.json
 * loads and two after, so the buttons were never rebuilt and kept the labels
 * and ranges computed from the YEAR_START..YEAR_END fallback. The panel then
 * offered "Full record (2000-2025)" beside a To box reading 2026, and pressing
 * the preset set the period to the stale range -- so the filter silently
 * dropped the newest season from every chart.
 *
 * The tests below work on the real meta.json, so the day the engine publishes
 * a new season they check that season rather than a number written here.
 */
import { describe, expect, it } from 'vitest';
import metaRaw from '../../../public/data/meta.json?raw';
import {
  PERIOD_FULL,
  THESIS_PERIOD,
  YEAR_END,
  YEAR_START,
  defaultPeriod,
  latestPlausibleSeason,
  periodPresets,
} from '../app';

const meta = JSON.parse(metaRaw) as { years: number[] };
const years: number[] = [...meta.years].sort((a, b) => a - b);
const firstYear = years[0];
const lastYear = years[years.length - 1];

/** How the preset buttons and Fig. 1's caption both render a span. */
const span = (lo: number, hi: number): string => `${lo}–${hi}`;

describe('periodPresets against the published record', () => {
  it('has years to test', () => {
    expect(years.length).toBeGreaterThan(5);
  });

  it('offers a full-record preset covering exactly meta.years', () => {
    const full = periodPresets(years).find((p) => p.id === 'full');
    expect(full).toBeDefined();
    expect(full!.range).toEqual([firstYear, lastYear]);
  });

  it('labels the full-record preset with the delivered range, not a literal', () => {
    const full = periodPresets(years).find((p) => p.id === 'full');
    expect(full!.label).toContain(span(firstYear, lastYear));
  });

  it('never advertises a year the record does not have', () => {
    for (const preset of periodPresets(years)) {
      expect(preset.range[0]).toBeGreaterThanOrEqual(firstYear);
      expect(preset.range[1]).toBeLessThanOrEqual(lastYear);
      // The label must not name a year outside the record either.
      for (const match of preset.label.matchAll(/\b(19|20)\d{2}\b/g)) {
        const year = Number(match[0]);
        expect(year).toBeGreaterThanOrEqual(firstYear);
        expect(year).toBeLessThanOrEqual(lastYear);
      }
    }
  });

  it('opens on the whole record, so the caption matches meta.years', () => {
    const [lo, hi] = defaultPeriod(years);
    expect(span(lo, hi)).toBe(span(firstYear, lastYear));
  });

  it('clamps the thesis preset into the record', () => {
    const thesis = periodPresets(years).find((p) => p.id === 'thesis');
    expect(thesis).toBeDefined();
    expect(thesis!.range[0]).toBe(Math.max(firstYear, THESIS_PERIOD[0]));
    expect(thesis!.range[1]).toBe(Math.min(lastYear, THESIS_PERIOD[1]));
  });

  /**
   * The signature the panel rebuilds on. Counting presets was the bug: this
   * asserts that a record gaining a season changes the signature, so the
   * buttons are rebuilt even though there are still two of them.
   */
  it('changes its label-and-range signature when a season is added', () => {
    const signature = (ys: number[]): string =>
      periodPresets(ys)
        .map((p) => `${p.id}:${p.label}:${p.range[0]}-${p.range[1]}`)
        .join('|');

    const shorter = years.slice(0, -1);
    expect(periodPresets(shorter)).toHaveLength(periodPresets(years).length);
    expect(signature(shorter)).not.toBe(signature(years));
  });
});

describe('the fallback range before meta.json loads', () => {
  it('derives its last year from the clock rather than a literal', () => {
    // March of year Y closes the Jan-Mar season of Y.
    expect(latestPlausibleSeason(new Date('2031-04-01T00:00:00Z'))).toBe(2031);
    expect(latestPlausibleSeason(new Date('2031-03-31T00:00:00Z'))).toBe(2030);
    expect(latestPlausibleSeason(new Date('2031-01-05T00:00:00Z'))).toBe(2030);
  });

  it('keeps the fallback in step with the published record', () => {
    // A fallback behind the data is what showed "2000-2025" over 2026 data.
    expect(YEAR_END).toBeGreaterThanOrEqual(lastYear);
    expect(YEAR_START).toBe(firstYear);
  });

  it('states the full period as the fallback range, not a second literal', () => {
    expect(PERIOD_FULL).toEqual([YEAR_START, YEAR_END]);
  });
});
