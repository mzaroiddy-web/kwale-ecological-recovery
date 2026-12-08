/**
 * The indicator cards and the generated summary are the two places where this
 * app states a conclusion in words. These tests pin the claims they are
 * allowed to make.
 */
import { describe, expect, it } from 'vitest';
import { buildStatusSnapshot, type SnapshotZone } from '../snapshot';
import { indicatorCard, forestRatioLabel, lowerIsBetterIndex } from '../indicators';
import {
  cautionParagraph,
  executiveSummary,
  parameterParagraph,
  scopeParagraph,
} from '../executiveSummary';
import type {
  IndexName,
  MetaResponse,
  StatRow,
  ValidationPayload,
} from '../../services/IndexService';

const ZONES: SnapshotZone[] = [
  { id: 'central_dune', name: 'Central Dune', type: 'mined', color: '#D55E00', areaHa: 171.9 },
  { id: 'bumamani', name: 'Bumamani', type: 'mined', color: '#CC79A7', areaHa: 36.6 },
  { id: 'gongoni_forest', name: 'Gongoni Forest Reserve', type: 'reference', color: '#009E73', areaHa: 771.5 },
  { id: 'mine', name: 'Active mine pit (MINE)', type: 'active_mine', color: '#000000', areaHa: 96.7 },
];

function row(zoneId: string, year: number, mean: number, index: IndexName = 'NDVI'): StatRow {
  return { zoneId, year, index, mean, sd: 0.04, validPixels: 1000, totalPixels: 1000 };
}

/** Pre-mining baselines on each index's own scale, not a shared number. */
const BASELINE: Record<string, Record<string, number>> = {
  NDVI: { central_dune: 0.4, bumamani: 0.3 },
  SAVI: { central_dune: 0.45, bumamani: 0.35 },
  LST: { central_dune: 40, bumamani: 41 },
};

function meta(index: IndexName = 'NDVI'): MetaResponse {
  const perIndex = BASELINE[index] ?? BASELINE.NDVI;
  return {
    lowQualityThreshold: 0.7,
    baseline: {
      years: [2000, 2012],
      note: '',
      means: {
        central_dune: { [index]: perIndex.central_dune },
        bumamani: { [index]: perIndex.bumamani },
      } as Record<string, Partial<Record<IndexName, number>>>,
    },
    rehabYearInferred: { central_dune: 2014, bumamani: 2015 },
  } as unknown as MetaResponse;
}

function snapshotFor(index: IndexName, values: Record<string, number>, statusYear = 2024) {
  const rows: StatRow[] = Object.entries(values).map(([zoneId, mean]) =>
    row(zoneId, statusYear, mean, index),
  );
  // One earlier year, so a trend and a "previous good year" exist.
  for (const [zoneId, mean] of Object.entries(values)) {
    rows.push(row(zoneId, statusYear - 1, mean * 0.95, index));
  }
  return buildStatusSnapshot({
    index,
    statusYear,
    rows,
    zones: ZONES,
    meta: meta(index),
  });
}

describe('indicatorCard', () => {
  const card = indicatorCard(
    snapshotFor('NDVI', {
      central_dune: 0.5,
      bumamani: 0.3,
      gongoni_forest: 0.8,
      mine: 0.05,
    }),
  );

  it('averages the mined blocks without weighting by area', () => {
    // Central Dune is 171.9 ha against Bumamani's 36.6. Area weighting would
    // give 0.465; each block is one rehabilitation outcome and counts once.
    expect(card.latest).toBeCloseTo(0.4);
    expect(card.latestZones).toBe(2);
  });

  it('takes the forest benchmark from the reference zones only', () => {
    expect(card.forestBenchmark).toBeCloseTo(0.8);
  });

  it('reports the gap to the active pit, signed in the index units', () => {
    expect(card.pitValue).toBeCloseTo(0.05);
    expect(card.pitDifference).toBeCloseTo(0.35);
  });

  it('names the leading and lagging mined block by raw value', () => {
    expect(card.leadingZone).toBe('Central Dune');
    expect(card.laggingZone).toBe('Bumamani');
  });

  it('never counts the pit or a forest as a leading mined block', () => {
    expect(card.leadingZone).not.toContain('Gongoni');
    expect(card.leadingZone).not.toContain('mine');
  });

  it('gives both ratios against their own denominators', () => {
    expect(card.baseline).toBeCloseTo(0.35); // mean of 0.4 and 0.3
    expect(card.baselineRatio).toBeCloseTo(0.4 / 0.35);
    expect(card.forestRatio).toBeCloseTo(0.4 / 0.8);
  });
});

describe('indicatorCard for LST', () => {
  const card = indicatorCard(
    snapshotFor('LST', {
      central_dune: 34,
      bumamani: 36,
      gongoni_forest: 30,
      mine: 42,
    }),
  );

  it('treats the lower value as the leading one', () => {
    expect(lowerIsBetterIndex('LST')).toBe(true);
    expect(card.leadingZone).toBe('Central Dune');
    expect(card.laggingZone).toBe('Bumamani');
  });

  it('reports gap closure rather than a ratio of Celsius values', () => {
    // A quotient of Celsius values is near-meaningless, since the scale's zero
    // is arbitrary. The card reports the share of the baseline-to-forest gap
    // that has been closed instead: the blocks averaged 35 C against a 40.5 C
    // pre-mining baseline and a 30 C forest, so 5.5 of a 10.5 C gap is closed.
    expect(card.baseline).toBeCloseTo(40.5);
    expect(card.forestRatio).toBeCloseTo(5.5 / 10.5, 3);
    expect(card.forestRatio).not.toBeCloseTo(35 / 30);
    expect(forestRatioLabel('LST')).toContain('gap closed');
  });

  it('puts the pit on the wrong side of the difference', () => {
    // The pit is hotter, so the mined cohort minus the pit is negative, which
    // for LST is the favourable direction.
    expect(card.pitDifference).toBeLessThan(0);
  });
});

describe('indicatorCard with missing data', () => {
  it('reports nulls rather than zeros when nothing was published', () => {
    const card = indicatorCard(snapshotFor('NDVI', { gongoni_forest: 0.8 }));
    expect(card.latest).toBeNull();
    expect(card.pitDifference).toBeNull();
    expect(card.leadingZone).toBeNull();
    expect(card.baselineRatio).toBeNull();
  });
});

describe('executiveSummary', () => {
  const snapshots = [
    snapshotFor('NDVI', {
      central_dune: 0.5,
      bumamani: 0.3,
      gongoni_forest: 0.8,
      mine: 0.05,
    }),
  ];
  const input = {
    snapshots,
    period: [2013, 2026] as [number, number],
    changeRows: [],
    changeInterval: { from: 2013, to: 2026 },
    validation: null,
  };

  it('states the scope before any number', () => {
    const scope = scopeParagraph(input);
    expect(scope).toContain('2 rehabilitated mined blocks');
    expect(scope).toContain('1 natural reference forest');
    expect(scope).toContain('2013–2026');
  });

  it('says the contrast areas are excluded from recovery measures', () => {
    expect(scopeParagraph(input)).toContain('excluded from every recovery measure');
  });

  it('names the benchmark beside every ratio it gives', () => {
    // A bare "62 % recovered" would be indefensible: the same zone reads
    // differently against forest and against its own baseline.
    const text = parameterParagraph(snapshots[0]);
    expect(text).toContain('their own pre-mining mean');
    expect(text).toContain('of forest level');
  });

  it('says which comparison is the fairer test', () => {
    expect(parameterParagraph(snapshots[0])).toContain('fairer');
  });

  it('never claims recovery has succeeded or failed', () => {
    const text = executiveSummary(input).join(' ').toLowerCase();
    for (const banned of ['successful', 'succeeded', 'fully recovered', 'restored to']) {
      expect(text).not.toContain(banned);
    }
  });

  it('always prints the limits of what the measures mean', () => {
    // Printed even when nothing is flagged: a caveat that appears only on bad
    // years teaches the reader that its absence means the data is sound.
    const caution = cautionParagraph(input);
    expect(caution).toContain('do not measure');
    expect(caution).toContain('species composition');
  });

  it('reports a structural coverage gap with the zone that has it', () => {
    const validation = {
      dataQuality: {
        lowQualityThreshold: 0.7,
        rows: [],
        coverageCeiling: {
          central_dune: { NDVI: 100, LST: 39.6, structuralGap: ['LST'] },
          bumamani: { NDVI: 100, LST: 99.8, structuralGap: [] },
        },
      },
    } as unknown as ValidationPayload;
    const caution = cautionParagraph({ ...input, validation });
    expect(caution).toContain('central_dune (LST)');
    expect(caution).not.toContain('bumamani');
    expect(caution).toContain('not only on cloudy ones');
  });

  it('says so rather than inventing a figure when a year has no data', () => {
    const empty = [snapshotFor('NDVI', { gongoni_forest: 0.8 })];
    const text = parameterParagraph(empty[0]);
    expect(text).toContain('cannot be summarised');
  });
});
