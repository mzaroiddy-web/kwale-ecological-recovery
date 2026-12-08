/**
 * Status snapshot: what the report would have said if it had been produced in
 * the status year.
 *
 * The central rule is the cut: **no value computed here may depend on data
 * after the status year.** Every row, trend and figure series is derived from
 * `rowsUpTo`, which is filtered once, at the top.
 *
 * Pure functions over plain data: no DOM, no store, no service.
 */

import { LOW_QUALITY_THRESHOLD } from '../config/app';
import { MIN_YEARS_FOR_TREND, recoveryClassFor, type RecoveryClass } from '../config/report';
import type { IndexName, MetaResponse, StatRow } from '../services/IndexService';
import { sensSlope } from '../utils/sens';
import { mannKendall, type MannKendallResult } from './stats';

export type { ZoneType } from '../config/zones';
import type { ZoneType } from '../config/zones';

/** The zone facts the snapshot needs, independent of the UI's ZoneView. */
export interface SnapshotZone {
  id: string;
  name: string;
  type: ZoneType;
  color: string;
  areaHa: number | null;
}

export type Phase =
  | 'reference'
  /**
   * The active pit and the tailings facility. Neither is recovering, so
   * neither gets a rehabilitation phase, a baseline ratio or a recovery
   * class: they are charted as contrasts and nothing more is claimed.
   */
  | 'contrast'
  | 'baseline-period'
  | 'disturbed'
  | 'rehabilitating'
  | 'not-detected';

export interface StatusRow {
  zoneId: string;
  zoneName: string;
  zoneType: ZoneType;
  color: string;
  areaHa: number | null;

  phase: Phase;
  phaseLabel: string;
  /** Years since the inferred rehabilitation start, counting that year as 1. */
  rehabYearNumber: number | null;
  rehabYear: number | null;

  mean: number | null;
  sd: number | null;
  validFraction: number | null;
  validPixels: number;
  totalPixels: number;
  scenesUsed: number | null;
  lowQuality: boolean;

  /** Zone mean divided by its own pre-mining baseline mean. */
  baselineRatio: number | null;
  baselineMean: number | null;
  /** Zone mean divided by the mean of the reference forests, same year. */
  forestRatio: number | null;

  /** Change since the previous good-quality year, and that year. */
  changeSincePrevious: number | null;
  previousGoodYear: number | null;
  /** Change since the inferred rehabilitation start. */
  changeSinceRehab: number | null;

  /** Sen's slope per year from the rehab start to the status year. */
  slope: number | null;
  trend: MannKendallResult | null;
  trendYears: number;

  recoveryClass: RecoveryClass | null;
}

export interface StatusSnapshot {
  index: IndexName;
  statusYear: number;
  /** First year of the series, for the "uses data from X to Y only" line. */
  firstYear: number;
  /** Rows kept after the cut; every figure must draw from these. */
  rowsUpTo: StatRow[];
  years: number[];
  zones: StatusRow[];
  baselineYears: [number, number] | null;
  statusYearIsLowQuality: boolean;
  /** Nearest good-quality year to offer as a one-click switch. */
  nearestGoodYear: number | null;
}

export interface SnapshotInput {
  index: IndexName;
  statusYear: number;
  /** The full series; this function does the cutting. */
  rows: StatRow[];
  zones: SnapshotZone[];
  meta: MetaResponse | null;
  /** Scene counts per year, used for the "scenes used" column. */
  scenesByYear?: Record<number, number>;
}

function isGood(row: StatRow, threshold: number): boolean {
  return (
    row.mean !== null &&
    row.totalPixels > 0 &&
    row.validPixels >= threshold * row.totalPixels
  );
}

function validFractionOf(row: StatRow): number | null {
  return row.totalPixels > 0 ? row.validPixels / row.totalPixels : null;
}

/** Good-quality (year, mean) pairs for one zone, ascending. */
function goodSeries(
  rows: StatRow[],
  zoneId: string,
  threshold: number,
): Array<[number, number]> {
  return rows
    .filter((r) => r.zoneId === zoneId && isGood(r, threshold))
    .map((r) => [r.year, r.mean as number] as [number, number])
    .sort((a, b) => a[0] - b[0]);
}

function phaseLabelFor(phase: Phase, rehabYearNumber: number | null): string {
  switch (phase) {
    case 'reference':
      return 'Reference';
    case 'contrast':
      return 'Contrast (not under rehabilitation)';
    case 'baseline-period':
      return 'Pre-mining baseline period';
    case 'disturbed':
      return 'Disturbed (before inferred rehabilitation)';
    case 'rehabilitating':
      return `Rehabilitation: year ${rehabYearNumber ?? '—'}`;
    case 'not-detected':
      return 'Rehabilitation not yet detected';
  }
}

/**
 * Build the snapshot.
 *
 * Everything downstream reads `rowsUpTo`, never the input rows, so the cut
 * cannot be bypassed by accident.
 */
export function buildStatusSnapshot(input: SnapshotInput): StatusSnapshot {
  const { index, statusYear, zones, meta } = input;
  const threshold = meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;

  // ---- the cut -----------------------------------------------------------
  const rowsUpTo = input.rows
    .filter((row) => row.index === index && row.year <= statusYear)
    .sort((a, b) => a.zoneId.localeCompare(b.zoneId) || a.year - b.year);

  const years = [...new Set(rowsUpTo.map((r) => r.year))].sort((a, b) => a - b);
  const firstYear = years[0] ?? statusYear;

  const baselineYearsRaw = meta?.baseline?.years;
  const baselineYears: [number, number] | null =
    baselineYearsRaw && baselineYearsRaw.length >= 2
      ? [Number(baselineYearsRaw[0]), Number(baselineYearsRaw[1])]
      : null;

  const inferred = meta?.rehabYearInferred ?? {};
  const baselineMeans = meta?.baseline?.means ?? {};

  // Reference-forest mean in the status year, the denominator of the forest ratio.
  const referenceIds = new Set(zones.filter((z) => z.type === 'reference').map((z) => z.id));
  const referenceMeans = rowsUpTo
    .filter((r) => r.year === statusYear && referenceIds.has(r.zoneId) && r.mean !== null)
    .map((r) => r.mean as number);
  const forestMean =
    referenceMeans.length > 0
      ? referenceMeans.reduce((sum, v) => sum + v, 0) / referenceMeans.length
      : null;

  const supportsVegClasses = index === 'NDVI' || index === 'SAVI';

  const statusRows: StatusRow[] = zones.map((zone) => {
    const row = rowsUpTo.find((r) => r.zoneId === zone.id && r.year === statusYear) ?? null;
    const series = goodSeries(rowsUpTo, zone.id, threshold);

    const mean = row?.mean ?? null;
    const fraction = row ? validFractionOf(row) : null;
    const lowQuality = fraction !== null && fraction < threshold;

    // Rehabilitation year, but only if the engine detected it at or before the
    // status year: a later detection was not knowable in the status year.
    const inferredRaw = inferred[zone.id] ?? null;
    const rehabYear = inferredRaw !== null && inferredRaw <= statusYear ? inferredRaw : null;

    let phase: Phase;
    if (zone.type === 'reference') {
      phase = 'reference';
    } else if (zone.type !== 'mined') {
      // An active pit has not begun recovering and a tailings facility is
      // engineered infrastructure. Falling through to the mined branches here
      // would print "Rehabilitation: year 12" for ground still being worked.
      phase = 'contrast';
    } else if (baselineYears && statusYear >= baselineYears[0] && statusYear <= baselineYears[1]) {
      phase = 'baseline-period';
    } else if (rehabYear === null) {
      phase = inferredRaw === null ? 'not-detected' : 'disturbed';
    } else {
      phase = statusYear >= rehabYear ? 'rehabilitating' : 'disturbed';
    }

    const rehabYearNumber =
      phase === 'rehabilitating' && rehabYear !== null ? statusYear - rehabYear + 1 : null;

    const baselineMean = baselineMeans[zone.id]?.[index] ?? null;
    const baselineRatio =
      mean !== null && baselineMean !== null && baselineMean > 0 ? mean / baselineMean : null;
    const forestRatio =
      mean !== null && forestMean !== null && forestMean > 0 ? mean / forestMean : null;

    // Previous good-quality year strictly before the status year.
    const earlier = series.filter(([year]) => year < statusYear);
    const previous = earlier.length > 0 ? earlier[earlier.length - 1] : null;
    const changeSincePrevious =
      mean !== null && previous !== null ? mean - previous[1] : null;

    const atRehab = rehabYear !== null ? series.find(([year]) => year === rehabYear) : undefined;
    const changeSinceRehab = mean !== null && atRehab ? mean - atRehab[1] : null;

    // Trend from the rehabilitation start to the status year.
    const trendSeries = rehabYear !== null ? series.filter(([year]) => year >= rehabYear) : [];
    const slope =
      trendSeries.length >= 2
        ? sensSlope(
            trendSeries.map(([year]) => year),
            trendSeries.map(([, value]) => value),
          )
        : null;
    const trend =
      trendSeries.length >= MIN_YEARS_FOR_TREND
        ? mannKendall(
            trendSeries.map(([, value]) => value),
            MIN_YEARS_FOR_TREND,
          )
        : null;

    return {
      zoneId: zone.id,
      zoneName: zone.name,
      zoneType: zone.type,
      color: zone.color,
      areaHa: zone.areaHa,

      phase,
      phaseLabel: phaseLabelFor(phase, rehabYearNumber),
      rehabYearNumber,
      rehabYear,

      mean,
      sd: row?.sd ?? null,
      validFraction: fraction,
      validPixels: row?.validPixels ?? 0,
      totalPixels: row?.totalPixels ?? 0,
      scenesUsed: input.scenesByYear?.[statusYear] ?? null,
      lowQuality,

      baselineRatio,
      baselineMean,
      forestRatio,

      changeSincePrevious,
      previousGoodYear: previous?.[0] ?? null,
      changeSinceRehab,

      slope,
      trend,
      trendYears: trendSeries.length,

      recoveryClass:
        zone.type === 'mined' && supportsVegClasses ? recoveryClassFor(baselineRatio) : null,
    };
  });

  // ---- data quality of the status year itself ---------------------------
  const statusYearRows = rowsUpTo.filter((r) => r.year === statusYear);
  const statusYearIsLowQuality =
    statusYearRows.length > 0 &&
    statusYearRows.some((r) => {
      const f = validFractionOf(r);
      return f !== null && f < threshold;
    });

  return {
    index,
    statusYear,
    firstYear,
    rowsUpTo,
    years,
    zones: statusRows,
    baselineYears,
    statusYearIsLowQuality,
    nearestGoodYear: statusYearIsLowQuality
      ? nearestGoodYear(input.rows, index, statusYear, threshold)
      : null,
  };
}

/**
 * The closest year with no low-quality zone, preferring the earlier one on a
 * tie so the suggestion never reaches past the status year unnecessarily.
 */
export function nearestGoodYear(
  rows: StatRow[],
  index: IndexName,
  statusYear: number,
  threshold = LOW_QUALITY_THRESHOLD,
): number | null {
  const byYear = new Map<number, StatRow[]>();
  for (const row of rows) {
    if (row.index !== index) continue;
    const list = byYear.get(row.year) ?? [];
    list.push(row);
    byYear.set(row.year, list);
  }

  const goodYears = [...byYear.entries()]
    .filter(
      ([, list]) =>
        list.length > 0 &&
        list.every((r) => {
          const f = validFractionOf(r);
          return f !== null && f >= threshold;
        }),
    )
    .map(([year]) => year);

  if (goodYears.length === 0) return null;

  return goodYears.reduce((best, year) => {
    const d = Math.abs(year - statusYear);
    const bestD = Math.abs(best - statusYear);
    if (d < bestD) return year;
    if (d === bestD) return Math.min(best, year);
    return best;
  });
}

/** Latest year in which no zone is flagged low quality. */
export function latestGoodYear(
  rows: StatRow[],
  index: IndexName,
  threshold = LOW_QUALITY_THRESHOLD,
): number | null {
  const years = [...new Set(rows.filter((r) => r.index === index).map((r) => r.year))].sort(
    (a, b) => b - a,
  );
  for (const year of years) {
    const list = rows.filter((r) => r.index === index && r.year === year);
    if (
      list.length > 0 &&
      list.every((r) => {
        const f = validFractionOf(r);
        return f !== null && f >= threshold;
      })
    ) {
      return year;
    }
  }
  return years[0] ?? null;
}
