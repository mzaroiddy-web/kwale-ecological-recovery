/**
 * Dashboard arithmetic and wording, against the published dataset.
 *
 * These run on the real public/data files rather than fixtures, so a dashboard
 * that divides by zero, ranks LST the wrong way round, or claims a gap has
 * narrowed when it widened fails here before anyone sees it.
 */
import { describe, expect, it } from 'vitest';

import chirpsRaw from '../../../public/data/chirps.json?raw';
import statsRaw from '../../../public/data/stats.json?raw';
import changeRaw from '../../../public/data/change_stats.json?raw';
import type { ChirpsRow } from '../../services/chirps';
import type { ChangeTableRow, SeriesPoint, SlopeRow } from '../../state/selectors';
import {
  changeDashboardModel,
  chirpsDashboardModel,
  comparableEnds,
  dashboardIndex,
  DASHBOARD_IDS,
  groupMean,
  indexDashboardModel,
  isDashboardId,
  isIndexDashboard,
  isInverted,
} from '../dashboards';

const stats = JSON.parse(statsRaw) as {
  rows: Array<{
    zoneId: string;
    zoneType: 'mined' | 'reference';
    year: number;
    index: string;
    mean: number | null;
    sd: number | null;
  }>;
};
const chirps = JSON.parse(chirpsRaw) as { baselineYears: number[]; rows: ChirpsRow[] };
const change = JSON.parse(changeRaw) as {
  rows: Array<{
    zoneId: string;
    index: string;
    from: number;
    to: number;
    meanDelta: number | null;
    classPct?: Record<string, number>;
  }>;
};

function pointsFor(index: string): SeriesPoint[] {
  return stats.rows
    .filter((r) => r.index === index)
    .map((r) => ({
      zoneId: r.zoneId,
      zoneName: r.zoneId,
      type: r.zoneType,
      color: '#000',
      year: r.year,
      mean: r.mean,
      sd: r.sd,
      lowQuality: false,
    }));
}

const years = [...new Set(stats.rows.map((r) => r.year))].sort((a, b) => a - b);

describe('dashboard ids', () => {
  it('accepts exactly the ids the app routes to', () => {
    for (const id of DASHBOARD_IDS) expect(isDashboardId(id)).toBe(true);
    expect(isDashboardId('evi')).toBe(false);
    expect(isDashboardId('')).toBe(false);
  });

  it('separates the per-zone index dashboards from the other two', () => {
    expect(DASHBOARD_IDS.filter(isIndexDashboard)).toEqual(['ndvi', 'savi', 'lst']);
  });

  it('never asks the change dashboard to read CHIRPS, which has no change layer', () => {
    expect(dashboardIndex('change', 'CHIRPS')).toBe('NDVI');
    expect(dashboardIndex('change', 'LST')).toBe('LST');
    expect(dashboardIndex('savi', 'LST')).toBe('SAVI');
  });

  it('treats a fall in LST, and only LST, as the improvement', () => {
    expect(isInverted('LST')).toBe(true);
    expect(isInverted('NDVI')).toBe(false);
    expect(isInverted('SAVI')).toBe(false);
  });
});

describe('groupMean and comparableEnds', () => {
  const points = pointsFor('NDVI');

  it('averages only the zones of the type asked for', () => {
    const mined = groupMean(points, 'mined', years[0]);
    const reference = groupMean(points, 'reference', years[0]);
    expect(mined).not.toBeNull();
    expect(reference).not.toBeNull();
    expect(mined).not.toBe(reference);
  });

  it('returns null rather than NaN when a year has no values', () => {
    expect(groupMean(points, 'mined', 1899)).toBeNull();
  });

  it('only offers ends that BOTH groups carry a value for', () => {
    const ends = comparableEnds(points, years);
    expect(ends).not.toBeNull();
    for (const year of [ends!.first, ends!.last]) {
      expect(groupMean(points, 'mined', year)).not.toBeNull();
      expect(groupMean(points, 'reference', year)).not.toBeNull();
    }
    expect(ends!.first).toBeLessThan(ends!.last);
  });

  it('refuses a window with fewer than two usable years', () => {
    expect(comparableEnds(points, [years[0]])).toBeNull();
    expect(comparableEnds(points, [])).toBeNull();
  });
});

describe('indexDashboardModel', () => {
  for (const index of ['NDVI', 'SAVI', 'LST'] as const) {
    it(`builds four KPIs and a reading for ${index}`, () => {
      const model = indexDashboardModel({
        index,
        points: pointsFor(index),
        slopes: [] as SlopeRow[],
        years,
      });
      expect(model.kpis).toHaveLength(4);
      expect(model.id).toBe(index.toLowerCase());
      for (const kpi of model.kpis) {
        expect(kpi.label).not.toBe('');
        expect(kpi.value).not.toMatch(/NaN|undefined|Infinity/);
        expect(kpi.detail).not.toMatch(/NaN|undefined|Infinity/);
      }
      expect(model.insight).not.toMatch(/NaN|undefined|Infinity/);
      expect(model.insight).toContain(String(index));
    });
  }

  it('states the gap as a distance to reference, not as a verdict on the works', () => {
    const model = indexDashboardModel({
      index: 'NDVI',
      points: pointsFor('NDVI'),
      slopes: [],
      years,
    });
    expect(model.insight).toMatch(/never mined/);
  });

  it('refuses to score a window that opens before the ground was cleared', () => {
    const points: SeriesPoint[] = [
      { zoneId: 'm', zoneName: 'm', type: 'mined', color: '#000', year: 2000, mean: 0.65, sd: 0, lowQuality: false },
      { zoneId: 'm', zoneName: 'm', type: 'mined', color: '#000', year: 2026, mean: 0.46, sd: 0, lowQuality: false },
      { zoneId: 'r', zoneName: 'r', type: 'reference', color: '#000', year: 2000, mean: 0.77, sd: 0, lowQuality: false },
      { zoneId: 'r', zoneName: 'r', type: 'reference', color: '#000', year: 2026, mean: 0.8, sd: 0, lowQuality: false },
    ];
    const slopes: SlopeRow[] = [
      { zoneId: 'm', zoneName: 'm', color: '#000', sinceYear: 2013, sinceSource: 'assumed', slope: 0.05, n: 10 },
    ];
    const model = indexDashboardModel({ index: 'NDVI', points, slopes, years: [2000, 2026] });

    // The fall is real, but it is the pit being dug, so it carries no verdict.
    expect(model.kpis[1].value).toMatch(/−0\.19/);
    expect(model.kpis[1].tone).toBe('neutral');
    expect(model.kpis[2].tone).toBe('neutral');
    expect(model.kpis[1].detail).toMatch(/across the clearing of 2013/);
    expect(model.insight).toMatch(/before mining cleared the dunes in 2013/);
    expect(model.insight).toMatch(/not the same number/);
  });

  it('does score a window that sits entirely after the clearing', () => {
    const points: SeriesPoint[] = [
      { zoneId: 'm', zoneName: 'm', type: 'mined', color: '#000', year: 2015, mean: 0.2, sd: 0, lowQuality: false },
      { zoneId: 'm', zoneName: 'm', type: 'mined', color: '#000', year: 2026, mean: 0.46, sd: 0, lowQuality: false },
      { zoneId: 'r', zoneName: 'r', type: 'reference', color: '#000', year: 2015, mean: 0.8, sd: 0, lowQuality: false },
      { zoneId: 'r', zoneName: 'r', type: 'reference', color: '#000', year: 2026, mean: 0.8, sd: 0, lowQuality: false },
    ];
    const slopes: SlopeRow[] = [
      { zoneId: 'm', zoneName: 'm', color: '#000', sinceYear: 2013, sinceSource: 'assumed', slope: 0.05, n: 10 },
    ];
    const model = indexDashboardModel({ index: 'NDVI', points, slopes, years: [2015, 2026] });
    expect(model.kpis[1].tone).toBe('good');
    expect(model.insight).not.toMatch(/before mining cleared/);
  });

  it('states the gap as a magnitude and a side, never a bare minus sign', () => {
    const ndvi = indexDashboardModel({ index: 'NDVI', points: pointsFor('NDVI'), slopes: [], years });
    expect(ndvi.kpis[2].value).not.toMatch(/^−/);
    expect(ndvi.kpis[2].detail).toMatch(/below forest/);

    const lst = indexDashboardModel({ index: 'LST', points: pointsFor('LST'), slopes: [], years });
    expect(lst.kpis[2].detail).toMatch(/above forest/);
  });

  it('says so plainly when no two years are comparable', () => {
    const model = indexDashboardModel({ index: 'NDVI', points: [], slopes: [], years: [2020] });
    expect(model.insight).toMatch(/no change can be stated/);
    expect(model.kpis.every((k) => k.tone === 'neutral')).toBe(true);
  });

  it('reads a rising NDVI as good and a rising LST as bad', () => {
    const rising: SeriesPoint[] = [
      { zoneId: 'm', zoneName: 'm', type: 'mined', color: '#000', year: 2000, mean: 0.2, sd: 0, lowQuality: false },
      { zoneId: 'm', zoneName: 'm', type: 'mined', color: '#000', year: 2020, mean: 0.5, sd: 0, lowQuality: false },
      { zoneId: 'r', zoneName: 'r', type: 'reference', color: '#000', year: 2000, mean: 0.7, sd: 0, lowQuality: false },
      { zoneId: 'r', zoneName: 'r', type: 'reference', color: '#000', year: 2020, mean: 0.7, sd: 0, lowQuality: false },
    ];
    const ndvi = indexDashboardModel({ index: 'NDVI', points: rising, slopes: [], years: [2000, 2020] });
    const lst = indexDashboardModel({ index: 'LST', points: rising, slopes: [], years: [2000, 2020] });
    expect(ndvi.kpis[1].tone).toBe('good');
    expect(lst.kpis[1].tone).toBe('bad');
  });

  it('calls a closing gap closing and a widening one widening', () => {
    const closing: SeriesPoint[] = [
      { zoneId: 'm', zoneName: 'm', type: 'mined', color: '#000', year: 2000, mean: 0.2, sd: 0, lowQuality: false },
      { zoneId: 'm', zoneName: 'm', type: 'mined', color: '#000', year: 2020, mean: 0.6, sd: 0, lowQuality: false },
      { zoneId: 'r', zoneName: 'r', type: 'reference', color: '#000', year: 2000, mean: 0.7, sd: 0, lowQuality: false },
      { zoneId: 'r', zoneName: 'r', type: 'reference', color: '#000', year: 2020, mean: 0.7, sd: 0, lowQuality: false },
    ];
    const model = indexDashboardModel({ index: 'NDVI', points: closing, slopes: [], years: [2000, 2020] });
    expect(model.kpis[2].detail).toMatch(/narrowed/);
    expect(model.kpis[2].tone).toBe('good');

    const widening = closing.map((p) =>
      p.type === 'mined' && p.year === 2020 ? { ...p, mean: 0.05 } : p,
    );
    const worse = indexDashboardModel({ index: 'NDVI', points: widening, slopes: [], years: [2000, 2020] });
    expect(worse.kpis[2].detail).toMatch(/widened/);
    expect(worse.kpis[2].tone).toBe('bad');
  });
});

describe('chirpsDashboardModel', () => {
  const period: [number, number] = [2000, 2026];
  const baseline = chirps.baselineYears as [number, number];

  it('counts the seasons below normal correctly', () => {
    const model = chirpsDashboardModel({ rows: chirps.rows, period, baselineYears: baseline });
    const inWindow = chirps.rows.filter((r) => r.year >= period[0] && r.year <= period[1]);
    const below = inWindow.filter((r) => r.anomalyPct < 0).length;
    expect(model.kpis[3].value).toBe(`${below} of ${inWindow.length}`);
  });

  it('never colours a wet or dry season as good or bad', () => {
    const model = chirpsDashboardModel({ rows: chirps.rows, period, baselineYears: baseline });
    expect(model.kpis.every((k) => k.tone === 'neutral')).toBe(true);
  });

  it('refuses to let the reader credit the rain for the greenness', () => {
    const model = chirpsDashboardModel({ rows: chirps.rows, period, baselineYears: baseline });
    expect(model.insight).toMatch(/not as a cause/);
  });

  it('marks a preliminary latest season as preliminary', () => {
    const model = chirpsDashboardModel({ rows: chirps.rows, period, baselineYears: baseline });
    const latest = chirps.rows.filter((r) => r.year <= period[1]).at(-1)!;
    expect(model.kpis[0].detail.includes('preliminary')).toBe(Boolean(latest.preliminary));
  });

  it('survives an empty window', () => {
    const model = chirpsDashboardModel({ rows: chirps.rows, period: [1900, 1901], baselineYears: baseline });
    expect(model.insight).toMatch(/No CHIRPS season/);
    expect(model.kpis).toHaveLength(4);
  });
});

describe('changeDashboardModel', () => {
  function rowsFor(index: string, from: number, to: number): ChangeTableRow[] {
    return change.rows
      .filter((r) => r.index === index && r.from === from && r.to === to)
      .map((r) => ({
        zoneId: r.zoneId,
        zoneName: r.zoneId,
        color: '#000',
        type: 'mined' as const,
        meanDelta: r.meanDelta,
        loss: 10,
        stable: 70,
        gain: 20,
        validPixels: 100,
      }));
  }

  const intervals = [...new Set(change.rows.map((r) => `${r.from}-${r.to}`))];

  it('has more than one interval to toggle between', () => {
    expect(intervals.length).toBeGreaterThan(1);
  });

  for (const key of intervals) {
    const [from, to] = key.split('-').map(Number);
    it(`builds a reading for NDVI ${from}–${to}`, () => {
      const model = changeDashboardModel({
        index: 'NDVI',
        interval: { from, to },
        rows: rowsFor('NDVI', from, to),
        inverted: false,
      });
      expect(model.kpis).toHaveLength(4);
      expect(model.insight).toContain(String(from));
      expect(model.insight).toContain(String(to));
      expect(model.insight).not.toMatch(/NaN|undefined/);
    });
  }

  it('ranks LST the other way round: the coolest zone is the best', () => {
    const rows: ChangeTableRow[] = [
      { zoneId: 'a', zoneName: 'warmed', color: '#000', type: 'mined', meanDelta: 2, loss: 0, stable: 0, gain: 0, validPixels: 1 },
      { zoneId: 'b', zoneName: 'cooled', color: '#000', type: 'mined', meanDelta: -2, loss: 0, stable: 0, gain: 0, validPixels: 1 },
    ];
    const lst = changeDashboardModel({ index: 'LST', interval: { from: 2000, to: 2020 }, rows, inverted: true });
    expect(lst.kpis[0].detail).toBe('cooled');
    expect(lst.kpis[1].detail).toBe('warmed');

    const ndvi = changeDashboardModel({ index: 'NDVI', interval: { from: 2000, to: 2020 }, rows, inverted: false });
    expect(ndvi.kpis[0].detail).toBe('warmed');
  });

  it('counts the zones it could not measure instead of hiding them', () => {
    const rows: ChangeTableRow[] = [
      { zoneId: 'a', zoneName: 'a', color: '#000', type: 'mined', meanDelta: 0.1, loss: 0, stable: 0, gain: 0, validPixels: 1 },
      { zoneId: 'b', zoneName: 'b', color: '#000', type: 'mined', meanDelta: null, loss: 0, stable: 0, gain: 0, validPixels: 0 },
    ];
    const model = changeDashboardModel({ index: 'NDVI', interval: { from: 2000, to: 2020 }, rows, inverted: false });
    expect(model.kpis[3].value).toBe('1');
    expect(model.kpis[3].detail).toMatch(/1 had no valid pixels/);
  });

  it('says so when no interval is selected', () => {
    const model = changeDashboardModel({ index: 'NDVI', interval: null, rows: [], inverted: false });
    expect(model.insight).toMatch(/No change interval/);
  });

  it('warns that two composites are not a trend', () => {
    const model = changeDashboardModel({
      index: 'NDVI',
      interval: { from: 2013, to: 2026 },
      rows: rowsFor('NDVI', 2013, 2026),
      inverted: false,
    });
    expect(model.insight).toMatch(/not a trend/);
  });
});
