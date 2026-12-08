/**
 * Observed series plus the fitted trend and its extrapolation.
 *
 * Deliberately draws the fitted part of the line as well as the projection, in
 * different weights. A chart that showed only the extrapolation would hide how
 * well the straight line described the years it was fitted to, which is the one
 * piece of evidence a reader has for whether to believe the rest of it.
 */
import * as Plot from '@observablehq/plot';
import type { IndexName } from '../services/IndexService';
import { FORECAST_DISCLAIMER, type ForecastPoint } from '../services/forecast';
import { formatIndex } from '../utils/format';

export interface ForecastChartInput {
  index: IndexName;
  zoneName: string;
  observed: { year: number; value: number | null }[];
  /** Fitted years and extrapolated years, from the regression. */
  points: ForecastPoint[];
  /** Mean of the reference forests, when known. */
  forestBenchmark: number | null;
  /** The zone's own pre-mining mean, when known. */
  baseline: number | null;
  width: number;
}

const OBSERVED = '#1A664D';
const FITTED = '#6D28D9';

export function forecastChart(input: ForecastChartInput): SVGSVGElement | HTMLElement {
  const { index, zoneName, observed, points, forestBenchmark, baseline, width } = input;

  const validObserved = observed.filter(
    (d): d is { year: number; value: number } => d.value !== null && Number.isFinite(d.value),
  );
  const fitted = points.filter((p) => !p.extrapolated);
  const projected = points.filter((p) => p.extrapolated);

  // Bridge so the projected line starts where the fitted line ends rather than
  // appearing to jump.
  const lastFitted = fitted[fitted.length - 1];
  const bridged = lastFitted ? [lastFitted, ...projected] : projected;

  // The domain follows the data, including the interval. Nothing is clamped: if
  // a straight line runs past what the index can physically reach, the reader
  // should see it leave the plausible range rather than be shown a tidy curve
  // that stops at a limit the model does not know about.
  const refs = [forestBenchmark, baseline].filter((v): v is number => v !== null);
  const all = [
    ...refs,
    ...validObserved.map((d) => d.value),
    ...points.flatMap((p) => [p.lower, p.upper]),
  ];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const pad = (hi - lo) * 0.06 || 0.02;

  const marks: Plot.Markish[] = [
    Plot.gridY({ stroke: '#D9D9D4', strokeOpacity: 1 }),
    // 95% prediction interval across the whole fitted and projected span.
    Plot.areaY(points, {
      x: 'year', y1: 'lower', y2: 'upper',
      fill: FITTED, fillOpacity: 0.12,
    }),
  ];

  if (forestBenchmark !== null) {
    marks.push(
      Plot.ruleY([forestBenchmark], { stroke: '#065F46', strokeDasharray: '6 4', strokeWidth: 1.5 }),
      Plot.text([{ y: forestBenchmark }], {
        y: 'y', frameAnchor: 'right', dy: -8, dx: -2, textAnchor: 'end',
        text: () => `Forest benchmark (${formatIndex(forestBenchmark, index)})`,
        fill: '#065F46', fontSize: 10,
      }),
    );
  }
  if (baseline !== null) {
    marks.push(
      Plot.ruleY([baseline], { stroke: '#8C510A', strokeDasharray: '3 3', strokeWidth: 1.5 }),
      Plot.text([{ y: baseline }], {
        y: 'y', frameAnchor: 'left', dy: -8, dx: 2, textAnchor: 'start',
        text: () => `Pre-mining baseline (${formatIndex(baseline, index)})`,
        fill: '#8C510A', fontSize: 10,
      }),
    );
  }

  marks.push(
    // The fitted line, solid: these are the years the regression saw.
    Plot.line(fitted, { x: 'year', y: 'value', stroke: FITTED, strokeWidth: 1.6, strokeOpacity: 0.75 }),
    // The extrapolation, dashed: beyond the data.
    Plot.line(bridged, { x: 'year', y: 'value', stroke: FITTED, strokeDasharray: '5 3', strokeWidth: 2.2 }),
    Plot.line(validObserved, { x: 'year', y: 'value', stroke: OBSERVED, strokeWidth: 2.2 }),
    Plot.dot(validObserved, {
      x: 'year', y: 'value', fill: OBSERVED, r: 2.8,
      title: (d: { year: number; value: number }) =>
        `${zoneName} observed\n${d.year}: ${formatIndex(d.value, index)}`,
    }),
    Plot.dot(projected, {
      x: 'year', y: 'value', fill: FITTED, r: 2.6,
      title: (d: ForecastPoint) =>
        `${zoneName} trend extrapolation\n${d.year}: ${formatIndex(d.value, index)}\n`
        + `95% prediction interval: ${formatIndex(d.lower, index)} to ${formatIndex(d.upper, index)}\n`
        + FORECAST_DISCLAIMER,
    }),
  );

  return Plot.plot({
    width,
    height: Math.max(240, Math.min(320, width * 0.5)),
    marginLeft: 52, marginBottom: 34, marginTop: 18, marginRight: 14,
    style: {
      background: 'transparent', color: '#1A1A1A',
      fontFamily: 'IBM Plex Sans, system-ui, sans-serif', fontSize: '11px',
    },
    x: { label: 'Year', tickFormat: (d: number) => String(d), labelAnchor: 'right', labelOffset: 28 },
    y: {
      label: index === 'LST' ? 'LST (°C)' : index,
      domain: [lo - pad, hi + pad],
      labelAnchor: 'top',
    },
    marks,
    ariaLabel: `Observed ${index} for ${zoneName}, with a least-squares trend and its `
      + `extrapolation and 95% prediction interval. ${FORECAST_DISCLAIMER}.`,
  });
}
