/**
 * CSV and the downloadable data package.
 *
 * status_{year}.csv matches the status table column for column, so a reader
 * can check every printed number against the file.
 */

import { STUDY } from '../config/app';
import { RECOVERY_CLASS_NOTE, recoveryClassLegend } from '../config/report';
import type { ChangeStatRow, MetaResponse } from '../services/IndexService';
import { toCSV, type CsvRow } from '../utils/csv';
import type { ZipEntry } from '../utils/zip';
import type { StatusSnapshot } from './snapshot';

const STATUS_COLUMNS = [
  'zone_id',
  'zone_name',
  'zone_type',
  'year',
  'index',
  'phase',
  'rehab_year_inferred',
  'rehab_year_number',
  'mean',
  'sd',
  'valid_percent',
  'valid_pixels',
  'total_pixels',
  'scenes_used',
  'baseline_mean',
  'recovery_vs_baseline',
  'recovery_vs_forest',
  'change_since_previous_good_year',
  'previous_good_year',
  'change_since_rehab_start',
  'sen_slope_per_year',
  'mann_kendall_p',
  'mann_kendall_n',
  'recovery_class',
  'low_data_quality',
];

function round(value: number | null | undefined, places: number): number | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null;
  return Number(value.toFixed(places));
}

export function statusCsvRows(snapshot: StatusSnapshot): CsvRow[] {
  return snapshot.zones.map((z) => ({
    zone_id: z.zoneId,
    zone_name: z.zoneName,
    zone_type: z.zoneType,
    year: snapshot.statusYear,
    index: snapshot.index,
    phase: z.phaseLabel,
    rehab_year_inferred: z.rehabYear,
    rehab_year_number: z.rehabYearNumber,
    mean: round(z.mean, 6),
    sd: round(z.sd, 6),
    valid_percent: round(z.validFraction === null ? null : z.validFraction * 100, 1),
    valid_pixels: z.validPixels,
    total_pixels: z.totalPixels,
    scenes_used: z.scenesUsed,
    baseline_mean: round(z.baselineMean, 6),
    recovery_vs_baseline: round(z.baselineRatio, 4),
    recovery_vs_forest: round(z.forestRatio, 4),
    change_since_previous_good_year: round(z.changeSincePrevious, 6),
    previous_good_year: z.previousGoodYear,
    change_since_rehab_start: round(z.changeSinceRehab, 6),
    sen_slope_per_year: round(z.slope, 6),
    mann_kendall_p: z.trend ? round(z.trend.p, 5) : null,
    mann_kendall_n: z.trend ? z.trend.n : null,
    recovery_class: z.recoveryClass?.label ?? null,
    low_data_quality: z.lowQuality ? 'yes' : 'no',
  }));
}

function authorLine(): string {
  const suffix = STUDY.confirmed ? '' : ' [TO CONFIRM]';
  return `author: ${STUDY.author} (${STUDY.institution})${suffix}`;
}

function headerLines(meta: MetaResponse | null, extra: string[]): string[] {
  return [
    'Kwale Ecological Recovery',
    authorLine(),
    ...extra,
    `data version: ${meta?.generatedAt ?? 'unknown'}`,
    `exported: ${new Date().toISOString()}`,
    `recovery classes: ${recoveryClassLegend()}`,
    RECOVERY_CLASS_NOTE,
  ];
}

export function statusCsv(snapshot: StatusSnapshot, meta: MetaResponse | null): string {
  return toCSV(statusCsvRows(snapshot), {
    columns: STATUS_COLUMNS,
    headerLines: headerLines(meta, [
      `report: recovery status, ${snapshot.index}, ${snapshot.statusYear}`,
      `scope: uses data from ${snapshot.firstYear} to ${snapshot.statusYear} only`,
    ]),
  });
}

/**
 * The engine's own change statistics, exactly as section 4 prints them.
 *
 * All five published classes are written out, not the three the report
 * collapses them to: the collapse is a reading aid for a printed page, and a
 * data file should not throw away a distinction the engine made.
 */
export function changeStatsCsv(rows: ChangeStatRow[], meta: MetaResponse | null): string {
  const classKeys = (meta?.change?.classes ?? []).map((c) => c.key);
  const out: CsvRow[] = rows.map((r) => {
    const row: CsvRow = {
      zone_id: r.zoneId,
      zone_type: r.zoneType,
      index: r.index,
      from_year: r.from,
      to_year: r.to,
      mean_delta: round(r.meanDelta, 6),
      valid_pixels: r.validPixels,
    };
    for (const key of classKeys) {
      row[`pct_${key}`] = round(r.classPct?.[key] ?? null, 2);
    }
    return row;
  });

  return toCSV(out, {
    headerLines: headerLines(meta, [
      'report: change detection, per zone and interval',
      'percentages are shares of each zone’s valid pixels, not of its area',
    ]),
  });
}

/** Per-zone valid-pixel detail and the scene list for the status year. */
export function qualityCsv(
  snapshot: StatusSnapshot,
  scenes: Array<{ id: string; date: string; cloudPct: number; sensor: string }>,
  meta: MetaResponse | null,
): string {
  const rows: CsvRow[] = snapshot.zones.map((z) => ({
    zone_id: z.zoneId,
    zone_name: z.zoneName,
    year: snapshot.statusYear,
    valid_pixels: z.validPixels,
    total_pixels: z.totalPixels,
    valid_percent: round(z.validFraction === null ? null : z.validFraction * 100, 1),
    low_data_quality: z.lowQuality ? 'yes' : 'no',
    scenes_used: scenes.length,
  }));

  return toCSV(rows, {
    headerLines: headerLines(meta, [
      `report: data quality, ${snapshot.index}, ${snapshot.statusYear}`,
    ]),
  });
}

export function scenesCsv(
  year: number,
  scenes: Array<{ id: string; date: string; cloudPct: number; sensor: string }>,
  meta: MetaResponse | null,
): string {
  const rows: CsvRow[] = scenes.map((s) => ({
    year,
    scene_id: s.id,
    date: s.date,
    sensor: s.sensor,
    cloud_percent: round(s.cloudPct, 1),
  }));
  return toCSV(rows, {
    columns: ['year', 'scene_id', 'date', 'sensor', 'cloud_percent'],
    headerLines: headerLines(meta, [`report: scenes used, ${year}`]),
  });
}

export interface PackageInput {
  snapshot?: StatusSnapshot;
  /** The engine's change statistics for the intervals the report drew. */
  changeRows?: ChangeStatRow[];
  scenes?: Array<{ id: string; date: string; cloudPct: number; sensor: string }>;
  meta: MetaResponse | null;
  /** The full series, so the package is self-contained. */
  seriesCsv?: string;
}

/** Files that go into the downloadable .zip. */
export function packageEntries(input: PackageInput): ZipEntry[] {
  const entries: ZipEntry[] = [];
  const { snapshot, changeRows, meta } = input;

  if (snapshot) {
    entries.push({
      name: `status_${snapshot.statusYear}.csv`,
      content: statusCsv(snapshot, meta),
    });
    if (input.scenes) {
      entries.push({
        name: `quality_${snapshot.statusYear}.csv`,
        content: qualityCsv(snapshot, input.scenes, meta),
      });
      entries.push({
        name: `scenes_${snapshot.statusYear}.csv`,
        content: scenesCsv(snapshot.statusYear, input.scenes, meta),
      });
    }
  }

  if (changeRows && changeRows.length > 0) {
    entries.push({ name: 'change_classes.csv', content: changeStatsCsv(changeRows, meta) });
  }

  if (input.seriesCsv) {
    entries.push({ name: 'series_all_years.csv', content: input.seriesCsv });
  }

  if (meta) {
    entries.push({ name: 'meta.json', content: JSON.stringify(meta, null, 1) });
  }

  entries.push({ name: 'README.txt', content: readmeText(input) });
  return entries;
}

function readmeText(input: PackageInput): string {
  const { snapshot, changeRows, meta } = input;
  const suffix = STUDY.confirmed ? '' : '  [TO CONFIRM]';
  const lines = [
    'Kwale Ecological Recovery — data package',
    '',
    `Author: ${STUDY.author} (${STUDY.institution})${suffix}`,
    `Data version (engine run): ${meta?.generatedAt ?? 'unknown'}`,
    `Exported: ${new Date().toISOString()}`,
    '',
  ];

  if (snapshot) {
    lines.push(
      `status_${snapshot.statusYear}.csv — one row per zone, matching the status table.`,
      `  Scope: data from ${snapshot.firstYear} to ${snapshot.statusYear} only. Values are as`,
      `  they would have been computed in ${snapshot.statusYear}; later years are excluded.`,
      `quality_${snapshot.statusYear}.csv — valid-pixel counts per zone.`,
      `scenes_${snapshot.statusYear}.csv — the Landsat scenes behind that year's composite.`,
      '',
    );
  }
  if (changeRows && changeRows.length > 0) {
    lines.push(
      'change_classes.csv — per-zone mean delta and class shares for every published interval.',
      '',
    );
  }

  lines.push(
    'series_all_years.csv — the full zonal series for the selected parameter.',
    'meta.json — the engine run that produced these numbers: method, palettes,',
    '  baseline window and inferred rehabilitation years.',
    '',
    `Recovery classes (NDVI/SAVI): ${recoveryClassLegend()}`,
    RECOVERY_CLASS_NOTE,
    '',
    'NDVI and SAVI are unitless; LST is in degrees Celsius (°C). Statistics are',
    'computed at Landsat 30 m from dry-season (January–March) median composites,',
    'with water masked and each zone buffered 30 m inward. This app is independent',
    'and not affiliated with Base Titanium.',
  );

  return lines.join('\n');
}
