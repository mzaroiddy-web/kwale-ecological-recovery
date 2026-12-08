/**
 * The report's rainfall context figure.
 *
 * Anomaly rather than the raw total, because the point of the figure is
 * whether a season was unusual, and 900 mm means nothing to a reader who does
 * not already know the climatology. The totals are in the table beside it.
 *
 * Preliminary seasons are drawn hatched rather than dropped: the most recent
 * season is the one the most recent imagery has to be read against, and
 * withholding it would leave the reader without that context entirely.
 */

import * as Plot from '@observablehq/plot';
import type { ChirpsRow } from '../services/chirps';

const WET = '#1D4ED8';
const DRY = '#B45309';

export interface RainfallChartInput {
  rows: ChirpsRow[];
  /** Years to draw, inclusive. */
  period: [number, number];
  width: number;
}

export function rainfallContextChart(input: RainfallChartInput): SVGSVGElement | HTMLElement | null {
  const rows = input.rows.filter(
    (row) =>
      row.year >= input.period[0]
      && row.year <= input.period[1]
      && row.anomalyPct !== null
      && Number.isFinite(row.anomalyPct),
  );
  if (rows.length === 0) return null;

  const magnitude = Math.max(30, ...rows.map((row) => Math.abs(row.anomalyPct ?? 0)));
  const limit = Math.ceil(magnitude / 10) * 10;

  return Plot.plot({
    width: input.width,
    height: 240,
    marginLeft: 52,
    marginBottom: 34,
    marginTop: 16,
    marginRight: 12,
    style: {
      background: 'transparent',
      color: '#1A1A1A',
      fontFamily: 'IBM Plex Sans, system-ui, sans-serif',
      fontSize: '11px',
    },
    x: { label: 'Season', interval: 1, tickFormat: (d: number) => String(d), labelAnchor: 'right' },
    y: {
      label: 'Anomaly vs climatology (%)',
      domain: [-limit, limit],
      labelAnchor: 'top',
      tickFormat: (d: number) => `${d > 0 ? '+' : ''}${d}%`,
    },
    marks: [
      Plot.gridY({ stroke: '#D9D9D4', strokeOpacity: 1 }),
      Plot.barY(rows, {
        x: 'year',
        y: 'anomalyPct',
        fill: (d: ChirpsRow) => ((d.anomalyPct ?? 0) >= 0 ? WET : DRY),
        fillOpacity: (d: ChirpsRow) => (d.preliminary ? 0.45 : 1),
        stroke: (d: ChirpsRow) => ((d.anomalyPct ?? 0) >= 0 ? WET : DRY),
        strokeWidth: 0.75,
        title: (d: ChirpsRow) =>
          `${d.year}${d.regime ? ` (${d.regime})` : ''}\n`
          + `${d.rainfallMm === null ? 'No total' : `${d.rainfallMm.toFixed(0)} mm`}`
          + (d.preliminary ? '\nPreliminary' : ''),
      }),
      Plot.ruleY([0], { stroke: '#1A1A1A', strokeWidth: 1.25 }),
    ],
    ariaLabel:
      'Season rainfall anomaly against the climatology, by year. '
      + `${rows.filter((r) => (r.anomalyPct ?? 0) < 0).length} of ${rows.length} seasons in the `
      + 'period were drier than the climatology.',
  });
}
