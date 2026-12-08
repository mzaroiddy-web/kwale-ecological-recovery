/**
 * Figures 2 and 3 of the status report.
 *
 * Both draw only from the snapshot's `rowsUpTo`, so later years are absent by
 * construction rather than by a filter that someone might forget.
 */

import * as Plot from '@observablehq/plot';
import { INDEX_DOMAIN } from '../config/palette';
import { RECOVERY_CLASSES } from '../config/report';
import type { ZoneType } from '../config/zones';
import type { IndexName } from '../services/IndexService';
import type { StatusSnapshot } from '../report/snapshot';
import { needsDarkOutline } from '../utils/color';
import { formatIndex, formatRatio } from '../utils/format';

const REFERENCE_BAND_COLOR = '#009E73';

interface SeriesPoint {
  zoneId: string;
  zoneName: string;
  type: ZoneType;
  color: string;
  year: number;
  mean: number | null;
}

function reportYDomain(index: IndexName, values: number[]): [number, number] {
  const base = INDEX_DOMAIN[index];
  if (index !== 'LST' || values.length === 0) return base;
  return [
    Math.min(base[0], Math.floor(Math.min(...values) - 1)),
    Math.max(base[1], Math.ceil(Math.max(...values) + 1)),
  ];
}

/**
 * Fig. 2: the series up to the status year, with the status year marked and
 * each mined zone's pre-mining baseline drawn as a dashed line.
 */
export function statusTimeSeriesChart(
  snapshot: StatusSnapshot,
  width: number,
): SVGSVGElement | HTMLElement {
  const byId = new Map(snapshot.zones.map((z) => [z.zoneId, z]));

  const points: SeriesPoint[] = snapshot.rowsUpTo
    .map((row): SeriesPoint | null => {
      const zone = byId.get(row.zoneId);
      if (!zone) return null;
      return {
        zoneId: row.zoneId,
        zoneName: zone.zoneName,
        type: zone.zoneType,
        color: zone.color,
        year: row.year,
        mean: row.mean,
      };
    })
    .filter((p): p is SeriesPoint => p !== null);

  const mined = points.filter((p) => p.type === 'mined');
  const reference = points.filter((p) => p.type === 'reference');

  // Reference forests as a min-max band plus a mean line.
  const byYear = new Map<number, number[]>();
  for (const point of reference) {
    if (point.mean === null) continue;
    const list = byYear.get(point.year) ?? [];
    list.push(point.mean);
    byYear.set(point.year, list);
  }
  const band = [...byYear.entries()]
    .map(([year, values]) => ({
      year,
      min: Math.min(...values),
      max: Math.max(...values),
      mean: values.reduce((a, b) => a + b, 0) / values.length,
    }))
    .sort((a, b) => a.year - b.year);

  // One dashed baseline per mined zone that has one.
  const baselines = snapshot.zones
    .filter((z) => z.zoneType === 'mined' && z.baselineMean !== null)
    .map((z) => ({ zoneId: z.zoneId, color: z.color, baseline: z.baselineMean as number }));

  const numericValues = points
    .map((p) => p.mean)
    .filter((v): v is number => v !== null && Number.isFinite(v));

  const marks: Plot.Markish[] = [
    Plot.gridY({ stroke: '#D9D9D4', strokeOpacity: 1 }),

    band.length > 0
      ? Plot.areaY(band, { x: 'year', y1: 'min', y2: 'max', fill: REFERENCE_BAND_COLOR, fillOpacity: 0.16 })
      : null,
    band.length > 0
      ? Plot.line(band, { x: 'year', y: 'mean', stroke: REFERENCE_BAND_COLOR, strokeWidth: 1.75 })
      : null,

    // Pre-mining baselines, dashed, in each zone's colour.
    ...baselines.map((b) =>
      Plot.ruleY([b.baseline], {
        stroke: b.color,
        strokeDasharray: '3 3',
        strokeWidth: 1,
        strokeOpacity: 0.8,
      }),
    ),

    // Dark halo under light colours, as in the on-screen figures.
    Plot.line(
      mined.filter((p) => needsDarkOutline(p.color)),
      { x: 'year', y: 'mean', z: 'zoneId', stroke: '#1A1A1A', strokeWidth: 3.2 },
    ),
    Plot.line(mined, { x: 'year', y: 'mean', z: 'zoneId', stroke: 'color', strokeWidth: 1.75 }),
    Plot.dot(mined, {
      x: 'year',
      y: 'mean',
      fill: 'color',
      r: 2.4,
      stroke: (d: SeriesPoint) => (needsDarkOutline(d.color) ? '#1A1A1A' : 'none'),
      strokeWidth: 0.8,
    }),

    Plot.ruleX([snapshot.statusYear], { stroke: '#1F4E79', strokeWidth: 1.5 }),
    Plot.text([{ year: snapshot.statusYear }], {
      x: 'year',
      frameAnchor: 'top',
      dy: -6,
      text: () => String(snapshot.statusYear),
      fill: '#1F4E79',
      fontFamily: 'IBM Plex Mono, monospace',
      fontSize: 10,
    }),
  ];

  const yLabel = snapshot.index === 'LST' ? 'Mean LST (°C)' : `Mean ${snapshot.index}`;

  return Plot.plot({
    width,
    height: Math.max(220, Math.min(300, width * 0.5)),
    marginLeft: snapshot.index === 'LST' ? 52 : 46,
    marginBottom: 34,
    marginTop: 18,
    marginRight: 12,
    style: {
      background: 'transparent',
      color: '#1A1A1A',
      fontFamily: 'IBM Plex Sans, system-ui, sans-serif',
      fontSize: '11px',
    },
    x: {
      label: 'Year',
      interval: 1,
      tickFormat: (d: number) => String(d),
      // Hard stop at the status year: later years are not drawn at all.
      domain: [snapshot.firstYear, snapshot.statusYear],
    },
    y: {
      label: yLabel,
      domain: reportYDomain(snapshot.index, numericValues),
      tickFormat: (d: number) => formatIndex(d, snapshot.index),
    },
    marks: marks.filter((m): m is Plot.Markish => m !== null),
    ariaLabel: `${yLabel} per zone up to ${snapshot.statusYear}.`,
  });
}

/**
 * Fig. 3: recovery against each mined zone's own baseline in the status year,
 * with the class thresholds drawn as reference lines.
 */
export function baselineRatioBarChart(
  snapshot: StatusSnapshot,
  width: number,
): SVGSVGElement | HTMLElement | null {
  const data = snapshot.zones
    .filter((z) => z.zoneType === 'mined' && z.baselineRatio !== null)
    .map((z) => ({
      zone: z.zoneName,
      ratio: z.baselineRatio as number,
      color: z.color,
      className: z.recoveryClass?.label ?? '—',
    }));

  if (data.length === 0) return null;

  const thresholds = RECOVERY_CLASSES.map((c) => c.min).filter(
    (m): m is number => m !== null,
  );
  const upper = Math.max(1.15, ...data.map((d) => d.ratio * 1.12));

  return Plot.plot({
    width,
    height: Math.max(180, 44 * data.length + 70),
    marginLeft: 150,
    marginRight: 16,
    marginTop: 16,
    marginBottom: 36,
    style: {
      background: 'transparent',
      color: '#1A1A1A',
      fontFamily: 'IBM Plex Sans, system-ui, sans-serif',
      fontSize: '11px',
    },
    x: {
      label: `${snapshot.index} ÷ pre-mining baseline`,
      domain: [0, upper],
      tickFormat: (d: number) => formatRatio(d),
    },
    y: { label: null, domain: data.map((d) => d.zone) },
    marks: [
      Plot.gridX({ stroke: '#D9D9D4', strokeOpacity: 1 }),
      Plot.barX(data, {
        x: 'ratio',
        y: 'zone',
        fill: 'color',
        stroke: '#1A1A1A',
        strokeWidth: 0.6,
        insetTop: 6,
        insetBottom: 6,
      }),
      // Class thresholds.
      ...thresholds.map((t) =>
        Plot.ruleX([t], { stroke: '#5F5F5A', strokeDasharray: '4 3', strokeWidth: 1 }),
      ),
      Plot.ruleX([1], { stroke: '#1A1A1A', strokeWidth: 1.4 }),
      Plot.text(data, {
        x: 'ratio',
        y: 'zone',
        text: (d: { ratio: number }) => formatRatio(d.ratio),
        textAnchor: 'start',
        dx: 6,
        fontFamily: 'IBM Plex Mono, monospace',
        fontSize: 10,
      }),
      Plot.ruleX([0], { stroke: '#1A1A1A' }),
    ],
    ariaLabel: `Recovery against each zone's own pre-mining baseline in ${snapshot.statusYear}.`,
  });
}

/** Text alternative for Fig. 3, also used as the figure's summary. */
export function baselineRatioSummary(snapshot: StatusSnapshot, index: IndexName): string {
  const parts = snapshot.zones
    .filter((z) => z.zoneType === 'mined' && z.baselineRatio !== null)
    .map(
      (z) =>
        `${z.zoneName}: ${formatRatio(z.baselineRatio)} of baseline (${z.recoveryClass?.label ?? '—'})`,
    );
  if (parts.length === 0) return 'No mined zone has a usable pre-mining baseline.';
  return `${index} against each zone's own pre-mining baseline in ${snapshot.statusYear}. ${parts.join('. ')}.`;
}
