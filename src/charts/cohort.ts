/**
 * Three groups, one line each: the rehabilitated dunes, the reference forests
 * and the active mine pit.
 *
 * This is the comparison the written report leads with. The per-zone trends
 * chart carries more information, but it cannot make this particular point,
 * because the answer to "has rehabilitation worked?" is a statement about the
 * dunes as a set, read against the two things that bracket them: intact forest
 * above, open pit below.
 */
import * as Plot from '@observablehq/plot';
import { INDEX_DOMAIN } from '../config/palette';
import type { IndexName } from '../services/IndexService';
import type { CohortPoint } from '../state/selectors';
import { formatIndex } from '../utils/format';

export interface CohortChartInput {
  index: IndexName;
  points: CohortPoint[];
  selectedYear: number;
  width: number;
  /** Draw the hollow ring on low-quality points. */
  ringLowQuality?: boolean;
}

function valueText(value: number | null, index: IndexName): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return index === 'LST' ? `${value.toFixed(1)} °C` : formatIndex(value);
}

export function cohortChart(input: CohortChartInput): SVGSVGElement | HTMLElement | null {
  const { index, points, selectedYear, width, ringLowQuality = true } = input;
  const withValue = points.filter(
    (p): p is CohortPoint & { mean: number } => p.mean !== null && Number.isFinite(p.mean),
  );
  if (withValue.length === 0) return null;

  // The band is the spread across the group's own members, not a confidence
  // interval. A wide band means the blocks disagree with each other, which is
  // a finding in its own right and the reason the band is drawn at all.
  const band = withValue.filter(
    (p): p is CohortPoint & { mean: number; min: number; max: number } =>
      p.min !== null && p.max !== null,
  );

  const values = [
    ...withValue.map((p) => p.mean),
    ...band.map((p) => p.min),
    ...band.map((p) => p.max),
  ];
  const base = INDEX_DOMAIN[index];
  const domain: [number, number] =
    index === 'LST'
      ? [
          Math.min(base[0], Math.floor(Math.min(...values) - 1)),
          Math.max(base[1], Math.ceil(Math.max(...values) + 1)),
        ]
      : base;

  const byCohort = (id: string) => withValue.filter((p) => p.cohortId === id);

  return Plot.plot({
    width,
    height: Math.max(220, Math.min(300, width * 0.6)),
    marginLeft: 50,
    marginBottom: 32,
    marginTop: 16,
    marginRight: 14,
    style: {
      background: 'transparent',
      color: '#1A1A1A',
      fontFamily: 'IBM Plex Sans, system-ui, sans-serif',
      fontSize: '11px',
    },
    x: { label: 'Year', tickFormat: (d: number) => String(d) },
    y: {
      label: index === 'LST' ? 'LST (°C)' : index,
      domain,
      labelAnchor: 'top',
      grid: true,
    },
    marks: [
      Plot.areaY(band, {
        x: 'year',
        y1: 'min',
        y2: 'max',
        fill: 'color',
        fillOpacity: 0.14,
      }),
      ...['mined', 'reference', 'active_mine'].map((id) =>
        Plot.line(byCohort(id), {
          x: 'year',
          y: 'mean',
          stroke: 'color',
          strokeWidth: id === 'mined' ? 2.6 : 1.9,
          strokeDasharray: id === 'active_mine' ? '5 3' : undefined,
        }),
      ),
      Plot.dot(withValue, {
        x: 'year',
        y: 'mean',
        fill: 'color',
        r: 2.4,
        title: (d: CohortPoint) =>
          `${d.label}, ${d.year}\n${valueText(d.mean, index)}`
          + (d.n > 1
            ? `\nMean of ${d.n} zones (${valueText(d.min, index)} to ${valueText(d.max, index)})`
            : '\n1 zone')
          + (d.lowQuality ? '\nIncludes a low-quality year' : ''),
      }),
      ...(ringLowQuality
        ? [
            Plot.dot(
              withValue.filter((p) => p.lowQuality),
              { x: 'year', y: 'mean', stroke: 'color', r: 4.4, strokeWidth: 1.2 },
            ),
          ]
        : []),
      Plot.ruleX([selectedYear], { stroke: '#1A1A1A', strokeWidth: 1.2, strokeOpacity: 0.65 }),
    ],
    ariaLabel:
      `Mean ${index} for the rehabilitated dunes, the reference forests and the active `
      + 'mine pit, with each group’s spread shown as a band.',
  });
}
