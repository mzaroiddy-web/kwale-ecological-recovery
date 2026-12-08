/**
 * Trend extrapolation for mined zones and the mined cohort.
 *
 * NOT a process model. It fits one straight line by ordinary least squares to a
 * zone's good-quality years since its rehabilitation began, and extends that
 * line. It contains no vegetation growth model, no soil or seed-bank state, no
 * saturation ceiling and no rainfall response. A straight line will eventually
 * predict an NDVI above anything vegetation can reach, and nothing here stops
 * it: clamping the output would hide the extrapolation's failure rather than
 * fix it, and a reader who sees the line leave the plausible range learns
 * something true about how far it can be trusted.
 *
 * The previous implementation blended two slopes at fixed weights, clamped
 * values and slopes to hand-chosen bounds, damped the step towards an invented
 * ceiling, applied a rainfall multiplier, and built its interval from
 * `1.96 * sigma * sqrt(step * 0.45)`. None of those had a stated basis, and the
 * last is not a prediction interval at all. All of it is gone.
 *
 * Intervals here are 95% prediction intervals from the regression itself, using
 * the t distribution at the fit's own degrees of freedom.
 */
import { fitOls, predictionInterval, slopePValue, slopeStandardError, type OlsFit } from '../utils/ols';
import type { IndexName } from './IndexService';

/** Printed wherever a projection appears. Not optional. */
export const FORECAST_DISCLAIMER = 'Trend extrapolation, not a process model';

/**
 * Minimum good-quality years since rehabilitation before a projection is shown.
 *
 * Below this the line is fitted to so little that its slope is dominated by
 * which seasons happened to be cloud-free. Three points are enough to compute a
 * slope and an interval; they are not enough to publish one.
 */
export const MIN_YEARS_FOR_FORECAST = 5;

/** Parity targets, as a fraction of the reference. */
export const PARITY_TARGETS = [0.9, 1.0] as const;

export type ForecastStatus = 'ok' | 'insufficient-data' | 'no-rehab-year' | 'not-applicable';

export interface ForecastPoint {
  year: number;
  value: number;
  /** 95% prediction interval, from the regression. */
  lower: number;
  upper: number;
  /** False for the fitted years, true beyond the last observation. */
  extrapolated: boolean;
}

export type ParityBasis = 'ratio' | 'gap-closure';

export interface ParityResult {
  /** 0.9 or 1.0. */
  target: number;
  /** The value being aimed at, in index units. */
  targetValue: number;
  /** The year the fitted line reaches it, or null if it does not by the horizon. */
  year: number | null;
  /** True when the zone had already reached it by the last observed year. */
  alreadyReached: boolean;
  label: string;
  basis: ParityBasis;
}

export interface ForecastReference {
  /** The zone's own pre-mining mean. */
  baseline: ParityResult[] | null;
  /** The mean of the reference forests. */
  forest: ParityResult[] | null;
}

export interface ForecastResult {
  status: ForecastStatus;
  index: IndexName;
  zoneId: string;
  /** Good-quality years used, after the rehabilitation-year cut. */
  yearsUsed: number[];
  n: number;
  /** Index units per year. Positive means rising, whatever that means for the index. */
  slope: number;
  slopeStandardError: number;
  /** Two-sided p for the slope being zero. */
  slopeP: number;
  rSquared: number;
  /** Residual standard error of the fit. */
  sigma: number;
  points: ForecastPoint[];
  parity: ForecastReference;
  disclaimer: string;
  note: string;
}

export interface ForecastInput {
  zoneId: string;
  index: IndexName;
  /** Good-quality observations only: [year, value]. */
  observations: Array<[number, number]>;
  /** Recorded or inferred. Null means no projection is made. */
  rehabYear: number | null;
  /** Last year to project to. */
  horizonYear: number;
  /** The zone's own pre-mining mean, if known. */
  baseline?: number | null;
  /** Mean of the reference forests for this index, if known. */
  forestBenchmark?: number | null;
}

/** LST recovery means getting cooler, so a falling line is improvement. */
export function lowerIsBetter(index: IndexName): boolean {
  return index === 'LST';
}

function emptyResult(
  input: ForecastInput, status: ForecastStatus, note: string, yearsUsed: number[] = [],
): ForecastResult {
  return {
    status, index: input.index, zoneId: input.zoneId,
    yearsUsed, n: yearsUsed.length,
    slope: 0, slopeStandardError: 0, slopeP: 1, rSquared: 0, sigma: 0,
    points: [], parity: { baseline: null, forest: null },
    disclaimer: FORECAST_DISCLAIMER, note,
  };
}

/**
 * The year the fitted line first reaches `targetValue`, solved from the line
 * rather than simulated. Returns null when the slope runs the wrong way or the
 * crossing falls beyond the horizon.
 */
function crossingYear(fit: OlsFit, targetValue: number, from: number, horizon: number,
                      wantBelow: boolean): number | null {
  if (fit.slope === 0) return null;
  const exact = (targetValue - fit.intercept) / fit.slope;
  // Moving away from the target: no crossing exists in the future.
  if (wantBelow ? fit.slope >= 0 : fit.slope <= 0) return null;
  const year = Math.ceil(exact);
  if (year < from) return null;
  return year <= horizon ? year : null;
}

function parityFor(
  fit: OlsFit, index: IndexName, reference: number, startValue: number,
  lastObservedYear: number, lastObservedValue: number, horizonYear: number,
): ParityResult[] {
  const below = lowerIsBetter(index);

  return PARITY_TARGETS.map((target) => {
    // For vegetation, "90% of the reference" is the conventional reading and the
    // one the thesis uses. A temperature ratio is meaningless -- 90% of 30 degC
    // is not 90% recovered -- so for LST the target is 90% of the way from where
    // the zone started to the reference, which is a statement about progress and
    // not about the Celsius scale.
    const basis: ParityBasis = below ? 'gap-closure' : 'ratio';
    const targetValue = below
      ? startValue + target * (reference - startValue)
      : target * reference;

    const alreadyReached = below ? lastObservedValue <= targetValue : lastObservedValue >= targetValue;
    const year = alreadyReached
      ? lastObservedYear
      : crossingYear(fit, targetValue, lastObservedYear + 1, horizonYear, below);

    const pct = Math.round(target * 100);
    const label = alreadyReached
      ? `Reached ${lastObservedYear}`
      : year !== null
        ? String(year)
        : `Not reached by ${horizonYear}`;

    return { target, targetValue, year, alreadyReached, label: `${pct}%: ${label}`, basis };
  });
}

/**
 * Fit and project one zone-index series.
 *
 * The fit uses only good-quality years from the rehabilitation year onwards.
 * Earlier years describe a zone being stripped, and including them would fit a
 * line through the mining itself and call the result a recovery rate.
 */
export function forecastZone(input: ForecastInput): ForecastResult {
  const { rehabYear, horizonYear, index } = input;

  if (rehabYear === null) {
    return emptyResult(input, 'no-rehab-year',
      'No rehabilitation year is recorded or inferred for this zone, so there is no '
      + 'point from which a recovery trend could be measured.');
  }

  const used = input.observations
    .filter(([year, value]) => year >= rehabYear && Number.isFinite(value))
    .sort((a, b) => a[0] - b[0]);
  const yearsUsed = used.map(([y]) => y);

  if (used.length < MIN_YEARS_FOR_FORECAST) {
    return emptyResult(input, 'insufficient-data',
      `Insufficient data: ${used.length} good-quality year`
      + `${used.length === 1 ? '' : 's'} since rehabilitation began in ${rehabYear}, and at `
      + `least ${MIN_YEARS_FOR_FORECAST} are needed before a trend is worth extrapolating.`,
      yearsUsed);
  }

  const fit = fitOls(used);
  if (!fit) {
    return emptyResult(input, 'insufficient-data',
      'The observations do not determine a trend line.', yearsUsed);
  }

  const [lastObservedYear, lastObservedValue] = used[used.length - 1];
  const startValue = used[0][1];

  const points: ForecastPoint[] = [];
  for (let year = yearsUsed[0]; year <= horizonYear; year++) {
    const pi = predictionInterval(fit, year);
    points.push({
      year,
      value: pi.value,
      lower: pi.lower,
      upper: pi.upper,
      extrapolated: year > lastObservedYear,
    });
  }

  const parity: ForecastReference = {
    baseline: Number.isFinite(input.baseline ?? NaN)
      ? parityFor(fit, index, input.baseline as number, startValue,
                  lastObservedYear, lastObservedValue, horizonYear)
      : null,
    forest: Number.isFinite(input.forestBenchmark ?? NaN)
      ? parityFor(fit, index, input.forestBenchmark as number, startValue,
                  lastObservedYear, lastObservedValue, horizonYear)
      : null,
  };

  return {
    status: 'ok', index, zoneId: input.zoneId,
    yearsUsed, n: used.length,
    slope: fit.slope,
    slopeStandardError: slopeStandardError(fit),
    slopeP: slopePValue(fit),
    rSquared: fit.rSquared,
    sigma: fit.sigma,
    points, parity,
    disclaimer: FORECAST_DISCLAIMER,
    note: `Ordinary least squares on ${used.length} good-quality years `
      + `(${yearsUsed[0]}-${lastObservedYear}) since rehabilitation began in ${rehabYear}. `
      + 'Bands are 95% prediction intervals from the regression. '
      + `${FORECAST_DISCLAIMER}.`,
  };
}

/**
 * The mined cohort: the mean across mined zones per year, then one fit.
 *
 * Averaged before fitting rather than after, so the cohort line is the trend of
 * the cohort's mean and not the mean of lines fitted to different year spans.
 * The cohort's rehabilitation year is the earliest of its members', since that
 * is when the cohort as a group began recovering.
 */
export function forecastCohort(
  members: Array<{ zoneId: string; observations: Array<[number, number]>; rehabYear: number | null }>,
  index: IndexName,
  horizonYear: number,
  baseline?: number | null,
  forestBenchmark?: number | null,
): ForecastResult {
  const rehabYears = members.map((m) => m.rehabYear).filter((y): y is number => y !== null);
  const rehabYear = rehabYears.length ? Math.min(...rehabYears) : null;

  const byYear = new Map<number, number[]>();
  for (const m of members) {
    for (const [year, value] of m.observations) {
      if (!Number.isFinite(value)) continue;
      const slot = byYear.get(year) ?? [];
      slot.push(value);
      byYear.set(year, slot);
    }
  }
  const observations: Array<[number, number]> = [...byYear.entries()]
    .map(([year, values]) => [year, values.reduce((s, v) => s + v, 0) / values.length] as [number, number])
    .sort((a, b) => a[0] - b[0]);

  return forecastZone({
    zoneId: 'mined_cohort', index, observations, rehabYear, horizonYear,
    baseline: baseline ?? null, forestBenchmark: forestBenchmark ?? null,
  });
}
