/**
 * Deterministic sample-data implementation of the API contract.
 *
 * Nothing here comes from Earth Engine. Values are generated from a seeded RNG
 * so that the same year/zone/index always yields the same number.
 */

import { MINING_START_YEAR, SEASON, YEARS } from '../config/app';
import { INDEX_DOMAIN, INDEX_PALETTE, INDEX_PALETTES } from '../config/palette';
import { availableZones, type ZoneConfig } from '../config/zones';
import { seededNoise, seededRng, seededUnit } from './rng';
import {
  IndexServiceError,
  type ChangeStatsResponse,
  type ChangeSurface,
  type TestsPayload,
  type ValidationPayload,
  type IndexName,
  type IndexService,
  type IndexSurface,
  type MetaResponse,
  type Scene,
  type ScenesResponse,
  type StatRow,
  type StatsResponse,
  type TileResponse,
} from './IndexService';

const VALID_INDICES: ReadonlySet<string> = new Set<IndexName>(['NDVI', 'SAVI', 'LST', 'CHIRPS']);

const COLLECTIONS = [
  'LANDSAT/LT05/C02/T1_L2',
  'LANDSAT/LE07/C02/T1_L2',
  'LANDSAT/LC08/C02/T1_L2',
  'LANDSAT/LC09/C02/T1_L2',
];

const CLOUD_RULE =
  'CFMask: pixels flagged cloud, cloud shadow, dilated cloud or snow are masked; scenes with >60% scene cloud cover are excluded';

/** Years deliberately given poor coverage, to exercise the data-quality flag. */
const POOR_COVERAGE_YEARS = new Set([2003, 2011, 2016, 2022]);

/** Nominal 30 m pixel count for a zone of a given area. */
function totalPixelsFor(areaHa: number): number {
  return Math.max(1, Math.round((areaHa * 10000) / 900));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function signedUnit(...parts: Array<string | number>): number {
  return seededUnit(...parts) * 2 - 1;
}

/** Study-area CHIRPS rainfall anomaly (%) for a year. */
function chirpsAnomaly(year: number): number {
  return seededNoise('chirps', year) * 32;
}

/** Reference-forest mean for a year: stable, mild noise. */
function referenceMean(zone: ZoneConfig, year: number, index: IndexName): number {
  if (index === 'CHIRPS') return chirpsAnomaly(year);
  if (index === 'LST') {
    const base = 28.6;
    const zoneOffset = signedUnit(zone.id, index) * 0.7;
    const wobble = seededNoise(zone.id, index, year, 'ref') * 1.1;
    return base + zoneOffset + wobble;
  }
  const base = index === 'NDVI' ? 0.74 : 0.82;
  const zoneOffset = signedUnit(zone.id, index) * 0.03;
  const wobble = seededNoise(zone.id, index, year, 'ref') * 0.035;
  return base + zoneOffset + wobble;
}

/**
 * Mined-zone mean: pre-mining plateau, disturbance trough (or thermal peak for LST),
 * then asymptotic recovery toward pre-mining conditions.
 */
function minedMean(zone: ZoneConfig, year: number, index: IndexName): number {
  if (index === 'CHIRPS') return chirpsAnomaly(year);

  const r = seededRng(zone.id, 'profile');
  const startOffset = Math.floor(r() * 5); // 0-4 years after mining start
  const disturbStart = MINING_START_YEAR + startOffset;
  const disturbLength = 2 + Math.floor(r() * 3); // 2-4 years stripped
  const rehabStart = disturbStart + disturbLength;
  const recoveryRate = 0.18 + r() * 0.14;
  const ceiling = 0.76 + r() * 0.14;

  if (index === 'LST') {
    const intact = 29.8;
    const stripped = 36.8;
    const target = stripped - (stripped - intact) * ceiling;
    const noise = seededNoise(zone.id, index, year, 'mined') * 1.0;

    if (year < disturbStart) return intact + noise;
    if (year < rehabStart) {
      const t = (year - disturbStart + 1) / disturbLength;
      return intact + (stripped - intact) * Math.min(1, t) + noise * 0.5;
    }
    const recovered = 1 - Math.exp(-recoveryRate * (year - rehabStart));
    return stripped + (target - stripped) * recovered + noise;
  }

  const intact = index === 'NDVI' ? 0.71 : 0.79;
  const stripped = index === 'NDVI' ? 0.09 : 0.11;
  const target = intact * ceiling;
  const noise = seededNoise(zone.id, index, year, 'mined') * 0.03;

  if (year < disturbStart) {
    return intact + noise;
  }
  if (year < rehabStart) {
    const t = (year - disturbStart + 1) / disturbLength;
    return intact + (stripped - intact) * Math.min(1, t) + noise * 0.5;
  }
  const yearsSince = year - rehabStart;
  const recovered = 1 - Math.exp(-recoveryRate * yearsSince);
  return stripped + (target - stripped) * recovered + noise;
}

function rowFor(zone: ZoneConfig, year: number, index: IndexName, areaHa: number): StatRow {
  const totalPixels = totalPixelsFor(areaHa);

  const poor = POOR_COVERAGE_YEARS.has(year);
  const base = poor ? 0.35 : 0.9;
  const spread = poor ? 0.3 : 0.09;
  let fraction = clamp(base + seededNoise(zone.id, year, 'valid') * spread, 0, 1);

  if (year >= 2003 && year <= 2012) fraction *= 0.88;
  if (year === 2008 && zone.type === 'mined') fraction = 0;

  const validPixels = Math.round(totalPixels * fraction);
  if (validPixels === 0) {
    return { zoneId: zone.id, year, index, mean: null, sd: null, validPixels: 0, totalPixels };
  }

  const raw =
    zone.type === 'reference' ? referenceMean(zone, year, index) : minedMean(zone, year, index);

  const [dMin, dMax] = INDEX_DOMAIN[index];
  const mean = clamp(raw, dMin, dMax);

  let sd: number;
  if (index === 'LST') {
    const sdBase = zone.type === 'reference' ? 0.85 : 1.55;
    sd = clamp(
      sdBase + seededUnit(zone.id, year, index, 'sd') * 0.6 + (1 - fraction) * 0.4,
      0.2,
      4.5,
    );
  } else if (index === 'CHIRPS') {
    sd = 0;
  } else {
    const sdBase = zone.type === 'reference' ? 0.045 : 0.085;
    sd = clamp(
      sdBase + seededUnit(zone.id, year, index, 'sd') * 0.03 + (1 - fraction) * 0.02,
      0.01,
      0.4,
    );
  }

  return {
    zoneId: zone.id,
    year,
    index,
    mean: Number(mean.toFixed(6)),
    sd: Number(sd.toFixed(6)),
    validPixels,
    totalPixels,
  };
}

/** Sensors plausibly available in a given year. */
function sensorsFor(year: number): string[] {
  const sensors: string[] = [];
  if (year <= 2012) sensors.push('LANDSAT_5');
  if (year >= 1999) sensors.push('LANDSAT_7');
  if (year >= 2013) sensors.push('LANDSAT_8');
  if (year >= 2022) sensors.push('LANDSAT_9');
  return sensors;
}

const SENSOR_PREFIX: Record<string, string> = {
  LANDSAT_5: 'LT05',
  LANDSAT_7: 'LE07',
  LANDSAT_8: 'LC08',
  LANDSAT_9: 'LC09',
};

function scenesFor(year: number): Scene[] {
  const sensors = sensorsFor(year);
  if (sensors.length === 0) return [];
  const r = seededRng('scenes', year);
  const count = POOR_COVERAGE_YEARS.has(year) ? 1 + Math.floor(r() * 2) : 3 + Math.floor(r() * 4);
  const scenes: Scene[] = [];

  const spanDays = (SEASON.endMonth - SEASON.startMonth + 1) * 30;

  for (let i = 0; i < count; i += 1) {
    const sensor = sensors[Math.floor(r() * sensors.length)];
    const dayOffset = Math.floor((i / count) * spanDays + r() * 8);
    const date = new Date(Date.UTC(year, SEASON.startMonth - 1, 1 + dayOffset));
    const iso = date.toISOString().slice(0, 10);
    // Path 166, rows 062/063 cover the Kwale coast.
    const row = r() < 0.5 ? '062' : '063';
    scenes.push({
      id: `${SENSOR_PREFIX[sensor]}_166${row}_${iso.replace(/-/g, '')}`,
      date: iso,
      cloudPct: Number((r() * 55).toFixed(1)),
      sensor,
    });
  }
  return scenes.sort((a, b) => a.date.localeCompare(b.date));
}

/** Simulated Earth Engine latency, 300-1500 ms, deterministic per request. */
function latencyFor(key: string): number {
  return 300 + Math.round(seededUnit('latency', key) * 1200);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export interface MockOptions {
  /** Set to 0 in tests to skip the simulated latency. */
  latencyScale?: number;
}

export class MockIndexService implements IndexService {
  readonly isSample = true;
  readonly sourceLabel = 'Sample data (mock service)';

  private readonly latencyScale: number;

  constructor(options: MockOptions = {}) {
    this.latencyScale = options.latencyScale ?? 1;
  }

  private async delay(key: string): Promise<void> {
    const ms = Math.round(latencyFor(key) * this.latencyScale);
    if (ms > 0) await sleep(ms);
  }

  private assertYear(year: number): void {
    if (!YEARS.includes(year)) {
      throw new IndexServiceError('NOT_FOUND', `Year ${year} is outside the analysis period`, 404);
    }
  }

  private assertIndex(index: string): void {
    if (!VALID_INDICES.has(index)) {
      throw new IndexServiceError('BAD_REQUEST', `Unknown index '${index}'`, 400);
    }
  }

  async getMeta(): Promise<MetaResponse> {
    await this.delay('meta');
    return {
      years: [...YEARS],
      indices: ['NDVI', 'SAVI', 'LST'],
      season: { startMonth: SEASON.startMonth, endMonth: SEASON.endMonth },
      cloudRule: CLOUD_RULE,
      composite: 'median',
      collection: [...COLLECTIONS],
      palette: [...INDEX_PALETTE],
      palettes: {
        NDVI: [...INDEX_PALETTES.NDVI],
        SAVI: [...INDEX_PALETTES.SAVI],
        LST: [...INDEX_PALETTES.LST],
        CHIRPS: [...INDEX_PALETTES.CHIRPS],
      },
      domain: {
        NDVI: [...INDEX_DOMAIN.NDVI],
        SAVI: [...INDEX_DOMAIN.SAVI],
        LST: [...INDEX_DOMAIN.LST],
        CHIRPS: [...INDEX_DOMAIN.CHIRPS],
      },
    };
  }

  /** The sample service has no raster: the map shows a notice instead. */
  async getTiles(index: IndexName, year: number): Promise<TileResponse | null> {
    this.assertIndex(index);
    this.assertYear(year);
    await this.delay(`tiles:${index}:${year}`);
    return null;
  }

  /** No synthetic index surface either; the notice covers both. */
  async getSurface(index: IndexName, year: number): Promise<IndexSurface | null> {
    this.assertIndex(index);
    this.assertYear(year);
    return null;
  }

  /**
   * No synthetic change layer, for the same reason there is no synthetic index
   * surface: the map says so rather than drawing an invented one.
   */
  async getChangeSurface(index: IndexName): Promise<ChangeSurface | null> {
    this.assertIndex(index);
    return null;
  }

  /**
   * No synthetic change statistics.
   *
   * The mock fabricates zone means, which are clearly labelled as sample data
   * and are only ever read as a line on a chart. A class breakdown is a
   * different kind of claim -- that so much of a named zone's area got worse --
   * and inventing one would put a plausible, citable number in front of a
   * reader with nothing behind it. An empty result leaves the Change view
   * saying the layers have not been generated, which is true.
   */
  async getChangeStats(): Promise<ChangeStatsResponse> {
    return { classes: [], thresholds: {}, rows: [] };
  }

  /**
   * No synthetic test results or sensor cross-check. A p-value invented from
   * synthetic data is the most misleading number this app could produce, and
   * a Sentinel-2 agreement statistic computed against fabricated Landsat
   * values would be a validation of nothing.
   */
  async getTests(): Promise<TestsPayload | null> {
    return null;
  }

  async getValidation(): Promise<ValidationPayload | null> {
    return null;
  }

  async getStats(index: IndexName, year: number): Promise<StatsResponse> {
    this.assertIndex(index);
    this.assertYear(year);
    await this.delay(`stats:${index}:${year}`);
    return { rows: this.rowsFor(index, [year]) };
  }

  async getSeries(index: IndexName): Promise<StatsResponse> {
    this.assertIndex(index);
    await this.delay(`series:${index}`);
    return { rows: this.rowsFor(index, YEARS) };
  }

  async getScenes(year: number): Promise<ScenesResponse> {
    this.assertYear(year);
    await this.delay(`scenes:${year}`);
    return { scenes: scenesFor(year) };
  }

  /** Rows for the available zones only; pending zones are never reported. */
  private rowsFor(index: IndexName, years: number[]): StatRow[] {
    const rows: StatRow[] = [];
    for (const zone of availableZones()) {
      const areaHa = zone.nominalAreaHa ?? 150;
      for (const year of years) {
        rows.push(rowFor(zone, year, index, areaHa));
      }
    }
    return rows;
  }
}
