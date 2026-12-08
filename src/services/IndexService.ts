/**
 * Data-access contract between the front end and the backend API that fronts
 * Google Earth Engine. The front end never talks to Earth Engine directly.
 *
 * Shapes here mirror docs/api-contract.md exactly. Both MockIndexService and
 * ApiIndexService implement this interface, selected in src/services/index.ts.
 */

export type IndexName = 'NDVI' | 'SAVI' | 'LST' | 'CHIRPS';

export interface ChirpsMeta {
  collection: string;
  /** CHIRPS version. The series is never mixed across versions. */
  version?: string;
  citation?: string;
  band?: string;
  baselineYears: [number, number] | number[];
  scaleM: number;
  file: string;
  /** Last day the collection covers; a season is only published once it reaches 31 March. */
  latestCoveredDate?: string | null;
  /** Newest published season. Near-real-time, so its value can still be revised. */
  preliminarySeason?: number | null;
  /** Seasons withheld because their 31 March is not yet covered. */
  excludedSeasons?: number[];
  versionNote?: string;
  season?: { startMonth: number; endMonth: number; label: string; note?: string };
}

/** One of the five change classes the engine writes; `c` is the stored integer. */
export interface ChangeClass {
  c: number;
  key: string;
  label: string;
}

/** An epoch pair the engine has differenced, e.g. 2015 -> 2020. */
export interface ChangeInterval {
  from: number;
  to: number;
}

export interface ChangeMeta {
  /** e.g. "data/change_vectors/{index}/{from}_{to}.geojson". */
  urlTemplate: string;
  epochs: number[];
  epochHalfWidth?: number;
  /** The years averaged into each epoch, keyed by epoch year. */
  epochWindows?: Record<string, number[]>;
  intervals: ChangeInterval[];
  extraIntervals?: ChangeInterval[];
  /** "NDVI:2015_2020" entries actually on disk. */
  available: string[];
  thresholds: Partial<Record<IndexName, { moderate: number; strong: number }>>;
  /** True where a rise is degradation, so the sign is flipped before classing (LST). */
  inverted?: Partial<Record<IndexName, boolean>>;
  classes: ChangeClass[];
  /** Diverging ramp per index, ordered by class code. */
  palettes: Partial<Record<IndexName, string[]>>;
  statsFile?: string;
  note?: string;
}

/**
 * One zone's change over one interval: the mean delta and how much of the
 * zone's area fell into each class. Percentages are of valid pixels, not of
 * the zone's full area, so a zone with a coverage gap still sums to 100.
 */
export interface ChangeStatRow {
  zoneId: string;
  zoneType: string | null;
  index: IndexName;
  from: number;
  to: number;
  meanDelta: number | null;
  validPixels: number;
  /** Keyed by ChangeClass.key: strong_loss, loss, stable, gain, strong_gain. */
  classPct: Record<string, number | null>;
}

export interface ChangeStatsResponse {
  classes: ChangeClass[];
  thresholds: Partial<Record<IndexName, { moderate: number; strong: number }>>;
  rows: ChangeStatRow[];
}

/**
 * The classified change surface for one index-interval. Shaped like
 * IndexSurface so the map can paint either through one code path: every
 * feature carries `c`, and `classes` maps `c` to a colour.
 */
export interface ChangeSurface {
  index: IndexName;
  from: number;
  to: number;
  geojson: unknown;
  classes: SurfaceClass[];
  featureCount: number;
  /** The years averaged into each epoch, as the layer recorded them. */
  epochWindows: Record<string, number[]>;
}

export interface MetaResponse {
  years: number[];
  indices?: IndexName[];
  season: { startMonth: number; endMonth: number };
  cloudRule: string;
  /** Free text: the engine reports "median of per-scene indices". */
  composite: string;
  collection: string[];
  palette: string[];
  /** Per-index palettes (e.g., thermal blue-to-red ramp for LST). */
  palettes?: Partial<Record<IndexName, string[]>>;
  domain: {
    NDVI: [number, number];
    SAVI: [number, number];
    LST?: [number, number];
    CHIRPS?: [number, number];
  };

  // ---- fields the Earth Engine engine adds (absent on a bare API) ----
  /** Roy et al. (2016) TM/ETM+ to OLI harmonisation applied? */
  harmonisedToOLI?: boolean;
  /** Inward buffer applied to each zone before reducing, in metres (negative). */
  edgeBufferM?: number;
  /** Valid-pixel fraction below which a zone-year is flagged. */
  lowQualityThreshold?: number;
  /**
   * Rehabilitation year inferred from the imagery, per mined zone.
   * null means no sustained recovery has been detected yet.
   */
  rehabYearInferred?: Record<string, number | null>;
  /** Plain-language statement of the rule that produced those years. */
  rehabRule?: string;
  /** Each mined zone's own pre-mining mean, the baseline-ratio denominator. */
  baseline?: BaselineMeta;
  /** CHIRPS annual rainfall & anomaly metadata. */
  chirps?: ChirpsMeta;
  /** Classified vector index layers, in place of raster tiles. */
  vectors?: VectorLayerMeta;
  /** Epoch-to-epoch change layers, written alongside the index layers. */
  change?: ChangeMeta;
  /** ISO timestamp of the engine run that produced this data. */
  generatedAt?: string;
}

export interface BaselineMeta {
  /** Inclusive [first, last] pre-mining window. */
  years: [number, number] | number[];
  note: string;
  /** zoneId -> index -> mean over good-quality years in the window. */
  means: Record<string, Partial<Record<IndexName, number>>>;
}

/** One palette class of the vector index surface. */
export interface SurfaceClass {
  c: number;
  min: number;
  max: number;
  color: string;
}

export interface VectorLayerMeta {
  /** e.g. "data/index_vectors/{index}/{year}.geojson". */
  urlTemplate: string;
  classes: Partial<Record<IndexName, SurfaceClass[]>>;
  analysisScaleM: number;
  contextScaleM: number;
  /** "NDVI:2024" entries the last run wrote. */
  available: string[];
  note: string;
}

/**
 * The index surface: classified polygons standing in for a raster.
 * Drawn without outlines and non-interactive, so zone clicks still land.
 */
export interface IndexSurface {
  index: IndexName;
  year: number;
  /** GeoJSON FeatureCollection; each feature carries `c` (class) and `r` (scale). */
  geojson: unknown;
  classes: SurfaceClass[];
  featureCount: number;
}

export interface TileResponse {
  /** XYZ template as returned by Earth Engine getMapId, e.g. ".../{z}/{x}/{y}". */
  urlTemplate: string;
  attribution: string;
  /** ISO 8601 timestamp; re-request the tiles once this has passed. */
  expiresAt: string;
}

export interface StatRow {
  zoneId: string;
  year: number;
  index: IndexName;
  /** null when the zone had no valid pixels that year. */
  mean: number | null;
  sd: number | null;
  validPixels: number;
  totalPixels: number;
}

export interface StatsResponse {
  rows: StatRow[];
}

export interface Scene {
  id: string;
  /** ISO date, YYYY-MM-DD. */
  date: string;
  cloudPct: number;
  sensor: string;
}

export interface ScenesResponse {
  scenes: Scene[];
}

export interface ApiErrorBody {
  error: { code: string; message: string };
}

/** Error thrown by every implementation when a request fails. */
export class IndexServiceError extends Error {
  readonly code: string;
  readonly status: number | null;

  constructor(code: string, message: string, status: number | null = null) {
    super(message);
    this.name = 'IndexServiceError';
    this.code = code;
    this.status = status;
  }
}

export interface IndexService {
  /** True while synthetic sample data is being served; drives the SAMPLE DATA badge. */
  readonly isSample: boolean;
  /** Short label for the header data-source tag. */
  readonly sourceLabel: string;

  getMeta(): Promise<MetaResponse>;
  /** Resolves to null when no raster is available (the mock has no tiles). */
  getTiles(index: IndexName, year: number): Promise<TileResponse | null>;
  /**
   * The classified vector index surface for one index-year, or null when this
   * implementation has none, in which case the map shows a notice.
   */
  getSurface(index: IndexName, year: number): Promise<IndexSurface | null>;
  getStats(index: IndexName, year: number): Promise<StatsResponse>;
  /**
   * The classified change surface for one index-interval, or null when the
   * engine has not written that layer. A missing layer is normal: an
   * incremental run only rebuilds the intervals whose epochs moved.
   */
  getChangeSurface(
    index: IndexName,
    from: number,
    to: number,
  ): Promise<ChangeSurface | null>;
  /** Per-zone change statistics for every interval the engine has written. */
  getChangeStats(): Promise<ChangeStatsResponse>;
  getSeries(index: IndexName): Promise<StatsResponse>;
  getScenes(year: number): Promise<ScenesResponse>;
}
