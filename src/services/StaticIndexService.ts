/**
 * Reads the JSON the Earth Engine workflow commits into public/data.
 *
 * This is what the deployed site uses. There is no server: engine/update_indices.py
 * runs monthly in GitHub Actions, writes meta.json, stats.json, scenes.json,
 * chirps.json and the classified vector index layers, and commits them. The front
 * end just fetches files, so the site stays static and free to host.
 */

import { STATIC_FILES } from '../config/app';
import { changeLayerAvailable, changeSurfaceClasses } from './change';
import {
  IndexServiceError,
  type ChangeStatsResponse,
  type ChangeSurface,
  type IndexName,
  type TestsPayload,
  type ValidationPayload,
  type IndexService,
  type IndexSurface,
  type MetaResponse,
  type Scene,
  type ScenesResponse,
  type StatRow,
  type StatsResponse,
  type TileResponse,
} from './IndexService';

/** stats.json row shape, as the engine writes it. */
interface EngineStatRow {
  zoneId: string;
  zoneType: string | null;
  year: number;
  index: string;
  mean: number | null;
  sd: number | null;
  validPixels: number;
  totalPixels: number;
  nScenes: number;
}

type ScenesFile = Record<string, Scene[]>;

function assetUrl(path: string): string {
  const base = (import.meta.env?.BASE_URL ?? '/').replace(/\/+$/, '');
  const clean = path.replace(/^\/+/, '');
  return `${base}/${clean}`;
}

async function fetchJson<T>(path: string, what: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(assetUrl(path));
  } catch (err) {
    throw new IndexServiceError(
      'STATIC_FETCH_FAILED',
      `Could not load ${what} (${path}): ${err instanceof Error ? err.message : 'network error'}`,
    );
  }
  if (!response.ok) {
    throw new IndexServiceError(
      response.status === 404 ? 'STATIC_NOT_FOUND' : 'STATIC_HTTP_ERROR',
      response.status === 404
        ? `${what} has not been generated yet (${path} returned 404). Run the "Update indices" workflow, or set VITE_DATA_SOURCE=mock to work offline.`
        : `Could not load ${what} (${path}): HTTP ${response.status}`,
      response.status,
    );
  }
  try {
    return (await response.json()) as T;
  } catch {
    throw new IndexServiceError('STATIC_PARSE_ERROR', `${what} (${path}) is not valid JSON`);
  }
}

export class StaticIndexService implements IndexService {
  readonly isSample = false;
  readonly sourceLabel = 'Landsat C2 L2 & CHIRPS via Earth Engine';

  private metaCache: Promise<MetaResponse> | null = null;
  private statsCache: Promise<StatRow[]> | null = null;
  private scenesCache: Promise<ScenesFile> | null = null;
  private readonly surfaceCache = new Map<string, Promise<IndexSurface | null>>();
  private changeStatsCache: Promise<ChangeStatsResponse> | null = null;
  private testsCache: Promise<TestsPayload | null> | null = null;
  private validationCache: Promise<ValidationPayload | null> | null = null;
  private readonly changeSurfaceCache = new Map<string, Promise<ChangeSurface | null>>();

  clearCache(): void {
    this.metaCache = null;
    this.statsCache = null;
    this.scenesCache = null;
    this.surfaceCache.clear();
    this.changeStatsCache = null;
    this.changeSurfaceCache.clear();
    this.testsCache = null;
    this.validationCache = null;
  }

  getMeta(): Promise<MetaResponse> {
    this.metaCache ??= fetchJson<MetaResponse>(STATIC_FILES.meta, 'meta.json').catch((err) => {
      this.metaCache = null;
      throw err;
    });
    return this.metaCache;
  }

  private allRows(): Promise<StatRow[]> {
    this.statsCache ??= fetchJson<{ rows: EngineStatRow[] }>(STATIC_FILES.stats, 'stats.json')
      .then((file) =>
        (file.rows ?? []).map((row) => ({
          zoneId: row.zoneId,
          year: row.year,
          index: row.index as IndexName,
          mean: row.mean,
          sd: row.sd,
          validPixels: row.validPixels,
          totalPixels: row.totalPixels,
        })),
      )
      .catch((err) => {
        this.statsCache = null;
        throw err;
      });
    return this.statsCache;
  }

  private allScenes(): Promise<ScenesFile> {
    this.scenesCache ??= fetchJson<ScenesFile>(STATIC_FILES.scenes, 'scenes.json').catch((err) => {
      this.scenesCache = null;
      throw err;
    });
    return this.scenesCache;
  }

  async getStats(index: IndexName, year: number): Promise<StatsResponse> {
    const rows = await this.allRows();
    return { rows: rows.filter((row) => row.index === index && row.year === year) };
  }

  async getSeries(index: IndexName): Promise<StatsResponse> {
    const rows = await this.allRows();
    return { rows: rows.filter((row) => row.index === index) };
  }

  async getScenes(year: number): Promise<ScenesResponse> {
    const scenes = await this.allScenes();
    return { scenes: scenes[String(year)] ?? [] };
  }

  /**
   * Per-zone change statistics for every interval on disk.
   *
   * A missing file is an empty result, not an error: change_stats.json only
   * appears once the engine has run in a mode that builds change layers, and
   * the rest of the app must keep working until then.
   */
  getChangeStats(): Promise<ChangeStatsResponse> {
    this.changeStatsCache ??= fetchJson<ChangeStatsResponse>(
      STATIC_FILES.changeStats,
      'change_stats.json',
    )
      .then((file) => ({
        classes: file.classes ?? [],
        thresholds: file.thresholds ?? {},
        rows: (file.rows ?? []).map((row) => ({
          ...row,
          index: row.index as IndexName,
          classPct: row.classPct ?? {},
        })),
      }))
      .catch((err) => {
        this.changeStatsCache = null;
        if (err instanceof IndexServiceError && err.code === 'STATIC_NOT_FOUND') {
          return { classes: [], thresholds: {}, rows: [] };
        }
        throw err;
      });
    return this.changeStatsCache;
  }

  getChangeSurface(
    index: IndexName,
    from: number,
    to: number,
  ): Promise<ChangeSurface | null> {
    const key = `${index}:${from}_${to}`;
    const hit = this.changeSurfaceCache.get(key);
    if (hit) return hit;

    const promise = this.loadChangeSurface(index, from, to).catch((err) => {
      this.changeSurfaceCache.delete(key);
      throw err;
    });
    this.changeSurfaceCache.set(key, promise);
    return promise;
  }

  private async loadChangeSurface(
    index: IndexName,
    from: number,
    to: number,
  ): Promise<ChangeSurface | null> {
    const meta = await this.getMeta();
    const change = meta.change;
    if (!change?.urlTemplate) return null;
    if (!changeLayerAvailable(change, index, from, to)) return null;

    const path = change.urlTemplate
      .replace('{index}', index)
      .replace('{from}', String(from))
      .replace('{to}', String(to));

    let response: Response;
    try {
      response = await fetch(assetUrl(path));
    } catch {
      return null; // offline or blocked: the map shows its notice, not an error
    }
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new IndexServiceError(
        'CHANGE_HTTP_ERROR',
        `Change layer ${index} ${from}–${to} failed to load: HTTP ${response.status}`,
        response.status,
      );
    }

    const payload = (await response.json()) as {
      features?: unknown[];
      epochWindows?: Record<string, number[]>;
    };
    const features = Array.isArray(payload.features) ? payload.features : [];
    if (features.length === 0) return null;

    return {
      index,
      from,
      to,
      geojson: payload,
      classes: changeSurfaceClasses(change, index),
      featureCount: features.length,
      epochWindows: payload.epochWindows ?? {},
    };
  }

  /**
   * An absent file is null, not an error. Both of these appear only once the
   * engine has run a mode that computes them, and the report says so in the
   * section rather than refusing to render.
   */
  getTests(): Promise<TestsPayload | null> {
    this.testsCache ??= this.optional<TestsPayload>(STATIC_FILES.tests, 'tests.json', () => {
      this.testsCache = null;
    });
    return this.testsCache;
  }

  getValidation(): Promise<ValidationPayload | null> {
    this.validationCache ??= this.optional<ValidationPayload>(
      STATIC_FILES.validation,
      'validation.json',
      () => {
        this.validationCache = null;
      },
    );
    return this.validationCache;
  }

  private optional<T>(
    path: string,
    what: string,
    invalidate: () => void,
  ): Promise<T | null> {
    return fetchJson<T>(path, what).catch((err) => {
      invalidate();
      if (err instanceof IndexServiceError && err.code === 'STATIC_NOT_FOUND') return null;
      throw err;
    });
  }

  /** There is no tile server; the index is served as vector polygons instead. */
  async getTiles(): Promise<TileResponse | null> {
    return null;
  }

  /**
   * One classified vector layer per index-year. A missing file is not an error:
   * CHIRPS is a study-area rainfall series (no polygon layer), and older years
   * may not yet have vector layers on disk.
   */
  getSurface(index: IndexName, year: number): Promise<IndexSurface | null> {
    if (index === 'CHIRPS') return Promise.resolve(null);

    const key = `${index}:${year}`;
    const hit = this.surfaceCache.get(key);
    if (hit) return hit;

    const promise = this.loadSurface(index, year).catch((err) => {
      this.surfaceCache.delete(key);
      throw err;
    });
    this.surfaceCache.set(key, promise);
    return promise;
  }

  private async loadSurface(index: IndexName, year: number): Promise<IndexSurface | null> {
    const meta = await this.getMeta();
    const vectors = meta.vectors;
    if (!vectors?.urlTemplate) return null;

    // The last run records what it wrote; skip the request when the year is absent.
    if (vectors.available?.length && !vectors.available.includes(`${index}:${year}`)) {
      return null;
    }

    const path = vectors.urlTemplate
      .replace('{index}', index)
      .replace('{year}', String(year));

    let response: Response;
    try {
      response = await fetch(assetUrl(path));
    } catch {
      return null; // offline or blocked: fall back to the notice, not an error banner
    }
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new IndexServiceError(
        'SURFACE_HTTP_ERROR',
        `Index layer ${index} ${year} failed to load: HTTP ${response.status}`,
        response.status,
      );
    }

    const geojson = (await response.json()) as { features?: unknown[] };
    const features = Array.isArray(geojson.features) ? geojson.features : [];
    if (features.length === 0) return null;

    return {
      index,
      year,
      geojson,
      classes: vectors.classes?.[index] ?? [],
      featureCount: features.length,
    };
  }
}
