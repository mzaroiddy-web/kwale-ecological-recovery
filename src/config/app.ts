/**
 * Application-wide configuration.
 * Everything tunable about the study design lives here so that the backend,
 * the Earth Engine script and this front end can be kept in step.
 */

export type DataSource = 'static' | 'mock' | 'api';

/** Dry-season window used for compositing (1-based months, inclusive). */
export const SEASON = { startMonth: 1, endMonth: 3 } as const;

/** First year on record. Landsat 7 covers the whole study area from here. */
export const YEAR_START = 2000;

/**
 * Last year of the fallback range, derived from the clock rather than written
 * down. meta.years replaces it the moment the engine's file loads, so this
 * only governs the first paint -- but a literal here went stale and showed
 * through: the period presets were built from it once and never rebuilt, so
 * the filter offered "Full record (2000-2025)" months after 2026 was
 * published. A year that advances by itself cannot drift from the data.
 *
 * The Jan-Mar season of year Y is only complete once March of Y has passed,
 * so before April the newest season on offer is the previous year's.
 */
export function latestPlausibleSeason(now: Date = new Date()): number {
  const year = now.getUTCFullYear();
  // getUTCMonth is 0-based: 2 is March, so month > 2 means April or later.
  return now.getUTCMonth() > SEASON.endMonth - 1 ? year : year - 1;
}

export const YEAR_END: number = Math.max(YEAR_START, latestPlausibleSeason());

/** All analysis years, ascending. */
export const YEARS: number[] = Array.from(
  { length: YEAR_END - YEAR_START + 1 },
  (_, i) => YEAR_START + i,
);

/** Default year shown on first load (most recent). */
export const DEFAULT_YEAR = YEAR_END;

/**
 * The period filter's full range: the whole record, whatever the record is.
 * periodPresets clamps it to the years actually delivered, so a reader who
 * has not moved the filter is always looking at everything there is.
 */
export const PERIOD_FULL: readonly [number, number] = [YEAR_START, YEAR_END];

/**
 * Iddy's study window, the period the written report covers.
 *
 * Deliberately a fixed pair and not "2013 to the present": it names the window
 * the thesis actually analysed, so it must not quietly widen as new seasons
 * land. The preset's LABEL is still built from the clamped range, so it can
 * never advertise a year the data does not have.
 */
export const THESIS_PERIOD: readonly [number, number] = [2013, 2026];

export interface PeriodPreset {
  id: string;
  label: string;
  range: [number, number];
}

/**
 * Presets clamped to the years actually on record, so a preset can never
 * select a window with no data in it. A preset whose window falls entirely
 * outside the record is dropped rather than offered as an empty view.
 */
export function periodPresets(years: readonly number[]): PeriodPreset[] {
  if (years.length === 0) return [];
  const first = Math.min(...years);
  const last = Math.max(...years);
  const clamp = (range: readonly [number, number]): [number, number] | null => {
    const lo = Math.max(first, range[0]);
    const hi = Math.min(last, range[1]);
    return lo <= hi ? [lo, hi] : null;
  };

  const out: PeriodPreset[] = [];
  const full = clamp(PERIOD_FULL);
  if (full) out.push({ id: 'full', label: `Full record (${full[0]}–${full[1]})`, range: full });
  const thesis = clamp(THESIS_PERIOD);
  if (thesis) {
    out.push({
      id: 'thesis',
      label: `${thesis[0]}–${thesis[1]} (thesis period)`,
      range: thesis,
    });
  }
  return out;
}

/** The window the app opens on: the whole record. */
export function defaultPeriod(years: readonly number[]): [number, number] {
  const presets = periodPresets(years);
  return presets[0]?.range ?? [PERIOD_FULL[0], PERIOD_FULL[1]];
}

/** Assumed start of mining disturbance; used by the mock generator only. */
export const MINING_START_YEAR = 2013;

/** Valid-pixel fraction below which a record is flagged "low data quality". */
export const LOW_QUALITY_THRESHOLD = 0.7;

/**
 * Which service implementation to use. One line to switch.
 *  - "static": the JSON the Earth Engine workflow commits into public/data
 *    (what the deployed site uses);
 *  - "mock": deterministic synthetic sample data, for UI work offline;
 *  - "api": a live backend implementing docs/api-contract.md.
 */
export const DATA_SOURCE: DataSource =
  (import.meta.env?.VITE_DATA_SOURCE as DataSource) ?? 'static';

/** Base URL of the backend API. Never contains credentials. */
export const API_BASE_URL: string =
  (import.meta.env?.VITE_API_BASE_URL as string) ?? 'http://localhost:8080';

/** Request timeout for the real API, in milliseconds. */
export const API_TIMEOUT_MS = 30_000;

/**
 * CHIRPS citation, used wherever rainfall provenance is printed. Overridden by
 * meta.chirps.citation when the engine has written one, so the published data
 * stays the authority on which dataset produced it.
 */
export const CHIRPS_CITATION =
  'Climate Hazards Center Infrared Precipitation with Stations version 3, doi:10.15780/G2JQ0P (2025)';

/** Study-area GeoJSON files, served from /public/data. */
export const DATA_FILES = {
  studyArea: 'data/study_area.geojson',
  miningLease: 'data/mining_lease.geojson',
  zones: 'data/zones.geojson',
  water: 'data/water.geojson',
  /** Tailings storage facility: display only, never analysed. */
  tsf: 'data/tsf.geojson',
  /** Kenya and Kwale outlines for the report's locator inset. */
  locator: 'data/kenya_locator.geojson',
} as const;

/** Files the Earth Engine workflow writes, read by StaticIndexService. */
export const STATIC_FILES = {
  meta: 'data/meta.json',
  stats: 'data/stats.json',
  scenes: 'data/scenes.json',
  chirps: 'data/chirps.json',
  changeStats: 'data/change_stats.json',
  tests: 'data/tests.json',
  validation: 'data/validation.json',
} as const;

/** Provenance of each boundary layer, shown in the methods drawer. */
export const LAYER_SOURCES = {
  miningLease: 'Base Titanium operations map (2024), digitised by the author',
  studyArea: 'Author-defined analysis extent',
  zones: 'Author-digitised dune blocks and gazetted forest reserves',
  water: 'Author-digitised surface water bodies',
  tsf: 'Base Titanium operations map (2024), digitised by the author',
} as const;

/** Map view defaults (study-area centroid, WGS84 [lat, lng]). */
export const MAP_DEFAULT_CENTER: [number, number] = [-4.4047, 39.4467];
export const MAP_DEFAULT_ZOOM = 11;

/** Study attribution, shown in the welcome window. */
export const STUDY = {
  author: 'Iddy Katana Nzaro',
  institution: 'University of Nairobi',
  confirmed: true,
} as const;

/** Credits shown in the map attribution control for every view. */
export const DATA_CREDIT =
  'Landsat (USGS) & CHIRPS (UCSB), processed in Google Earth Engine';

/** Human-readable month abbreviations for the season label. */
export const MONTH_ABBR = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

export function seasonLabel(year: number): string {
  const a = MONTH_ABBR[SEASON.startMonth - 1];
  const b = MONTH_ABBR[SEASON.endMonth - 1];
  return `${a}–${b} ${year}`;
}

export function seasonWindowLabel(): string {
  const a = MONTH_ABBR[SEASON.startMonth - 1];
  const b = MONTH_ABBR[SEASON.endMonth - 1];
  return `${a}–${b}`;
}
