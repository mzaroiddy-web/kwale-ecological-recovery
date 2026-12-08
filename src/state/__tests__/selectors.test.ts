/**
 * The Patterns tab's four artefacts all come from these selectors, so these
 * tests are about the judgement calls each one makes: which gaps are shown,
 * which years the endpoints come from, and how a cohort mean is weighted.
 */
import { describe, expect, it } from 'vitest';
import { initialAppState, type AppState, type ZoneFeatureInfo } from '../appState';
import {
  changeTableRows,
  cohortSeries,
  matrixCells,
  netChangeRows,
  periodYears,
} from '../selectors';
import type {
  ChangeStatRow,
  IndexName,
  MetaResponse,
  StatRow,
} from '../../services/IndexService';
import { ZONES } from '../../config/zones';

const YEARS = [2013, 2014, 2015, 2016];

function feature(id: string): ZoneFeatureInfo {
  const config = ZONES.find((z) => z.id === id)!;
  return {
    zoneId: id,
    name: config.name,
    type: config.type,
    rehabYear: null,
    areaHa: config.nominalAreaHa,
  };
}

function row(
  zoneId: string,
  year: number,
  mean: number | null,
  valid = 1000,
  total = 1000,
): StatRow {
  return { zoneId, year, index: 'NDVI' as IndexName, mean, sd: 0.05, validPixels: valid, totalPixels: total };
}

/** A state with the four zones the cohort chart needs, and nothing else set. */
function stateWith(
  rows: StatRow[],
  extra: Partial<AppState> = {},
): AppState {
  const base = initialAppState(false, 'test');
  return {
    ...base,
    years: YEARS,
    period: [YEARS[0], YEARS[YEARS.length - 1]],
    year: 2016,
    index: 'NDVI',
    zoneFeatures: [
      feature('central_dune'),
      feature('bumamani'),
      feature('gongoni_forest'),
      feature('mine'),
    ],
    seriesRows: rows,
    meta: { lowQualityThreshold: 0.7 } as MetaResponse,
    ...extra,
  };
}

describe('periodYears', () => {
  it('returns only the years inside the window', () => {
    const state = stateWith([], { period: [2014, 2015] });
    expect(periodYears(state)).toEqual([2014, 2015]);
  });
});

describe('matrixCells', () => {
  it('emits a cell for every drawn zone-year, not only the rows that exist', () => {
    // The gaps are the point of the matrix: a zone measured in one year out of
    // four must not look like a zone measured throughout.
    const state = stateWith([row('central_dune', 2013, 0.3)]);
    expect(matrixCells(state)).toHaveLength(4 * YEARS.length);
  });

  it('tells an unmeasured year apart from a withheld one', () => {
    const state = stateWith([
      row('central_dune', 2013, 0.3),
      // A row that exists with a null mean: the engine looked and declined.
      row('central_dune', 2014, null, 9, 1666),
    ]);
    const cells = matrixCells(state).filter((c) => c.zoneId === 'central_dune');
    const byYear = new Map(cells.map((c) => [c.year, c]));
    expect(byYear.get(2014)!.withheld).toBe(true);
    expect(byYear.get(2015)!.withheld).toBe(false);
    expect(byYear.get(2015)!.mean).toBeNull();
  });

  it('flags a year below the valid-pixel threshold', () => {
    const state = stateWith([row('central_dune', 2013, 0.3, 500, 1000)]);
    const cell = matrixCells(state).find(
      (c) => c.zoneId === 'central_dune' && c.year === 2013,
    )!;
    expect(cell.lowQuality).toBe(true);
  });

  it('honours the period filter', () => {
    const state = stateWith([], { period: [2015, 2016] });
    expect(new Set(matrixCells(state).map((c) => c.year))).toEqual(new Set([2015, 2016]));
  });
});

describe('netChangeRows', () => {
  it('is the last good year minus the first', () => {
    const state = stateWith([
      row('central_dune', 2013, 0.2),
      row('central_dune', 2015, 0.35),
      row('central_dune', 2016, 0.5),
    ]);
    const got = netChangeRows(state).find((r) => r.zoneId === 'central_dune')!;
    expect(got.firstYear).toBe(2013);
    expect(got.lastYear).toBe(2016);
    expect(got.net).toBeCloseTo(0.3);
    expect(got.lowQuality).toBe(false);
  });

  it('skips low-quality endpoints when two good years exist', () => {
    const state = stateWith([
      row('central_dune', 2013, 0.9, 100, 1000), // flagged
      row('central_dune', 2014, 0.2),
      row('central_dune', 2016, 0.5),
    ]);
    const got = netChangeRows(state).find((r) => r.zoneId === 'central_dune')!;
    expect(got.firstYear).toBe(2014);
    expect(got.net).toBeCloseTo(0.3);
  });

  it('falls back to flagged years rather than dropping the zone', () => {
    // Dropping them would silently shorten one zone's window against
    // another's; the row says so instead.
    const state = stateWith([
      row('central_dune', 2013, 0.2, 100, 1000),
      row('central_dune', 2016, 0.5, 100, 1000),
    ]);
    const got = netChangeRows(state).find((r) => r.zoneId === 'central_dune')!;
    expect(got.lowQuality).toBe(true);
    expect(got.net).toBeCloseTo(0.3);
  });

  it('needs two years with a value', () => {
    const state = stateWith([row('central_dune', 2013, 0.2)]);
    expect(netChangeRows(state)).toEqual([]);
  });

  it('stays inside the period', () => {
    const state = stateWith(
      [
        row('central_dune', 2013, 0.1),
        row('central_dune', 2015, 0.4),
        row('central_dune', 2016, 0.9),
      ],
      { period: [2013, 2015] },
    );
    const got = netChangeRows(state).find((r) => r.zoneId === 'central_dune')!;
    expect(got.lastYear).toBe(2015);
    expect(got.net).toBeCloseTo(0.3);
  });
});

describe('cohortSeries', () => {
  it('averages across zones without weighting by area', () => {
    // Central Dune is 171.9 ha against Bumamani's 36.6. Area weighting would
    // make the cohort line very nearly Central Dune's own line.
    const state = stateWith([
      row('central_dune', 2016, 0.2),
      row('bumamani', 2016, 0.6),
    ]);
    const point = cohortSeries(state).find(
      (p) => p.cohortId === 'mined' && p.year === 2016,
    )!;
    expect(point.mean).toBeCloseTo(0.4);
    expect(point.n).toBe(2);
    expect(point.min).toBeCloseTo(0.2);
    expect(point.max).toBeCloseTo(0.6);
  });

  it('keeps the pit out of the mined cohort', () => {
    const state = stateWith([
      row('central_dune', 2016, 0.4),
      row('mine', 2016, 0.05),
    ]);
    const points = cohortSeries(state).filter((p) => p.year === 2016);
    const mined = points.find((p) => p.cohortId === 'mined')!;
    const pit = points.find((p) => p.cohortId === 'active_mine')!;
    expect(mined.mean).toBeCloseTo(0.4);
    expect(mined.n).toBe(1);
    expect(pit.mean).toBeCloseTo(0.05);
  });

  it('reports no spread for a single-zone group', () => {
    const state = stateWith([row('gongoni_forest', 2016, 0.8)]);
    const point = cohortSeries(state).find(
      (p) => p.cohortId === 'reference' && p.year === 2016,
    )!;
    expect(point.min).toBeNull();
    expect(point.max).toBeNull();
  });

  it('gives a null mean for a year nothing reported, not a gap in the series', () => {
    const state = stateWith([row('central_dune', 2016, 0.4)]);
    const mined = cohortSeries(state).filter((p) => p.cohortId === 'mined');
    expect(mined).toHaveLength(YEARS.length);
    expect(mined.find((p) => p.year === 2013)!.mean).toBeNull();
  });

  it('marks a cohort year that includes a flagged zone', () => {
    const state = stateWith([
      row('central_dune', 2016, 0.4, 100, 1000),
      row('bumamani', 2016, 0.4),
    ]);
    const point = cohortSeries(state).find(
      (p) => p.cohortId === 'mined' && p.year === 2016,
    )!;
    expect(point.lowQuality).toBe(true);
  });
});

describe('changeTableRows', () => {
  function changeRow(zoneId: string, over: Partial<ChangeStatRow> = {}): ChangeStatRow {
    return {
      zoneId,
      zoneType: null,
      index: 'NDVI',
      from: 2013,
      to: 2026,
      meanDelta: 0.1,
      validPixels: 1000,
      classPct: { strong_loss: 5, loss: 5, stable: 60, gain: 20, strong_gain: 10 },
      ...over,
    };
  }

  it('is empty until an interval is selected', () => {
    const state = stateWith([], { changeRows: [changeRow('central_dune')] });
    expect(changeTableRows(state)).toEqual([]);
  });

  it('selects only the active index and interval', () => {
    const state = stateWith([], {
      changeInterval: { from: 2013, to: 2026 },
      changeRows: [
        changeRow('central_dune'),
        changeRow('bumamani', { from: 2000, to: 2005 }),
        changeRow('gongoni_forest', { index: 'LST' }),
      ],
    });
    expect(changeTableRows(state).map((r) => r.zoneId)).toEqual(['central_dune']);
  });

  it('collapses the five classes into worse, stable and better', () => {
    const state = stateWith([], {
      changeInterval: { from: 2013, to: 2026 },
      changeRows: [changeRow('central_dune')],
    });
    const got = changeTableRows(state)[0];
    expect(got.loss).toBe(10);
    expect(got.stable).toBe(60);
    expect(got.gain).toBe(30);
    expect(got.meanDelta).toBeCloseTo(0.1);
  });

  it('keeps the zone registry order rather than sorting by magnitude', () => {
    const state = stateWith([], {
      changeInterval: { from: 2013, to: 2026 },
      changeRows: [
        changeRow('gongoni_forest', { meanDelta: 0.5 }),
        changeRow('central_dune', { meanDelta: 0.01 }),
      ],
    });
    // Registry order puts central_dune before gongoni_forest.
    expect(changeTableRows(state).map((r) => r.zoneId)).toEqual([
      'central_dune',
      'gongoni_forest',
    ]);
  });
});
