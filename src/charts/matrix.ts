/**
 * The zone-by-year matrix and the net-change bars that sit under it.
 *
 * Both are built from stats.json, the same table the trend lines come from.
 * They exist because eight overlapping lines answer "which zone is highest?"
 * well and "which zone-years are missing?" badly, and the missing years are
 * where this study's data-quality problems live.
 */
import * as Plot from '@observablehq/plot';
import { INDEX_DOMAIN, paletteFor } from '../config/palette';
import type { IndexName } from '../services/IndexService';
import type { MatrixCell, NetChangeRow } from '../state/selectors';
import { formatIndex } from '../utils/format';

/** Cells with no value at all: measured nowhere, or withheld. */
const NO_DATA_FILL = '#E8E8E2';

export interface MatrixChartInput {
  index: IndexName;
  cells: MatrixCell[];
  /** Zone to emphasise; the others are dimmed. */
  emphasis: string | null;
  selectedYear: number;
  width: number;
}

function valueText(value: number | null, index: IndexName): string {
  if (value === null || !Number.isFinite(value)) return 'no value';
  return index === 'LST' ? `${value.toFixed(1)} °C` : formatIndex(value);
}

export function matrixChart(input: MatrixChartInput): SVGSVGElement | HTMLElement | null {
  const { index, cells, emphasis, selectedYear, width } = input;
  if (cells.length === 0) return null;

  const zoneOrder = [...new Set(cells.map((c) => c.zoneName))];
  const withValue = cells.filter(
    (c): c is MatrixCell & { mean: number } => c.mean !== null && Number.isFinite(c.mean),
  );
  const missing = cells.filter((c) => c.mean === null);

  // Quantized rather than continuous, using the same palette and domain as the
  // map: a colour means the same value in both places, and the bins match the
  // classes the engine cuts the published vector layers at.
  const palette = paletteFor(index);
  const domain = INDEX_DOMAIN[index];

  const dim = (cell: { zoneId: string }): number =>
    emphasis === null || cell.zoneId === emphasis ? 1 : 0.35;

  return Plot.plot({
    width,
    height: Math.max(170, 34 + zoneOrder.length * 26),
    marginLeft: 124,
    marginBottom: 34,
    marginTop: 10,
    marginRight: 12,
    style: {
      background: 'transparent',
      color: '#1A1A1A',
      fontFamily: 'IBM Plex Sans, system-ui, sans-serif',
      fontSize: '11px',
    },
    x: { label: 'Year', tickFormat: (d: number) => String(d), type: 'band' },
    y: { label: null, domain: zoneOrder },
    color: {
      type: 'quantize',
      domain,
      range: palette,
      legend: true,
      label: index === 'LST' ? 'LST (°C)' : index,
      tickFormat: (d: number) => (index === 'LST' ? d.toFixed(0) : d.toFixed(2)),
    },
    marks: [
      // Every cell gets a neutral tile first, so a year with no value reads as
      // a hole in the record rather than as the lowest value on the ramp.
      Plot.cell(missing, {
        x: 'year',
        y: 'zoneName',
        fill: NO_DATA_FILL,
        fillOpacity: dim,
        title: (d: MatrixCell) =>
          `${d.zoneName}, ${d.year}\n`
          + (d.withheld
            ? 'Withheld: computed from too few valid pixels'
            : 'No value published for this year'),
      }),
      Plot.cell(withValue, {
        x: 'year',
        y: 'zoneName',
        fill: 'mean',
        fillOpacity: dim,
        title: (d: MatrixCell) =>
          `${d.zoneName}, ${d.year}\n${valueText(d.mean, index)}`
          + (d.lowQuality ? '\nLow data quality (under 70 % valid pixels)' : ''),
      }),
      // Low-quality years are marked rather than hidden: the value is real, it
      // is just built on fewer pixels than the rest of the row.
      Plot.dot(
        withValue.filter((c) => c.lowQuality),
        {
          x: 'year',
          y: 'zoneName',
          r: 1.6,
          fill: '#1A1A1A',
          fillOpacity: 0.55,
          stroke: '#FFFFFF',
          strokeWidth: 0.5,
        },
      ),
      Plot.ruleX([selectedYear], { stroke: '#1A1A1A', strokeWidth: 1.4, strokeOpacity: 0.7 }),
    ],
    ariaLabel:
      `Matrix of mean ${index} by zone and year. Grey cells have no published value; `
      + 'dotted cells are flagged low data quality.',
  });
}

export interface NetChangeChartInput {
  index: IndexName;
  rows: NetChangeRow[];
  /** Colour for a change in the good direction, and in the bad one. */
  improveColor: string;
  declineColor: string;
  /** True where a fall in the index is the improvement (LST). */
  inverted: boolean;
  emphasis: string | null;
  width: number;
}

export function netChangeChart(
  input: NetChangeChartInput,
): SVGSVGElement | HTMLElement | null {
  const { index, rows, improveColor, declineColor, inverted, emphasis, width } = input;
  if (rows.length === 0) return null;

  // Sorted by net change, best first, because the chart's whole job is the
  // ranking. The matrix above it keeps the zones in registry order, so nothing
  // is lost by ordering this one by value.
  const sorted = [...rows].sort((a, b) =>
    inverted ? a.net - b.net : b.net - a.net,
  );
  const improved = (row: NetChangeRow): boolean => (inverted ? row.net < 0 : row.net > 0);

  return Plot.plot({
    width,
    height: Math.max(150, 30 + sorted.length * 24),
    marginLeft: 124,
    marginBottom: 34,
    marginTop: 8,
    marginRight: 44,
    style: {
      background: 'transparent',
      color: '#1A1A1A',
      fontFamily: 'IBM Plex Sans, system-ui, sans-serif',
      fontSize: '11px',
    },
    x: {
      label: index === 'LST' ? `Net change (°C)` : `Net change in ${index}`,
      grid: true,
      labelAnchor: 'center',
    },
    y: { label: null, domain: sorted.map((r) => r.zoneName) },
    marks: [
      Plot.barX(sorted, {
        y: 'zoneName',
        x: 'net',
        fill: (d: NetChangeRow) => (improved(d) ? improveColor : declineColor),
        fillOpacity: (d: NetChangeRow) =>
          emphasis === null || d.zoneId === emphasis ? 1 : 0.4,
        title: (d: NetChangeRow) =>
          `${d.zoneName}\n${d.firstYear}: ${valueText(d.firstMean, index)}\n`
          + `${d.lastYear}: ${valueText(d.lastMean, index)}\n`
          + `Net: ${d.net > 0 ? '+' : ''}${valueText(d.net, index)}`
          + (d.lowQuality ? '\nOne or both endpoints are low-quality years' : ''),
      }),
      // The endpoint years, printed past the end of each bar: two zones can
      // have different windows inside the same period, and a bare bar would
      // hide that. Two marks because the anchor has to flip with the sign and
      // Plot takes it per mark, not per datum.
      ...([
        [sorted.filter((d) => d.net >= 0), 'start' as const, 4],
        [sorted.filter((d) => d.net < 0), 'end' as const, -4],
      ] as const).map(([data, textAnchor, dx]) =>
        Plot.text(data, {
          y: 'zoneName',
          x: 'net',
          text: (d: NetChangeRow) =>
            `${d.firstYear}–${d.lastYear}${d.lowQuality ? ' †' : ''}`,
          textAnchor,
          dx,
          fill: '#55554F',
          fontSize: 9.5,
        }),
      ),
      Plot.ruleX([0], { stroke: '#1A1A1A', strokeWidth: 1.2 }),
    ],
    ariaLabel:
      `Net change in ${index} per zone across the selected period, `
      + `${inverted ? 'cooling' : 'an increase'} shown as improvement.`,
  });
}
