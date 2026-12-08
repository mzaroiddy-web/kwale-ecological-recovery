/**
 * A chart, described once and rendered anywhere.
 *
 * The panel and the enlarged modal show the same chart at different sizes with
 * different extras, so each chart is declared as a spec: how to draw it, what
 * series it has, and how to caption, summarise and export it. Adding a chart
 * later means writing one spec, not wiring two components.
 */

import type { ZoneType } from '../config/zones';
import type { IndexName } from '../services/IndexService';

export type LowQualityMode = 'show' | 'hide' | 'ring';

export interface ChartRenderOptions {
  width: number;
  /** Zones the viewer has switched off. */
  hidden: Set<string>;
  /** Zone to emphasise; the others are dimmed. */
  emphasis: string | null;
  /** Year window, from the modal's zoom brush. Null means the full range. */
  yearRange: [number, number] | null;
  lowQualityMode: LowQualityMode;
  index: IndexName;
  selectedYear: number;
}

export interface ChartPoint {
  year: number;
  value: number | null;
  lowQuality: boolean;
  /** Extra detail for the tooltip, already formatted. */
  detail?: string;
}

export interface ChartSeries {
  zoneId: string;
  label: string;
  color: string;
  type: ZoneType;
  points: ChartPoint[];
}

export interface ChartSpec {
  id: string;
  /** Figure number as printed, e.g. "Fig. 1." */
  figureNumber: string;
  /** Short name for the enlarge button and the modal heading. */
  title: string;
  /** The unit shown in the tooltip, e.g. "NDVI" or "ratio". */
  valueLabel: (options: ChartRenderOptions) => string;
  /** Build the plot. Null means there is nothing to draw. */
  render: (options: ChartRenderOptions) => SVGSVGElement | HTMLElement | null;
  /** Every series, before hiding; the legend needs them all. */
  series: (options: ChartRenderOptions) => ChartSeries[];
  caption: (options: ChartRenderOptions) => string;
  summary: (options: ChartRenderOptions) => string;
  emptyMessage: (options: ChartRenderOptions) => string;
}

/** Series actually drawn: visible, and inside the zoom window. */
export function visibleSeries(
  spec: ChartSpec,
  options: ChartRenderOptions,
): ChartSeries[] {
  return spec
    .series(options)
    .filter((s) => !options.hidden.has(s.zoneId))
    .map((s) => ({
      ...s,
      points: options.yearRange
        ? s.points.filter(
            (p) => p.year >= options.yearRange![0] && p.year <= options.yearRange![1],
          )
        : s.points,
    }));
}

/** Years present in the visible series, ascending. */
export function visibleYears(series: ChartSeries[]): number[] {
  return [...new Set(series.flatMap((s) => s.points.map((p) => p.year)))].sort(
    (a, b) => a - b,
  );
}

/** The year nearest a value, for the crosshair. */
export function nearestYear(years: number[], target: number): number | null {
  if (years.length === 0) return null;
  return years.reduce((best, year) =>
    Math.abs(year - target) < Math.abs(best - target) ? year : best,
  );
}

/** Apply the low-quality display mode to a series' points. */
export function applyLowQualityMode(
  series: ChartSeries[],
  mode: LowQualityMode,
): ChartSeries[] {
  if (mode !== 'hide') return series;
  return series.map((s) => ({
    ...s,
    points: s.points.map((p) => (p.lowQuality ? { ...p, value: null } : p)),
  }));
}

/** CSV of exactly what the chart is showing. */
export function chartCsvRows(
  series: ChartSeries[],
  valueLabel: string,
): Array<Record<string, string | number | null>> {
  const rows: Array<Record<string, string | number | null>> = [];
  for (const s of series) {
    for (const point of s.points) {
      rows.push({
        zone_id: s.zoneId,
        zone_name: s.label,
        zone_type: s.type,
        year: point.year,
        [valueLabel]: point.value,
        low_data_quality: point.lowQuality ? 'yes' : 'no',
      });
    }
  }
  return rows.sort(
    (a, b) =>
      String(a.zone_id).localeCompare(String(b.zone_id)) ||
      Number(a.year) - Number(b.year),
  );
}
