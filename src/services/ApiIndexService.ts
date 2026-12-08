/**
 * Real fetch client for the backend API described in docs/api-contract.md.
 *
 * Behaviour:
 *  - per-request timeout (API_TIMEOUT_MS) via AbortController;
 *  - one retry on network error, timeout or 5xx; no retry on 4xx;
 *  - in-memory cache keyed by endpoint + parameters;
 *  - tile responses are cached only until expiresAt, then re-requested.
 *
 * It cannot be exercised end to end until the backend exists, so it is covered
 * by unit tests with a mocked fetch.
 */

import { API_BASE_URL, API_TIMEOUT_MS } from '../config/app';
import {
  IndexServiceError,
  type ApiErrorBody,
  type ChangeStatsResponse,
  type ChangeSurface,
  type TestsPayload,
  type ValidationPayload,
  type IndexName,
  type IndexService,
  type IndexSurface,
  type MetaResponse,
  type ScenesResponse,
  type StatsResponse,
  type TileResponse,
} from './IndexService';

export interface ApiOptions {
  baseUrl?: string;
  timeoutMs?: number;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
  /** Injectable for tests. */
  now?: () => number;
  /** Retries after the first attempt. Default 1. */
  retries?: number;
}

interface CachedTile {
  value: TileResponse | null;
  /** Epoch ms at which the cached template stops being usable. */
  expiresAtMs: number;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
}

export class ApiIndexService implements IndexService {
  readonly isSample = false;
  readonly sourceLabel = 'Landsat via Earth Engine API';

  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly retries: number;

  private metaCache: Promise<MetaResponse> | null = null;
  private readonly statsCache = new Map<string, Promise<StatsResponse>>();
  private readonly seriesCache = new Map<string, Promise<StatsResponse>>();
  private readonly scenesCache = new Map<number, Promise<ScenesResponse>>();
  private readonly tileCache = new Map<string, CachedTile>();

  constructor(options: ApiOptions = {}) {
    this.baseUrl = (options.baseUrl ?? API_BASE_URL).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? API_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.now = options.now ?? (() => Date.now());
    this.retries = options.retries ?? 1;
  }

  /** Drop every cached response. Useful after an error banner retry. */
  clearCache(): void {
    this.metaCache = null;
    this.statsCache.clear();
    this.seriesCache.clear();
    this.scenesCache.clear();
    this.tileCache.clear();
  }

  private async request<T>(path: string): Promise<T> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });

        if (response.status === 204) {
          return null as T;
        }

        if (!response.ok) {
          const body = await this.readErrorBody(response);
          const error = new IndexServiceError(
            body.code,
            body.message,
            response.status,
          );
          // 4xx is the caller's fault: do not retry.
          if (response.status < 500) throw error;
          lastError = error;
          continue;
        }

        return (await response.json()) as T;
      } catch (err) {
        if (err instanceof IndexServiceError && (err.status ?? 500) < 500) throw err;
        lastError = isAbortError(err)
          ? new IndexServiceError('TIMEOUT', `Request timed out after ${this.timeoutMs} ms`, null)
          : err;
      } finally {
        clearTimeout(timer);
      }
    }

    if (lastError instanceof IndexServiceError) throw lastError;
    throw new IndexServiceError(
      'NETWORK_ERROR',
      lastError instanceof Error ? lastError.message : 'Request failed',
      null,
    );
  }

  private async readErrorBody(response: Response): Promise<{ code: string; message: string }> {
    try {
      const body = (await response.json()) as ApiErrorBody;
      if (body?.error?.code) return body.error;
    } catch {
      // fall through to a generic message
    }
    return {
      code: `HTTP_${response.status}`,
      message: `${response.status} ${response.statusText || 'Request failed'}`.trim(),
    };
  }

  getMeta(): Promise<MetaResponse> {
    if (!this.metaCache) {
      this.metaCache = this.request<MetaResponse>('/api/meta').catch((err) => {
        this.metaCache = null;
        throw err;
      });
    }
    return this.metaCache;
  }

  async getTiles(index: IndexName, year: number): Promise<TileResponse | null> {
    const key = `${index}:${year}`;
    const cached = this.tileCache.get(key);
    if (cached && cached.expiresAtMs > this.now()) {
      return cached.value;
    }

    const value = await this.request<TileResponse | null>(
      `/api/tiles?index=${encodeURIComponent(index)}&year=${year}`,
    );

    if (!value || !value.urlTemplate) {
      // No raster for this index/year. Remember briefly to avoid request storms.
      this.tileCache.set(key, { value: null, expiresAtMs: this.now() + 60_000 });
      return null;
    }

    const parsed = Date.parse(value.expiresAt);
    this.tileCache.set(key, {
      value,
      expiresAtMs: Number.isNaN(parsed) ? this.now() + 60_000 : parsed,
    });
    return value;
  }

  /**
   * The API contract serves raster tiles, not vector surfaces, so there is
   * nothing to return here; the map falls back to the tile layer.
   */
  async getSurface(): Promise<IndexSurface | null> {
    return null;
  }

  /**
   * The API contract (docs/api-contract.md) has no change endpoint: the change
   * layers are an Earth Engine output committed as static files. A backend
   * would have to serve them before this could return anything.
   */
  async getChangeSurface(): Promise<ChangeSurface | null> {
    return null;
  }

  async getChangeStats(): Promise<ChangeStatsResponse> {
    return { classes: [], thresholds: {}, rows: [] };
  }

  /** Not in the API contract either: both are static engine outputs. */
  async getTests(): Promise<TestsPayload | null> {
    return null;
  }

  async getValidation(): Promise<ValidationPayload | null> {
    return null;
  }

  getStats(index: IndexName, year: number): Promise<StatsResponse> {
    const key = `${index}:${year}`;
    const hit = this.statsCache.get(key);
    if (hit) return hit;

    const promise = this.request<StatsResponse>(
      `/api/stats?index=${encodeURIComponent(index)}&year=${year}`,
    ).catch((err) => {
      this.statsCache.delete(key);
      throw err;
    });
    this.statsCache.set(key, promise);
    return promise;
  }

  getSeries(index: IndexName): Promise<StatsResponse> {
    const hit = this.seriesCache.get(index);
    if (hit) return hit;

    const promise = this.request<StatsResponse>(
      `/api/stats/series?index=${encodeURIComponent(index)}`,
    ).catch((err) => {
      this.seriesCache.delete(index);
      throw err;
    });
    this.seriesCache.set(index, promise);
    return promise;
  }

  getScenes(year: number): Promise<ScenesResponse> {
    const hit = this.scenesCache.get(year);
    if (hit) return hit;

    const promise = this.request<ScenesResponse>(`/api/scenes?year=${year}`).catch((err) => {
      this.scenesCache.delete(year);
      throw err;
    });
    this.scenesCache.set(year, promise);
    return promise;
  }
}
