/**
 * The words the rainfall card prints.
 *
 * Pure functions, separate from the component, because what this card says is
 * a claim about the data and not a layout detail: the figure is an
 * October-March season total against a 1991-2020 normal for the same window,
 * and the newest season is near-real-time and can still be revised. Each of
 * those is testable here against a fixture, which it would not be inside a DOM
 * component.
 */

import type { ChirpsRow } from '../services/chirps';

export interface RainfallCardText {
  /** The headline line. */
  value: string;
  /** The supporting line under it. */
  meta: string;
  /** Wet / dry / neutral, for the card's accent. */
  regime: 'wet' | 'dry' | 'neutral';
  preliminary: boolean;
}

/**
 * The season's own label.
 *
 * Preferred from the engine, which knows the window it summed; the fallback is
 * only for rows written before the season replaced the calendar year, and says
 * the same thing.
 */
export function seasonSpan(row: Pick<ChirpsRow, 'year' | 'seasonLabel'>): string {
  const label = row.seasonLabel?.trim();
  if (label) return label.replace(/\s*-\s*/, '–');
  return `Oct ${row.year - 1}–Mar ${row.year}`;
}

function signed(value: number): string {
  return `${value > 0 ? '+' : ''}${value.toFixed(1)}%`;
}

/**
 * A season that has no row.
 *
 * It names the dataset and the date the collection actually reaches, because
 * the two reasons a season is missing need different responses: the window is
 * genuinely still open, or the engine has not been re-run since it closed. A
 * bare "not available" leaves the reader unable to tell which.
 */
export function missingSeasonText(
  year: number,
  latestCoveredDate: string | null | undefined,
  version: string | null | undefined,
): RainfallCardText {
  const dataset = `CHIRPS v${(version ?? '3').split('.')[0]}`;
  return {
    value: `Season Oct ${year - 1}–Mar ${year}: no data`,
    meta: latestCoveredDate
      ? `Season not yet complete in ${dataset} (latest data: ${latestCoveredDate})`
      : `Season not yet complete in ${dataset}`,
    regime: 'neutral',
    preliminary: false,
  };
}

/**
 * The card for one delivered season.
 *
 * The anomaly leads, not the millimetre total: 538 mm means nothing to a
 * reader who does not already carry this coast's climatology, while "+7%"
 * is the comparison the card exists to make. The total stays, one line down,
 * beside the normal it is measured against.
 */
export function rainfallCardText(
  row: ChirpsRow,
  baselineYears: readonly number[],
): RainfallCardText {
  const prelim = row.preliminary === true;
  const baseline =
    baselineYears.length >= 2
      ? `${baselineYears[0]}–${baselineYears[baselineYears.length - 1]}`
      : null;

  const meta = [
    `${row.rainfallMm.toFixed(0)} mm against a ${row.climMm.toFixed(0)} mm normal`,
    baseline ? `${baseline}, same season` : null,
    // Not decoration: a near-real-time total can move, and an unlabelled
    // figure invites a conclusion the next engine run may contradict.
    prelim ? 'preliminary, may be revised' : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return {
    value: `Season ${seasonSpan(row)}: ${signed(row.anomalyPct)} (${row.regime})`,
    meta,
    regime: row.anomalyPct >= 5 ? 'wet' : row.anomalyPct <= -5 ? 'dry' : 'neutral',
    preliminary: prelim,
  };
}
