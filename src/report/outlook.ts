/**
 * Section 10: where each block's recent trend lands if it simply continues.
 *
 * Off by default, and built separately from the rest of the report, because it
 * is the only section that states something about years for which there is no
 * data. Everything else in the document is a measurement; this is arithmetic
 * about the future, and the distinction is worth the separate module.
 *
 * The horizon is fixed rather than offered as a control. A reader comparing two
 * reports should not have to check which horizon each was built with, and a
 * longer horizon does not add information - it only widens an interval that is
 * already honest about how little the line knows.
 */

import { LOW_QUALITY_THRESHOLD } from '../config/app';
import { forecastChart } from '../charts/forecast';
import {
  MIN_YEARS_FOR_FORECAST,
  forecastZone,
  type ForecastResult,
  type ParityResult,
} from '../services/forecast';
import type { IndexName, MetaResponse, StatRow } from '../services/IndexService';
import type { StatusRow, StatusSnapshot } from './snapshot';
import { MISSING, formatIndex } from '../utils/format';
import { el, swatch } from '../ui/dom';

/** Fixed, so two reports are comparable. */
export const OUTLOOK_HORIZON = 2035;

export interface OutlookInput {
  snapshots: StatusSnapshot[];
  meta: MetaResponse | null;
  width: number;
}

function isGood(row: StatRow, threshold: number): boolean {
  return (
    row.mean !== null && row.totalPixels > 0 && row.validPixels >= threshold * row.totalPixels
  );
}

/** Good-quality observations for one zone, oldest first. */
function observationsFor(
  rows: StatRow[],
  zoneId: string,
  threshold: number,
): Array<[number, number]> {
  return rows
    .filter((row) => row.zoneId === zoneId && isGood(row, threshold))
    .map((row) => [row.year, row.mean as number] as [number, number])
    .sort((a, b) => a[0] - b[0]);
}

/**
 * The mean of the reference forests in the reported year. Taken from the rows
 * rather than back-calculated from a zone's forest ratio, so a zone with no
 * ratio does not leave the benchmark blank.
 */
function forestBenchmarkFor(snapshot: StatusSnapshot): number | null {
  const referenceIds = new Set(
    snapshot.zones.filter((z) => z.zoneType === 'reference').map((z) => z.zoneId),
  );
  if (referenceIds.size === 0) return null;
  const values = snapshot.rowsUpTo
    .filter((row) => row.year === snapshot.statusYear && referenceIds.has(row.zoneId))
    .map((row) => row.mean)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  return values.length > 0 ? values.reduce((s, v) => s + v, 0) / values.length : null;
}

function parityText(results: ParityResult[] | null): string {
  if (!results || results.length === 0) return MISSING;
  return results
    .map((r) => {
      if (r.alreadyReached) return `${r.label}: reached`;
      return r.year === null ? `${r.label}: not by ${OUTLOOK_HORIZON}` : `${r.label}: ${r.year}`;
    })
    .join('; ');
}

function fitText(forecast: ForecastResult): string {
  if (forecast.status !== 'ok') return MISSING;
  return `R² ${forecast.rSquared.toFixed(2)}, n = ${forecast.n}`;
}

function projectedAt(forecast: ForecastResult, year: number): string {
  const point = forecast.points.find((p) => p.year === year);
  if (!point) return MISSING;
  const index = forecast.index;
  return (
    `${formatIndex(point.value, index)} `
    + `(${formatIndex(point.lower, index)}–${formatIndex(point.upper, index)})`
  );
}

function statusNote(forecast: ForecastResult, zone: StatusRow): string {
  switch (forecast.status) {
    case 'no-rehab-year':
      return 'No rehabilitation year is known, so there is no window to fit a line to.';
    case 'insufficient-data':
      return `Fewer than ${MIN_YEARS_FOR_FORECAST} good-quality years since `
        + `${zone.rehabYear ?? 'rehabilitation began'}.`;
    case 'not-applicable':
      return 'Not projected.';
    default:
      return forecast.note;
  }
}

/**
 * One block per parameter: a chart for the whole cohort's leading zone is not
 * enough, so every mined zone gets a row in the table and the zones with a
 * usable fit get a chart.
 */
export function outlookContent(input: OutlookInput): HTMLElement | null {
  const threshold = input.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;
  const baselineMeans = input.meta?.baseline?.means ?? {};
  const host = el('div', { class: 'report-outlook' });
  let drew = false;

  for (const snapshot of input.snapshots) {
    const index: IndexName = snapshot.index;
    const forestBenchmark = forestBenchmarkFor(snapshot);
    const mined = snapshot.zones.filter((z) => z.zoneType === 'mined');
    if (mined.length === 0) continue;

    const projections = mined.map((zone) => {
      const observations = observationsFor(snapshot.rowsUpTo, zone.zoneId, threshold);
      const baseline =
        zone.baselineMean
        ?? (Number.isFinite(baselineMeans[zone.zoneId]?.[index])
          ? (baselineMeans[zone.zoneId][index] as number)
          : null);
      return {
        zone,
        observations,
        forecast: forecastZone({
          zoneId: zone.zoneId,
          index,
          observations,
          rehabYear: zone.rehabYear,
          horizonYear: OUTLOOK_HORIZON,
          baseline,
          forestBenchmark,
        }),
      };
    });

    const body = el('tbody');
    for (const p of projections) {
      const ok = p.forecast.status === 'ok';
      body.appendChild(
        el('tr', { class: ok ? '' : 'report-row-flagged' }, [
          el('td', {}, [swatch(p.zone.color), p.zone.zoneName]),
          el('td', { class: 'numeric', text: formatIndex(p.zone.mean, index) }),
          el('td', {
            class: 'numeric',
            text: ok ? projectedAt(p.forecast, OUTLOOK_HORIZON) : MISSING,
          }),
          el('td', {
            class: 'numeric',
            text: ok
              ? `${p.forecast.slope > 0 ? '+' : ''}${formatIndex(p.forecast.slope, index)}/yr`
              : MISSING,
          }),
          el('td', { text: ok ? parityText(p.forecast.parity.baseline) : MISSING }),
          el('td', { text: ok ? parityText(p.forecast.parity.forest) : MISSING }),
          el('td', { class: 'numeric', text: fitText(p.forecast) }),
        ]),
      );
    }

    const block = el('div', { class: 'report-outlook-index' }, [
      el('h3', { text: index === 'LST' ? 'LST (°C)' : index }),
      el('div', { class: 'report-table-scroll' }, [
        el('table', { class: 'report-table' }, [
          el('thead', {}, [
            el('tr', {}, [
              el('th', { scope: 'col', text: 'Zone' }),
              el('th', { scope: 'col', class: 'numeric', text: `Observed ${snapshot.statusYear}` }),
              el('th', { scope: 'col', class: 'numeric', text: `Projected ${OUTLOOK_HORIZON} (95 % PI)` }),
              el('th', { scope: 'col', class: 'numeric', text: 'Trend' }),
              el('th', { scope: 'col', text: 'Reaches own baseline' }),
              el('th', { scope: 'col', text: 'Reaches forest benchmark' }),
              el('th', { scope: 'col', class: 'numeric', text: 'Fit' }),
            ]),
          ]),
          body,
        ]),
      ]),
    ]);

    const skipped = projections.filter((p) => p.forecast.status !== 'ok');
    if (skipped.length > 0) {
      block.appendChild(
        el('p', {
          class: 'report-note',
          text:
            'Not projected: '
            + skipped.map((p) => `${p.zone.zoneName} — ${statusNote(p.forecast, p.zone)}`).join(' '),
        }),
      );
    }

    for (const p of projections.filter((q) => q.forecast.status === 'ok')) {
      const baseline = p.zone.baselineMean;
      block.appendChild(
        el('figure', { class: 'report-figure' }, [
          el('div', { class: 'report-plot' }, [
            forecastChart({
              index,
              zoneName: p.zone.zoneName,
              observed: p.observations.map(([year, value]) => ({ year, value })),
              points: p.forecast.points,
              forestBenchmark,
              baseline,
              width: input.width,
            }),
          ]),
          el('figcaption', { class: 'report-caption' }, [
            el('b', { text: `Fig. O${index}-${p.zone.zoneId}. ` }),
            `${p.zone.zoneName}: observed ${index === 'LST' ? 'LST' : index} with the fitted `
            + `line and its extension to ${OUTLOOK_HORIZON}. The band is the regression's own `
            + '95 % prediction interval, which widens with distance from the fitted years. '
            + 'Nothing stops the line where the index physically saturates, so a projection '
            + 'running past dense-canopy values is the model failing, not a finding.',
          ]),
        ]),
      );
      drew = true;
    }

    host.appendChild(block);
  }

  if (!drew && host.childElementCount === 0) return null;
  return host;
}
