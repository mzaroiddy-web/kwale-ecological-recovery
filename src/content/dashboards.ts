/**
 * Dashboard models: the numbers and the sentences, with no DOM in sight.
 *
 * Every figure a dashboard shows is derived here from the same selectors the
 * map and the Patterns tab already use, so a dashboard can never disagree
 * with the page it was opened from. Keeping it pure is also the only way the
 * node test suite can check the arithmetic and the wording at all.
 */

import type { IndexName } from '../services/IndexService';
import type { ChirpsRow } from '../services/chirps';
import type { ChangeTableRow, SeriesPoint, SlopeRow } from '../state/selectors';
import { formatIndex, MISSING } from '../utils/format';

export const DASHBOARD_IDS = ['ndvi', 'savi', 'lst', 'chirps', 'change'] as const;
export type DashboardId = (typeof DASHBOARD_IDS)[number];

export function isDashboardId(value: string): value is DashboardId {
  return (DASHBOARD_IDS as readonly string[]).includes(value);
}

/** The index a dashboard reads, which for the change dashboard is the map's. */
export function dashboardIndex(id: DashboardId, current: IndexName): IndexName {
  if (id === 'change') return current === 'CHIRPS' ? 'NDVI' : current;
  return id.toUpperCase() as IndexName;
}

/** Dashboards that read a per-zone index; CHIRPS and change do not. */
export function isIndexDashboard(id: DashboardId): boolean {
  return id === 'ndvi' || id === 'savi' || id === 'lst';
}

export const DASHBOARD_LABEL: Record<DashboardId, string> = {
  ndvi: 'NDVI — canopy vigour',
  savi: 'SAVI — soil-adjusted cover',
  lst: 'LST — surface temperature',
  chirps: 'CHIRPS — seasonal rainfall',
  change: 'Change detection',
};

/** `good` is green, `bad` is red, `neutral` is neither. Never both. */
export type Tone = 'good' | 'bad' | 'neutral';

export interface Kpi {
  label: string;
  value: string;
  detail: string;
  tone: Tone;
}

export interface DashboardModel {
  id: DashboardId;
  title: string;
  subtitle: string;
  kpis: Kpi[];
  insight: string;
}

/** True where a FALL in the index is the improvement. */
export function isInverted(index: IndexName): boolean {
  return index === 'LST';
}

function unit(index: IndexName, value: number): string {
  return index === 'LST' ? `${value.toFixed(2)} °C` : formatIndex(value);
}

function signed(index: IndexName, value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return index === 'LST'
    ? `${sign}${Math.abs(value).toFixed(2)} °C`
    : `${sign}${Math.abs(value).toFixed(3)}`;
}

/** Mean of the non-null means for one zone type in one year, or null. */
export function groupMean(
  points: SeriesPoint[],
  type: 'mined' | 'reference',
  year: number,
): number | null {
  const values = points
    .filter((p) => p.type === type && p.year === year && p.mean !== null)
    .map((p) => p.mean as number)
    .filter((v) => Number.isFinite(v));
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * The first and last year in the window that BOTH groups actually have a
 * value for. Taking period[0] blindly would compare a year the mined zones
 * were measured in against one the references were not, and the gap would
 * move for no ecological reason.
 */
export function comparableEnds(
  points: SeriesPoint[],
  years: number[],
): { first: number; last: number } | null {
  const usable = years.filter(
    (y) => groupMean(points, 'mined', y) !== null && groupMean(points, 'reference', y) !== null,
  );
  if (usable.length < 2) return null;
  return { first: usable[0], last: usable[usable.length - 1] };
}

export interface IndexDashboardInput {
  index: IndexName;
  points: SeriesPoint[];
  slopes: SlopeRow[];
  years: number[];
}

export function indexDashboardModel(input: IndexDashboardInput): DashboardModel {
  const { index, points, slopes, years } = input;
  const id = index.toLowerCase() as DashboardId;
  const inverted = isInverted(index);
  const ends = comparableEnds(points, years);

  const empty: Kpi = { label: '', value: MISSING, detail: 'no comparable years', tone: 'neutral' };

  if (!ends) {
    return {
      id,
      title: DASHBOARD_LABEL[id],
      subtitle: years.length ? `${years[0]}–${years[years.length - 1]}` : 'no years in view',
      kpis: [
        { ...empty, label: 'Rehabilitated dunes, latest' },
        { ...empty, label: 'Change over the window' },
        { ...empty, label: 'Gap to forest reference' },
        { ...empty, label: 'Trend since rehabilitation' },
      ],
      insight:
        `There are not yet two years in ${years[0] ?? '?'}–${years[years.length - 1] ?? '?'} ` +
        `where both the rehabilitated dunes and the forest references carry a ${index} value, ` +
        'so no change can be stated.',
    };
  }

  const minedFirst = groupMean(points, 'mined', ends.first) as number;
  const minedLast = groupMean(points, 'mined', ends.last) as number;
  const refFirst = groupMean(points, 'reference', ends.first) as number;
  const refLast = groupMean(points, 'reference', ends.last) as number;

  const net = minedLast - minedFirst;
  // Always "how far short of the forest", whichever direction is good.
  const gapFirst = inverted ? minedFirst - refFirst : refFirst - minedFirst;
  const gapLast = inverted ? minedLast - refLast : refLast - minedLast;
  const improving = inverted ? net < 0 : net > 0;
  const closing = Math.abs(gapLast) < Math.abs(gapFirst);

  /*
   * Does the window start before the ground was cleared?
   *
   * It usually does. The record opens in 2000 and mining began in 2013, so
   * the "mined" zones spend the first half of the series carrying the
   * vegetation that was later stripped off them. Reported flatly, the change
   * KPI then reads -0.186 in red and the gap "widened", and a reader
   * concludes the rehabilitation is failing -- when what the number actually
   * contains is the pit being dug. The arithmetic is right either way; what
   * would be wrong is the colour and the silence. So a window that straddles
   * the clearing is shown without a verdict, and the reading says why.
   */
  const anchors = slopes.map((s) => s.sinceYear).filter((y) => Number.isFinite(y));
  const rehabAnchor = anchors.length ? Math.min(...anchors) : null;
  const spansClearing = rehabAnchor !== null && ends.first < rehabAnchor;

  const fitted = slopes.filter((s) => s.slope !== null && Number.isFinite(s.slope));
  const meanSlope = fitted.length
    ? fitted.reduce((a, s) => a + (s.slope as number), 0) / fitted.length
    : null;
  const slopeImproving = meanSlope === null ? false : inverted ? meanSlope < 0 : meanSlope > 0;

  const kpis: Kpi[] = [
    {
      label: 'Rehabilitated dunes, latest',
      value: unit(index, minedLast),
      detail: `mean of the mined zones in ${ends.last}`,
      tone: 'neutral',
    },
    {
      label: `Change, ${ends.first}–${ends.last}`,
      value: signed(index, net),
      detail: spansClearing
        ? `from ${unit(index, minedFirst)} to ${unit(index, minedLast)}, across the clearing of ${rehabAnchor}`
        : `from ${unit(index, minedFirst)} to ${unit(index, minedLast)}`,
      tone: spansClearing ? 'neutral' : improving ? 'good' : 'bad',
    },
    {
      label: 'Gap to forest reference',
      // Magnitude plus a word, not a forced minus sign. "-0.346" invited the
      // reader to work out which way it pointed; "0.346 below forest" does
      // not, and it reads the same for LST, where the dunes sit ABOVE the
      // reference and a negative number would have meant the opposite thing.
      value: unit(index, Math.abs(gapLast)),
      detail:
        `${inverted ? 'above' : 'below'} forest, `
        + `${closing ? 'narrowed' : 'widened'} from ${unit(index, Math.abs(gapFirst))} since ${ends.first}`,
      tone: spansClearing ? 'neutral' : closing ? 'good' : 'bad',
    },
    {
      label: 'Trend since rehabilitation',
      value: meanSlope === null ? MISSING : `${signed(index, meanSlope)}/yr`,
      detail:
        meanSlope === null
          ? 'no zone has enough good-quality years to fit'
          : `Sen's slope, mean of ${fitted.length} zone${fitted.length === 1 ? '' : 's'}`,
      tone: meanSlope === null ? 'neutral' : slopeImproving ? 'good' : 'bad',
    },
  ];

  const direction = improving ? 'towards' : 'away from';
  const caveat = spansClearing
    ? ` This window opens in ${ends.first}, before mining cleared the dunes in ${rehabAnchor}, `
      + 'so most of that movement is the ground being stripped rather than anything about the '
      + `rehabilitation. The trend fitted from ${rehabAnchor} onwards is the figure that speaks `
      + 'to the works; the two are not the same number and should not be read as one.'
    : '';
  const insight =
    `Between ${ends.first} and ${ends.last}, ${index} across the rehabilitated dunes moved ` +
    `from ${unit(index, minedFirst)} to ${unit(index, minedLast)} (${signed(index, net)}), ` +
    `${direction} the forest references, which sat at ${unit(index, refLast)} in ${ends.last}. ` +
    `The shortfall ${closing ? 'narrowed' : 'widened'} from ${unit(index, Math.abs(gapFirst))} ` +
    `to ${unit(index, Math.abs(gapLast))}.` +
    caveat +
    ' The dunes are compared against forest that was never mined, so the gap is a distance to ' +
    'reference condition, not a measure of how well the works were done.';

  return {
    id,
    title: DASHBOARD_LABEL[id],
    subtitle: `${ends.first}–${ends.last}`,
    kpis,
    insight,
  };
}

// ---------------------------------------------------------------------------
// CHIRPS
// ---------------------------------------------------------------------------

export interface ChirpsDashboardInput {
  rows: ChirpsRow[];
  /** Window to read, inclusive, normally the map's period. */
  period: [number, number];
  baselineYears: [number, number];
}

function pct(value: number): string {
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  return `${sign}${Math.abs(value).toFixed(1)}%`;
}

/**
 * Rainfall is context, not an outcome, so none of these carry a tone. A wet
 * season is not a success and a dry one is not a failure: both are things
 * that happened to the site, and colouring them good or bad would invite the
 * reader to credit the rainfall for the vegetation, which is exactly the
 * inference the data cannot support.
 */
export function chirpsDashboardModel(input: ChirpsDashboardInput): DashboardModel {
  const { period, baselineYears } = input;
  const rows = input.rows
    .filter(
      (row) =>
        row.year >= period[0]
        && row.year <= period[1]
        && row.anomalyPct !== null
        && Number.isFinite(row.anomalyPct),
    )
    .sort((a, b) => a.year - b.year);

  const subtitle = `Oct–Mar seasons, ${period[0]}–${period[1]}, against the ${baselineYears[0]}–${baselineYears[1]} normal`;
  const blank: Kpi = { label: '', value: MISSING, detail: 'no seasons in view', tone: 'neutral' };

  if (rows.length === 0) {
    return {
      id: 'chirps',
      title: DASHBOARD_LABEL.chirps,
      subtitle,
      kpis: [
        { ...blank, label: 'Latest season' },
        { ...blank, label: 'Wettest season' },
        { ...blank, label: 'Driest season' },
        { ...blank, label: 'Seasons below normal' },
      ],
      insight: `No CHIRPS season falls inside ${period[0]}–${period[1]}.`,
    };
  }

  const latest = rows[rows.length - 1];
  const wettest = rows.reduce((a, b) => (b.anomalyPct > a.anomalyPct ? b : a));
  const driest = rows.reduce((a, b) => (b.anomalyPct < a.anomalyPct ? b : a));
  const below = rows.filter((r) => r.anomalyPct < 0).length;

  const kpis: Kpi[] = [
    {
      label: 'Latest season',
      value: pct(latest.anomalyPct),
      detail:
        `${latest.seasonLabel ?? `Oct ${latest.year - 1}–Mar ${latest.year}`}`
        + ` · ${Math.round(latest.rainfallMm)} mm`
        + (latest.preliminary ? ' · preliminary' : ''),
      tone: 'neutral',
    },
    {
      label: 'Wettest season',
      value: pct(wettest.anomalyPct),
      detail: `${wettest.year} · ${Math.round(wettest.rainfallMm)} mm`,
      tone: 'neutral',
    },
    {
      label: 'Driest season',
      value: pct(driest.anomalyPct),
      detail: `${driest.year} · ${Math.round(driest.rainfallMm)} mm`,
      tone: 'neutral',
    },
    {
      label: 'Seasons below normal',
      value: `${below} of ${rows.length}`,
      detail: `${((below / rows.length) * 100).toFixed(0)}% of the window`,
      tone: 'neutral',
    },
  ];

  const insight =
    `Across ${rows.length} Oct–Mar seasons in ${period[0]}–${period[1]}, ${below} fell below the `
    + `${baselineYears[0]}–${baselineYears[1]} normal. The driest was ${driest.year} at `
    + `${pct(driest.anomalyPct)} and the wettest ${wettest.year} at ${pct(wettest.anomalyPct)}; `
    + `the most recent, ${latest.year}, came in at ${pct(latest.anomalyPct)}`
    + (latest.preliminary ? ' on a season CHIRPS has not finished' : '')
    + '. Rainfall is shown as context for the vegetation record, not as a cause of it: the '
    + 'indices here are single dry-season composites, and nothing in this dataset attributes a '
    + "year's greenness to that year's rain.";

  return { id: 'chirps', title: DASHBOARD_LABEL.chirps, subtitle, kpis, insight };
}

export interface ChangeDashboardInput {
  index: IndexName;
  interval: { from: number; to: number } | null;
  rows: ChangeTableRow[];
  inverted: boolean;
}

export function changeDashboardModel(input: ChangeDashboardInput): DashboardModel {
  const { index, interval, rows, inverted } = input;
  const title = DASHBOARD_LABEL.change;
  const subtitle = interval ? `${index}, ${interval.from} to ${interval.to}` : index;

  const scored = rows.filter(
    (r): r is ChangeTableRow & { meanDelta: number } =>
      r.meanDelta !== null && Number.isFinite(r.meanDelta),
  );

  if (!interval || scored.length === 0) {
    const blank: Kpi = { label: '', value: MISSING, detail: 'no change rows', tone: 'neutral' };
    return {
      id: 'change',
      title,
      subtitle,
      kpis: [
        { ...blank, label: 'Best improvement' },
        { ...blank, label: 'Largest decline' },
        { ...blank, label: 'Area improved' },
        { ...blank, label: 'Zones measured' },
      ],
      insight: interval
        ? `No zone carries a ${index} change value for ${interval.from}–${interval.to}.`
        : 'No change interval is selected.',
    };
  }

  // "Better" is a smaller delta for LST and a larger one for the vegetation
  // indices, so rank on the signed improvement rather than on the raw delta.
  const score = (row: { meanDelta: number }) => (inverted ? -row.meanDelta : row.meanDelta);
  const ranked = [...scored].sort((a, b) => score(b) - score(a));
  const best = ranked[0];
  const worst = ranked[ranked.length - 1];

  // classPct can be absent for a zone the engine found no classes in; treat
  // a missing share as zero rather than dropping the zone from the average,
  // which would quietly raise both percentages.
  const share = (value: number | null): number =>
    value !== null && Number.isFinite(value) ? value : 0;
  const gained = scored.reduce((a, r) => a + share(r.gain), 0) / scored.length;
  const lost = scored.reduce((a, r) => a + share(r.loss), 0) / scored.length;

  const kpis: Kpi[] = [
    {
      label: 'Best improvement',
      value: signed(index, best.meanDelta),
      detail: best.zoneName,
      tone: score(best) > 0 ? 'good' : 'bad',
    },
    {
      label: 'Largest decline',
      value: signed(index, worst.meanDelta),
      detail: worst.zoneName,
      tone: score(worst) < 0 ? 'bad' : 'good',
    },
    {
      label: 'Area improved',
      value: `${gained.toFixed(1)}%`,
      detail: `against ${lost.toFixed(1)}% declined, averaged over ${scored.length} zones`,
      tone: gained > lost ? 'good' : 'bad',
    },
    {
      label: 'Zones measured',
      value: String(scored.length),
      detail:
        rows.length === scored.length
          ? 'every zone in view has a value'
          : `${rows.length - scored.length} had no valid pixels`,
      tone: 'neutral',
    },
  ];

  const insight =
    `Between ${interval.from} and ${interval.to}, ${best.zoneName} improved most ` +
    `(${signed(index, best.meanDelta)} ${index}) and ${worst.zoneName} moved furthest the other ` +
    `way (${signed(index, worst.meanDelta)}). Averaged across the ${scored.length} zones with ` +
    `valid pixels, ${gained.toFixed(1)}% of area improved and ${lost.toFixed(1)}% declined. ` +
    'These are two single-season composites differenced, not a trend: one cloudy season at ' +
    'either end moves the whole figure.';

  return { id: 'change', title, subtitle, kpis, insight };
}
