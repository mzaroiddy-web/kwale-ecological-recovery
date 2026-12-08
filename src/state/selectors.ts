/**
 * Derived views of the state. Pure functions, so the components stay thin and
 * every panel reads the same numbers.
 */
import {
  FORECAST_DISCLAIMER,
  MIN_YEARS_FOR_FORECAST,
  forecastCohort,
  forecastZone,
  lowerIsBetter,
  type ForecastResult,
} from '../services/forecast';
import { LOW_QUALITY_THRESHOLD, MINING_START_YEAR } from '../config/app';
import { ZONES, type ZoneConfig, type ZoneType } from '../config/zones';
import { collapseClassPct } from '../services/change';
import type { StatRow } from '../services/IndexService';
import { recoveryRatio } from '../utils/recovery';
import { sensSlope } from '../utils/sens';
import { validFraction } from '../utils/format';
import type { AppState, ZoneFeatureInfo } from './appState';

/** A zone as the UI needs it: registry entry plus whatever the GeoJSON says. */
export interface ZoneView {
  id: string;
  name: string;
  type: ZoneType;
  color: string;
  /** Declared available AND actually present in zones.geojson. */
  drawn: boolean;
  /** Declared available in the registry. */
  declaredAvailable: boolean;
  /** Listed but without a boundary yet. */
  pending: boolean;
  areaHa: number | null;
  /** Documented rehabilitation year from zones.geojson, when there is one. */
  rehabYear: number | null;
  /** Year the engine inferred from the imagery (meta.rehabYearInferred). */
  rehabYearInferred: number | null;
  /** The year actually used, and where it came from. */
  rehabYearUsed: number | null;
  rehabYearSource: 'recorded' | 'inferred' | 'undetected' | 'assumed';
}

export function zoneViews(state: AppState): ZoneView[] {
  const byId = new Map(state.zoneFeatures.map((f) => [f.zoneId, f]));
  const inferred = state.meta?.rehabYearInferred ?? {};
  return ZONES.map((config) =>
    buildZoneView(config, byId.get(config.id), inferred[config.id] ?? null, inferred),
  );
}

function buildZoneView(
  config: ZoneConfig,
  feature: ZoneFeatureInfo | undefined,
  inferredYear: number | null,
  inferredLookup: Record<string, number | null> = {},
): ZoneView {
  const present = Boolean(feature);
  const drawn = config.available && present;
  const recorded = feature?.rehabYear ?? config.rehabYear;
  const inferred = inferredYear;

  // A documented year always wins; otherwise use the engine's inference, and
  // fall back to the assumed mining start only when neither exists.
  const used = recorded ?? inferred ?? (config.type === 'mined' ? MINING_START_YEAR : null);

  // "undetected" is distinct from "assumed": the engine looked and found no
  // sustained recovery, which is a result, not a missing value.
  const engineLooked = Object.prototype.hasOwnProperty.call(
    inferredLookup,
    config.id,
  );
  const source: ZoneView['rehabYearSource'] =
    recorded !== null && recorded !== undefined
      ? 'recorded'
      : inferred !== null
        ? 'inferred'
        : engineLooked
          ? 'undetected'
          : 'assumed';

  return {
    id: config.id,
    name: feature?.name ?? config.name,
    type: feature?.type ?? config.type,
    color: config.color,
    drawn,
    declaredAvailable: config.available,
    pending: !drawn,
    areaHa: feature?.areaHa ?? config.nominalAreaHa,
    rehabYear: recorded ?? null,
    rehabYearInferred: inferred,
    rehabYearUsed: used,
    rehabYearSource: source,
  };
}

/** Zones that are drawn on the map and charted. */
export function drawnZones(state: AppState): ZoneView[] {
  return zoneViews(state).filter((z) => z.drawn);
}

export function drawnZoneIds(state: AppState): string[] {
  return drawnZones(state).map((z) => z.id);
}

export function referenceZones(state: AppState): ZoneView[] {
  return drawnZones(state).filter((z) => z.type === 'reference');
}

export function minedZones(state: AppState): ZoneView[] {
  return drawnZones(state).filter((z) => z.type === 'mined');
}

export function zoneView(state: AppState, zoneId: string | null): ZoneView | null {
  if (!zoneId) return null;
  return zoneViews(state).find((z) => z.id === zoneId) ?? null;
}

/** Rows restricted to zones that are actually drawn. */
export function chartableRows(state: AppState, rows: StatRow[] = state.seriesRows): StatRow[] {
  const ids = new Set(drawnZoneIds(state));
  return rows.filter((row) => ids.has(row.zoneId));
}

export function statRow(rows: StatRow[], zoneId: string, year?: number): StatRow | null {
  return (
    rows.find((row) => row.zoneId === zoneId && (year === undefined || row.year === year)) ?? null
  );
}

/** True when the valid-pixel share falls below the quality threshold. */
export function isLowQuality(
  row: StatRow | null | undefined,
  threshold = LOW_QUALITY_THRESHOLD,
): boolean {
  if (!row) return false;
  const fraction = validFraction(row.validPixels, row.totalPixels);
  return fraction !== null && fraction < threshold;
}

export function lowQualityYears(state: AppState): number[] {
  const threshold = state.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;
  const years = new Set<number>();
  for (const row of chartableRows(state)) {
    if (isLowQuality(row, threshold)) years.add(row.year);
  }
  return [...years].sort((a, b) => a - b);
}

// ---------------------------------------------------------------------------
// Figure 1: mean per zone over time
// ---------------------------------------------------------------------------

export interface SeriesPoint {
  zoneId: string;
  zoneName: string;
  type: ZoneType;
  color: string;
  year: number;
  mean: number | null;
  sd: number | null;
  lowQuality: boolean;
}

export function trendSeries(state: AppState): SeriesPoint[] {
  const threshold = state.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;
  const zones = new Map(drawnZones(state).map((z) => [z.id, z]));
  return chartableRows(state)
    .map((row) => {
      const zone = zones.get(row.zoneId);
      if (!zone) return null;
      return {
        zoneId: row.zoneId,
        zoneName: zone.name,
        type: zone.type,
        color: zone.color,
        year: row.year,
        mean: row.mean,
        sd: row.sd,
        lowQuality: isLowQuality(row, threshold),
      } satisfies SeriesPoint;
    })
    .filter((p): p is SeriesPoint => p !== null)
    .sort((a, b) => a.zoneId.localeCompare(b.zoneId) || a.year - b.year);
}

/** Per-year min/max/mean across the reference forests, for the shaded band. */
export interface ReferenceBandPoint {
  year: number;
  min: number;
  max: number;
  mean: number;
  n: number;
}

export function referenceBand(state: AppState): ReferenceBandPoint[] {
  const refIds = new Set(referenceZones(state).map((z) => z.id));
  if (refIds.size === 0) return [];

  const byYear = new Map<number, number[]>();
  for (const row of chartableRows(state)) {
    if (!refIds.has(row.zoneId) || row.mean === null) continue;
    const list = byYear.get(row.year) ?? [];
    list.push(row.mean);
    byYear.set(row.year, list);
  }

  return [...byYear.entries()]
    .map(([year, values]) => ({
      year,
      min: Math.min(...values),
      max: Math.max(...values),
      mean: values.reduce((sum, v) => sum + v, 0) / values.length,
      n: values.length,
    }))
    .sort((a, b) => a.year - b.year);
}

/** Reference means for one year, used by the recovery ratio. */
export function referenceMeansForYear(state: AppState, year: number): Array<number | null> {
  const refIds = new Set(referenceZones(state).map((z) => z.id));
  return chartableRows(state)
    .filter((row) => refIds.has(row.zoneId) && row.year === year)
    .map((row) => row.mean);
}

// ---------------------------------------------------------------------------
// Figure 2: recovery ratio per mined zone over time
// ---------------------------------------------------------------------------

export interface RecoveryPoint {
  zoneId: string;
  zoneName: string;
  color: string;
  year: number;
  ratio: number | null;
  lowQuality: boolean;
}

export function recoverySeries(state: AppState): RecoveryPoint[] {
  const mined = minedZones(state);
  if (mined.length === 0 || referenceZones(state).length === 0) return [];

  const threshold = state.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;
  const rows = chartableRows(state);
  const refMeansByYear = new Map<number, Array<number | null>>();
  for (const year of state.years) {
    refMeansByYear.set(year, referenceMeansForYear(state, year));
  }

  const points: RecoveryPoint[] = [];
  for (const zone of mined) {
    for (const row of rows.filter((r) => r.zoneId === zone.id)) {
      points.push({
        zoneId: zone.id,
        zoneName: zone.name,
        color: zone.color,
        year: row.year,
        ratio: recoveryRatio(row.mean, refMeansByYear.get(row.year) ?? []),
        lowQuality: isLowQuality(row, threshold),
      });
    }
  }
  return points.sort((a, b) => a.zoneId.localeCompare(b.zoneId) || a.year - b.year);
}

/**
 * Fig. 3: each mined zone against its own pre-mining mean.
 *
 * The reference forests are closed-canopy and the dune blocks never were, so
 * the forest ratio cannot reach 1.0 however well rehabilitation goes. This
 * denominator is the zone itself before it was mined.
 */
export function baselineSeries(state: AppState): RecoveryPoint[] {
  const means = state.meta?.baseline?.means ?? {};
  const index = state.index;
  const threshold = state.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;
  const rows = chartableRows(state);

  const points: RecoveryPoint[] = [];
  for (const zone of minedZones(state)) {
    const denominator = means[zone.id]?.[index];
    if (!denominator || denominator <= 0) continue;
    for (const row of rows.filter((r) => r.zoneId === zone.id)) {
      points.push({
        zoneId: zone.id,
        zoneName: zone.name,
        color: zone.color,
        year: row.year,
        ratio: row.mean === null ? null : row.mean / denominator,
        lowQuality: isLowQuality(row, threshold),
      });
    }
  }
  return points.sort((a, b) => a.zoneId.localeCompare(b.zoneId) || a.year - b.year);
}

/** Both ratios for one zone in one year, for the comparison table. */
export function ratiosForYear(
  state: AppState,
  zoneId: string,
  year: number,
): { reference: number | null; baseline: number | null } {
  const zone = minedZones(state).find((z) => z.id === zoneId);
  if (!zone) return { reference: null, baseline: null };

  const row = statRow(chartableRows(state), zoneId, year);
  if (!row || row.mean === null) return { reference: null, baseline: null };

  const reference =
    referenceZones(state).length > 0
      ? recoveryRatio(row.mean, referenceMeansForYear(state, year))
      : null;

  const denominator = state.meta?.baseline?.means?.[zoneId]?.[state.index];
  const baseline = denominator && denominator > 0 ? row.mean / denominator : null;

  return { reference, baseline };
}

/** Sen's slope per mined zone since its rehabilitation year. */
export interface SlopeRow {
  zoneId: string;
  zoneName: string;
  color: string;
  /** Year the trend is computed from. */
  sinceYear: number;
  /** Where that year came from: zones.geojson, the engine, or the fallback. */
  sinceSource: ZoneView['rehabYearSource'];
  slope: number | null;
  n: number;
}

export function slopeTable(state: AppState): SlopeRow[] {
  const rows = chartableRows(state);
  return minedZones(state).map((zone) => {
    const sinceYear = zone.rehabYearUsed ?? MINING_START_YEAR;
    const zoneRows = rows
      .filter((row) => row.zoneId === zone.id && row.year >= sinceYear)
      .sort((a, b) => a.year - b.year);
    const usable = zoneRows.filter((row) => row.mean !== null);
    return {
      zoneId: zone.id,
      zoneName: zone.name,
      color: zone.color,
      sinceYear,
      sinceSource: zone.rehabYearSource,
      slope: sensSlope(
        zoneRows.map((row) => row.year),
        zoneRows.map((row) => row.mean),
      ),
      n: usable.length,
    };
  });
}

// ---------------------------------------------------------------------------
// Data tab
// ---------------------------------------------------------------------------

export interface DataTableRow {
  zoneId: string;
  zoneName: string;
  type: ZoneType;
  color: string;
  year: number;
  index: string;
  mean: number | null;
  sd: number | null;
  validPixels: number;
  totalPixels: number;
  validFraction: number | null;
  scenesUsed: number | null;
  lowQuality: boolean;
}

export function dataTableRows(state: AppState): DataTableRow[] {
  const threshold = state.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;
  const zones = new Map(drawnZones(state).map((z) => [z.id, z]));
  return chartableRows(state)
    .map((row) => {
      const zone = zones.get(row.zoneId);
      const scenes = state.scenes[row.year];
      return {
        zoneId: row.zoneId,
        zoneName: zone?.name ?? row.zoneId,
        type: zone?.type ?? 'mined',
        color: zone?.color ?? '#5F5F5A',
        year: row.year,
        index: row.index,
        mean: row.mean,
        sd: row.sd,
        validPixels: row.validPixels,
        totalPixels: row.totalPixels,
        validFraction: validFraction(row.validPixels, row.totalPixels),
        scenesUsed: scenes ? scenes.length : null,
        lowQuality: isLowQuality(row, threshold),
      } satisfies DataTableRow;
    })
    .sort((a, b) => a.zoneName.localeCompare(b.zoneName) || a.year - b.year);
}

/** Any request still in flight? Drives the global loading indicator. */
export function isBusy(state: AppState): boolean {
  return (
    state.metaStatus === 'loading' ||
    state.geoStatus === 'loading' ||
    state.statsStatus === 'loading' ||
    state.seriesStatus === 'loading' ||
    state.chirpsStatus === 'loading' ||
    state.compareStatsStatus === 'loading' ||
    state.tilePrimary.status === 'loading' ||
    state.tileCompare.status === 'loading' ||
    state.surfacePrimary.status === 'loading' ||
    state.surfaceCompare.status === 'loading'
  );
}

/** First blocking error message, if any. */
export function firstError(state: AppState): string | null {
  return state.geoError ?? state.metaError ?? state.statsError ?? state.seriesError ?? null;
}

// ---------------------------------------------------------------------------
// Forecast: trend extrapolation for mined zones and the mined cohort
// ---------------------------------------------------------------------------

export interface ForecastOptions {
  horizonYear: number;
  /** '__REHAB_MEAN__' for the mined-zones cohort, or a specific ZoneView.id */
  focusZoneId: string;
}

export interface ForecastParityRow {
  zoneId: string;
  zoneName: string;
  color: string;
  isCohort: boolean;
  lastObserved: number | null;
  projectedHorizon: number | null;
  /** Index units per year, from the fit. */
  annualRate: number;
  /** Good-quality years the fit used. */
  n: number;
  status: ForecastResult['status'];
  /** Parity against the zone's own pre-mining baseline, and against the forests. */
  forecast: ForecastResult;
}

export interface ForecastViewModel {
  index: AppState['index'];
  isLst: boolean;
  horizonYear: number;
  lastHistYear: number;
  /** Mean of the reference forests for this index. */
  forestBenchmark: number | null;
  focusZoneId: string;
  focusZoneName: string;
  observed: { year: number; value: number | null }[];
  forecast: ForecastResult;
  lastObserved: number | null;
  projectedHorizon: number | null;
  availableZones: { id: string; name: string }[];
  parityRows: ForecastParityRow[];
  disclaimer: string;
  minYears: number;
}

function lastNonNull(values: Array<number | null>): number | null {
  for (let i = values.length - 1; i >= 0; i -= 1) {
    const v = values[i];
    if (v !== null && Number.isFinite(v)) return v;
  }
  return null;
}

/**
 * Good-quality observations for one zone and the active index.
 *
 * Quality matters more here than anywhere else in the app: a cloud-degraded
 * year pulls the fitted slope, and the slope is the entire projection.
 */
function goodObservations(rows: StatRow[], zoneId: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const row of rows) {
    if (row.zoneId !== zoneId || row.mean === null || !Number.isFinite(row.mean)) continue;
    if (isLowQuality(row)) continue;
    out.push([row.year, row.mean]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/**
 * Projections for the mined zones and the mined cohort.
 *
 * Rainfall is deliberately absent. The previous model multiplied the projection
 * by a rainfall scenario calibrated from a regression of index on anomaly; that
 * treated a correlation across years as a causal lever the user could pull, and
 * it let the chart respond to a slider rather than to the data. Rainfall is
 * shown as its own regional series instead.
 *
 * CHIRPS is likewise not projected. It is a context measurement for the study
 * area, not a zone recovery trajectory, and extrapolating a rainfall anomaly
 * would be a weather forecast this project has no business making.
 */
export function forecastViewModel(
  state: AppState,
  opts: ForecastOptions,
): ForecastViewModel | null {
  const index = state.index;
  // Only the zone indices have recovery trajectories.
  if (index === 'CHIRPS') return null;

  const rows = chartableRows(state);
  const mined = minedZones(state);
  const histYears = [...state.years].sort((a, b) => a - b);
  if (histYears.length === 0 || mined.length === 0) return null;

  const lastHistYear = histYears[histYears.length - 1];
  const isLst = lowerIsBetter(index);

  // Reference forest benchmark: the mean across the reference forests and years.
  const refBand = referenceBand(state);
  const forestBenchmark =
    refBand.length > 0
      ? refBand.reduce((sum, p) => sum + p.mean, 0) / refBand.length
      : null;

  const baselineMeans = state.meta?.baseline?.means ?? {};
  const baselineFor = (zoneId: string): number | null => {
    const v = baselineMeans[zoneId]?.[index];
    return Number.isFinite(v) ? (v as number) : null;
  };

  const members = mined.map((zone) => ({
    zone,
    observations: goodObservations(rows, zone.id),
    rehabYear: zone.rehabYearUsed,
  }));

  // The cohort baseline is the mean of its members' baselines, so the cohort is
  // measured against the same pre-mining reference its members are.
  const memberBaselines = mined
    .map((z) => baselineFor(z.id))
    .filter((v): v is number => v !== null);
  const cohortBaseline = memberBaselines.length
    ? memberBaselines.reduce((s, v) => s + v, 0) / memberBaselines.length
    : null;

  const cohortForecast = forecastCohort(
    members.map((m) => ({ zoneId: m.zone.id, observations: m.observations, rehabYear: m.rehabYear })),
    index, opts.horizonYear, cohortBaseline, forestBenchmark,
  );

  const zoneProjections = members.map((m) => ({
    zone: m.zone,
    observations: m.observations,
    forecast: forecastZone({
      zoneId: m.zone.id, index, observations: m.observations,
      rehabYear: m.rehabYear, horizonYear: opts.horizonYear,
      baseline: baselineFor(m.zone.id), forestBenchmark,
    }),
  }));

  const focusMatch =
    opts.focusZoneId === '__REHAB_MEAN__'
      ? null
      : zoneProjections.find((z) => z.zone.id === opts.focusZoneId) ?? null;

  const focusZoneId = focusMatch ? focusMatch.zone.id : '__REHAB_MEAN__';
  const focusZoneName = focusMatch ? focusMatch.zone.name : 'Rehabilitated dunes mean';
  const focusForecast = focusMatch ? focusMatch.forecast : cohortForecast;

  // Observed series for the focus selection: every year on record, so the
  // reader sees the whole history and not only the span the line was fitted to.
  const focusObserved = focusMatch
    ? histYears.map((year) => ({
        year,
        value: rows.find((r) => r.zoneId === focusMatch.zone.id && r.year === year)?.mean ?? null,
      }))
    : histYears.map((year) => {
        const vals = rows
          .filter((r) => mined.some((z) => z.id === r.zoneId) && r.year === year && r.mean !== null)
          .map((r) => r.mean as number);
        return { year, value: vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null };
      });

  const horizonOf = (f: ForecastResult): number | null => {
    const last = f.points[f.points.length - 1];
    return last ? last.value : null;
  };

  const parityRows: ForecastParityRow[] = [
    {
      zoneId: '__REHAB_MEAN__',
      zoneName: 'Rehabilitated dunes mean (cohort)',
      color: '#1A664D',
      isCohort: true,
      lastObserved: lastNonNull(focusObserved.map((p) => p.value)),
      projectedHorizon: horizonOf(cohortForecast),
      annualRate: cohortForecast.slope,
      n: cohortForecast.n,
      status: cohortForecast.status,
      forecast: cohortForecast,
    },
    ...zoneProjections.map((z) => ({
      zoneId: z.zone.id,
      zoneName: z.zone.name,
      color: z.zone.color,
      isCohort: false,
      lastObserved: z.observations.length ? z.observations[z.observations.length - 1][1] : null,
      projectedHorizon: horizonOf(z.forecast),
      annualRate: z.forecast.slope,
      n: z.forecast.n,
      status: z.forecast.status,
      forecast: z.forecast,
    })),
  ];

  return {
    index,
    isLst,
    horizonYear: opts.horizonYear,
    lastHistYear,
    forestBenchmark,
    focusZoneId,
    focusZoneName,
    observed: focusObserved,
    forecast: focusForecast,
    lastObserved: lastNonNull(focusObserved.map((p) => p.value)),
    projectedHorizon: horizonOf(focusForecast),
    availableZones: mined.map((z) => ({ id: z.id, name: z.name })),
    parityRows,
    disclaimer: FORECAST_DISCLAIMER,
    minYears: MIN_YEARS_FOR_FORECAST,
  };
}

// ---------------------------------------------------------------------------
// Epoch-to-epoch change
// ---------------------------------------------------------------------------

export interface ChangeTableRow {
  zoneId: string;
  zoneName: string;
  color: string;
  type: ZoneType;
  /** Mean delta in the index's own units and sign, as the engine computed it. */
  meanDelta: number | null;
  /** Share of the zone's valid pixels that got worse, held, got better. */
  loss: number | null;
  stable: number | null;
  gain: number | null;
  validPixels: number;
}

/**
 * The change table for the selected index and interval.
 *
 * Ordered by the zone registry rather than by magnitude, so the rows sit in
 * the same order as the zone list and the legend: a reader comparing the table
 * with the map should not have to re-find each zone.
 */
export function changeTableRows(state: AppState): ChangeTableRow[] {
  const interval = state.changeInterval;
  if (!interval) return [];
  const zones = drawnZones(state);
  const byZone = new Map(
    state.changeRows
      .filter(
        (row) =>
          row.index === state.index &&
          row.from === interval.from &&
          row.to === interval.to,
      )
      .map((row) => [row.zoneId, row]),
  );

  const out: ChangeTableRow[] = [];
  for (const zone of zones) {
    const row = byZone.get(zone.id);
    if (!row) continue;
    const { loss, stable, gain } = collapseClassPct(row.classPct);
    out.push({
      zoneId: zone.id,
      zoneName: zone.name,
      color: zone.color,
      type: zone.type,
      meanDelta: row.meanDelta,
      loss,
      stable,
      gain,
      validPixels: row.validPixels,
    });
  }
  return out;
}

/** The epoch windows the selected change layer actually averaged. */
export function changeEpochWindows(state: AppState): Record<string, number[]> {
  const fromLayer = state.changeSurface.surface?.epochWindows;
  if (fromLayer && Object.keys(fromLayer).length > 0) return fromLayer;
  return state.meta?.change?.epochWindows ?? {};
}

/** Does the engine treat a rise in this index as degradation? */
export function changeIsInverted(state: AppState): boolean {
  return Boolean(state.meta?.change?.inverted?.[state.index]);
}

// ---------------------------------------------------------------------------
// Zone x year matrix, and net change across the period
// ---------------------------------------------------------------------------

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

/** Years inside the period filter, ascending. */
export function periodYears(state: AppState): number[] {
  const [lo, hi] = state.period;
  return state.years.filter((year) => year >= lo && year <= hi);
}

/**
 * Every zone-year in the period as one cell, including the missing ones.
 *
 * The gaps are the point: a matrix drawn only from the rows that exist would
 * show a zone with half its years absent as though it had been measured
 * throughout, and the blank cells are where the Central Dune thermal coverage
 * gap becomes visible at a glance.
 */
export function matrixCells(state: AppState): MatrixCell[] {
  const threshold = state.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;
  const years = periodYears(state);
  const rows = new Map(
    chartableRows(state).map((row) => [`${row.zoneId}:${row.year}`, row]),
  );

  const cells: MatrixCell[] = [];
  for (const zone of drawnZones(state)) {
    for (const year of years) {
      const row = rows.get(`${zone.id}:${year}`);
      cells.push({
        zoneId: zone.id,
        zoneName: zone.name,
        type: zone.type,
        year,
        mean: row?.mean ?? null,
        lowQuality: isLowQuality(row, threshold),
        // A row that exists with a null mean is a withheld value, not an
        // unobserved year: the engine looked and declined to publish it.
        withheld: row !== undefined && row.mean === null,
      });
    }
  }
  return cells;
}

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
 * Net change per zone across the period: last good year minus first good year.
 *
 * Deliberately the endpoints of the period rather than a fitted slope. This
 * chart sits beside the matrix and has to answer the same question the matrix
 * is being read for -- "is it higher at the right-hand end than the left?" --
 * and a trend line would answer a different one. The Sen's slope table and the
 * forecast panel are where a rate belongs.
 *
 * Low-quality years are used only when a zone has nothing better: dropping
 * them outright would silently shorten one zone's window against another's.
 */
export function netChangeRows(state: AppState): NetChangeRow[] {
  const threshold = state.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;
  const [lo, hi] = state.period;
  const out: NetChangeRow[] = [];

  for (const zone of drawnZones(state)) {
    const rows = chartableRows(state)
      .filter(
        (row) =>
          row.zoneId === zone.id &&
          row.year >= lo &&
          row.year <= hi &&
          row.mean !== null,
      )
      .sort((a, b) => a.year - b.year);
    if (rows.length < 2) continue;

    const good = rows.filter((row) => !isLowQuality(row, threshold));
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
// Cohort comparison: rehabilitated dunes against forest and against the pit
// ---------------------------------------------------------------------------

/** The three groups the cohort chart compares, in drawing order. */
export type CohortId = 'mined' | 'reference' | 'active_mine';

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
  /** How many zones contributed. */
  n: number;
  lowQuality: boolean;
}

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

/**
 * One line per group: the rehabilitated dunes, the reference forests and the
 * active pit.
 *
 * The means are unweighted across zones rather than area-weighted. South Dune
 * is nine times Bumamani, so weighting by area would make the cohort line very
 * nearly South Dune's own line under a label that claims to describe four
 * blocks. Each block is one rehabilitation outcome and counts once.
 */
export function cohortSeries(state: AppState): CohortPoint[] {
  const threshold = state.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;
  const zones = drawnZones(state);
  const members: Record<CohortId, Set<string>> = {
    mined: new Set(zones.filter((z) => z.type === 'mined').map((z) => z.id)),
    reference: new Set(zones.filter((z) => z.type === 'reference').map((z) => z.id)),
    active_mine: new Set(zones.filter((z) => z.type === 'active_mine').map((z) => z.id)),
  };

  const rows = chartableRows(state);
  const out: CohortPoint[] = [];

  for (const cohortId of ['mined', 'reference', 'active_mine'] as CohortId[]) {
    const ids = members[cohortId];
    if (ids.size === 0) continue;
    for (const year of periodYears(state)) {
      const theseRows = rows.filter(
        (row) => row.year === year && ids.has(row.zoneId) && row.mean !== null,
      );
      const values = theseRows.map((row) => row.mean as number);
      out.push({
        cohortId,
        label: COHORT_LABEL[cohortId],
        color: COHORT_COLOR[cohortId],
        year,
        mean:
          values.length > 0
            ? values.reduce((sum, v) => sum + v, 0) / values.length
            : null,
        min: values.length > 1 ? Math.min(...values) : null,
        max: values.length > 1 ? Math.max(...values) : null,
        n: values.length,
        lowQuality: theseRows.some((row) => isLowQuality(row, threshold)),
      });
    }
  }
  return out;
}
