/**
 * The zone-by-year matrix, net change, and the three-group cohort series, as
 * pure functions over rows and zones.
 *
 * These live here rather than in the state selectors because the report needs
 * exactly the same numbers from a different source: the panel reads the active
 * index out of the store, while the report builds several parameters at once
 * from series it fetched itself. One implementation, two callers -- the
 * alternative is two versions of "net change" that drift apart, and the report
 * is the artefact that gets cited.
 */

import type { ZoneType } from '../config/zones';
import type { StatRow } from '../services/IndexService';

/** The zone facts these functions need; a subset of both ZoneView and SnapshotZone. */
export interface PatternZone {
  id: string;
  name: string;
  type: ZoneType;
  color: string;
}

export interface PatternInput {
  rows: StatRow[];
  zones: PatternZone[];
  /** Years to report, ascending. Usually the period filter's years. */
  years: number[];
  /** Valid-pixel share below which a zone-year is flagged. */
  threshold: number;
}

function isLow(row: StatRow | undefined, threshold: number): boolean {
  if (!row || row.totalPixels <= 0) return false;
  return row.validPixels / row.totalPixels < threshold;
}

// ---------------------------------------------------------------------------
// Zone x year matrix

export interface MatrixCell {
  zoneId: string;
  zoneName: string;
  type: ZoneType;
  year: number;
  mean: number | null;
  lowQuality: boolean;
  /** True where the engine withheld the mean as computed from too few pixels. */
  withheld: boolean;
}

/**
 * Every zone-year as one cell, including the ones with no row.
 *
 * The gaps are the point: a matrix drawn only from the rows that exist would
 * show a zone with half its years absent as though it had been measured
 * throughout, and the blank cells are where a coverage gap becomes visible at
 * a glance rather than having to be inferred from a percentage column.
 */
export function matrixCellsFrom(input: PatternInput): MatrixCell[] {
  const byKey = new Map(input.rows.map((row) => [`${row.zoneId}:${row.year}`, row]));
  const cells: MatrixCell[] = [];
  for (const zone of input.zones) {
    for (const year of input.years) {
      const row = byKey.get(`${zone.id}:${year}`);
      cells.push({
        zoneId: zone.id,
        zoneName: zone.name,
        type: zone.type,
        year,
        mean: row?.mean ?? null,
        lowQuality: isLow(row, input.threshold),
        // A row that exists with a null mean is a withheld value, not an
        // unobserved year: the engine looked and declined to publish it.
        withheld: row !== undefined && row.mean === null,
      });
    }
  }
  return cells;
}

// ---------------------------------------------------------------------------
// Net change across the period

export interface NetChangeRow {
  zoneId: string;
  zoneName: string;
  color: string;
  type: ZoneType;
  firstYear: number;
  lastYear: number;
  firstMean: number;
  lastMean: number;
  /** lastMean - firstMean, in the index's own units and sign. */
  net: number;
  /** True where either endpoint came from a year flagged low quality. */
  lowQuality: boolean;
}

/**
 * Net change per zone: last good year minus first good year.
 *
 * Deliberately the endpoints of the period rather than a fitted slope. This
 * sits beside the matrix and has to answer the question the matrix is read
 * for -- "is it higher at the right-hand end than the left?" -- and a trend
 * line answers a different one. The Sen's slope table is where a rate belongs.
 *
 * Low-quality years are used only when a zone has nothing better: dropping
 * them outright would silently shorten one zone's window against another's,
 * so the row carries a flag instead.
 */
export function netChangeRowsFrom(input: PatternInput): NetChangeRow[] {
  if (input.years.length === 0) return [];
  const lo = input.years[0];
  const hi = input.years[input.years.length - 1];
  const out: NetChangeRow[] = [];

  for (const zone of input.zones) {
    const rows = input.rows
      .filter(
        (row) =>
          row.zoneId === zone.id && row.year >= lo && row.year <= hi && row.mean !== null,
      )
      .sort((a, b) => a.year - b.year);
    if (rows.length < 2) continue;

    const good = rows.filter((row) => !isLow(row, input.threshold));
    const usable = good.length >= 2 ? good : rows;
    const first = usable[0];
    const last = usable[usable.length - 1];
    if (first.year === last.year) continue;

    out.push({
      zoneId: zone.id,
      zoneName: zone.name,
      color: zone.color,
      type: zone.type,
      firstYear: first.year,
      lastYear: last.year,
      firstMean: first.mean as number,
      lastMean: last.mean as number,
      net: (last.mean as number) - (first.mean as number),
      lowQuality: good.length < 2,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Cohort comparison

/** The three groups the cohort chart compares, in drawing order. */
export type CohortId = 'mined' | 'reference' | 'active_mine';

export const COHORT_ORDER: CohortId[] = ['mined', 'reference', 'active_mine'];

export const COHORT_LABEL: Record<CohortId, string> = {
  mined: 'Rehabilitated dunes',
  reference: 'Reference forests',
  active_mine: 'Active mine pit',
};

/**
 * Deliberately not the zone colours: these are groups, not zones, and reusing
 * a member's colour would make the cohort line look like that one zone.
 */
export const COHORT_COLOR: Record<CohortId, string> = {
  mined: '#B45309',
  reference: '#065F46',
  active_mine: '#1A1A1A',
};

export interface CohortPoint {
  cohortId: CohortId;
  label: string;
  color: string;
  year: number;
  /** Unweighted mean across the group's zones; null where none reported. */
  mean: number | null;
  /** Spread across the group's zones, for the band. Null for a single zone. */
  min: number | null;
  max: number | null;
  n: number;
  lowQuality: boolean;
}

/**
 * One line per group: the rehabilitated dunes, the reference forests and the
 * active pit.
 *
 * The means are unweighted across zones rather than area-weighted. South Dune
 * is nine times Bumamani, so weighting by area would make the cohort line very
 * nearly South Dune's own line under a label that claims to describe four
 * blocks. Each block is one rehabilitation outcome and counts once.
 */
export function cohortSeriesFrom(input: PatternInput): CohortPoint[] {
  const members: Record<CohortId, Set<string>> = {
    mined: new Set(input.zones.filter((z) => z.type === 'mined').map((z) => z.id)),
    reference: new Set(input.zones.filter((z) => z.type === 'reference').map((z) => z.id)),
    active_mine: new Set(input.zones.filter((z) => z.type === 'active_mine').map((z) => z.id)),
  };

  const out: CohortPoint[] = [];
  for (const cohortId of COHORT_ORDER) {
    const ids = members[cohortId];
    if (ids.size === 0) continue;
    for (const year of input.years) {
      const theseRows = input.rows.filter(
        (row) => row.year === year && ids.has(row.zoneId) && row.mean !== null,
      );
      const values = theseRows.map((row) => row.mean as number);
      out.push({
        cohortId,
        label: COHORT_LABEL[cohortId],
        color: COHORT_COLOR[cohortId],
        year,
        mean:
          values.length > 0 ? values.reduce((sum, v) => sum + v, 0) / values.length : null,
        min: values.length > 1 ? Math.min(...values) : null,
        max: values.length > 1 ? Math.max(...values) : null,
        n: values.length,
        lowQuality: theseRows.some((row) => isLow(row, input.threshold)),
      });
    }
  }
  return out;
}
