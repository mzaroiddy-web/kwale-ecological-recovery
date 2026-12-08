/**
 * Shape of the application state, and its initial value.
 */

import { DEFAULT_YEAR, YEAR_START, YEARS, defaultPeriod } from '../config/app';
import type { ZoneType } from '../config/zones';
import type { ChirpsRow } from '../services/chirps';
import type {
  ChangeClass,
  ChangeInterval,
  ChangeStatRow,
  ChangeSurface,
  IndexName,
  IndexSurface,
  MetaResponse,
  Scene,
  StatRow,
  TestsPayload,
  TileResponse,
  ValidationPayload,
} from '../services/IndexService';

export type AsyncStatus = 'idle' | 'loading' | 'ready' | 'error';
export type TileStatus = AsyncStatus | 'unavailable';
export type BasemapId = 'light' | 'imagery';
export type TabId = 'trends' | 'patterns' | 'recovery' | 'data';

/**
 * What the map is showing: a single year's index, or the difference between
 * two epochs. These are different questions ("how green is it now?" against
 * "what changed?") and they need different legends, so they are a mode rather
 * than another entry in the parameter list.
 */
export type MapMode = 'index' | 'change';
export type AppView = 'hub' | 'dashboard';

export interface TileState {
  status: TileStatus;
  tile: TileResponse | null;
  error: string | null;
}

/** The classified vector index layer standing in for a raster. */
export interface SurfaceState {
  status: TileStatus;
  surface: IndexSurface | null;
  error: string | null;
}

/** The classified change layer for the selected index and interval. */
export interface ChangeSurfaceState {
  status: TileStatus;
  surface: ChangeSurface | null;
  error: string | null;
}

/** Zone attributes as delivered in zones.geojson. */
export interface ZoneFeatureInfo {
  zoneId: string;
  name: string;
  type: ZoneType;
  rehabYear: number | null;
  areaHa: number | null;
}

export interface AppState {
  // ---- user selections -------------------------------------------------
  activeView: AppView;
  /**
   * Analysis years. Seeded from src/config/app.ts and replaced by meta.years as
   * soon as the engine's meta.json loads, so a newly processed season appears
   * without a code change.
   */
  years: number[];
  index: IndexName;
  year: number;
  /** Index for one year, or change between two epochs. */
  mapMode: MapMode;
  /** The epoch pair shown in change mode; null until meta names one. */
  changeInterval: ChangeInterval | null;
  /**
   * Year window applied to every chart, inclusive. The enlarged chart view's
   * zoom brush narrows this further without changing it.
   */
  period: [number, number];
  compare: boolean;
  compareYear: number;
  selectedZoneId: string | null;
  basemap: BasemapId;
  /** Index raster opacity, 0-1. */
  rasterOpacity: number;
  tab: TabId;
  /** Zones hidden from the charts; shared by the panel and the enlarged view. */
  hiddenZoneIds: Set<string>;
  /** Zone the pointer is over, or the selected zone: dims the others. */
  hoveredZoneId: string | null;
  methodsOpen: boolean;
  infoCardOpen: boolean;

  // ---- study design ----------------------------------------------------
  meta: MetaResponse | null;
  metaStatus: AsyncStatus;
  metaError: string | null;

  // ---- zone boundaries -------------------------------------------------
  zoneFeatures: ZoneFeatureInfo[];
  geoStatus: AsyncStatus;
  geoError: string | null;

  // ---- statistics ------------------------------------------------------
  /** Rows for the selected year. */
  statsRows: StatRow[];
  statsStatus: AsyncStatus;
  statsError: string | null;
  /** Rows for the compare year (compare mode only). */
  compareStatsRows: StatRow[];
  compareStatsStatus: AsyncStatus;

  /** Rows for every year of the selected index. */
  seriesRows: StatRow[];
  seriesStatus: AsyncStatus;
  seriesError: string | null;

  // ---- CHIRPS rainfall anomalies ---------------------------------------
  chirpsRows: ChirpsRow[];
  chirpsBaselineYears: [number, number];
  chirpsStatus: AsyncStatus;
  chirpsError: string | null;

  // ---- raster tiles (API contract) -------------------------------------
  tilePrimary: TileState;
  tileCompare: TileState;

  // ---- epoch-to-epoch change -------------------------------------------
  changeSurface: ChangeSurfaceState;
  /** Per-zone change rows for every interval the engine has written. */
  changeRows: ChangeStatRow[];
  /** Class codes, keys and labels, as the engine defined them. */
  changeClasses: ChangeClass[];
  changeStatsStatus: AsyncStatus;
  changeStatsError: string | null;

  // ---- statistical tests and the Sentinel-2 cross-check -----------------
  /** null means the engine has not computed them, which is not an error. */
  tests: TestsPayload | null;
  testsStatus: AsyncStatus;
  validation: ValidationPayload | null;
  validationStatus: AsyncStatus;

  // ---- vector index surface (Earth Engine static output) ---------------
  surfacePrimary: SurfaceState;
  surfaceCompare: SurfaceState;
  /** Draw the index surface at all? Users may want the basemap bare. */
  surfaceVisible: boolean;

  // ---- scenes ----------------------------------------------------------
  scenes: Record<number, Scene[]>;
  scenesStatus: AsyncStatus;
  scenesError: string | null;

  // ---- provenance ------------------------------------------------------
  isSample: boolean;
  sourceLabel: string;
}

export const idleTile: TileState = { status: 'idle', tile: null, error: null };
export const idleSurface: SurfaceState = { status: 'idle', surface: null, error: null };
export const idleChangeSurface: ChangeSurfaceState = {
  status: 'idle',
  surface: null,
  error: null,
};

export function initialAppState(isSample: boolean, sourceLabel: string): AppState {
  return {
    activeView: 'hub',
    years: [...YEARS],
    index: 'NDVI',
    year: DEFAULT_YEAR,
    mapMode: 'index',
    changeInterval: null,
    period: defaultPeriod(YEARS),
    compare: false,
    compareYear: YEARS.includes(YEAR_START) ? YEAR_START : YEARS[0],
    selectedZoneId: null,
    basemap: 'light',
    rasterOpacity: 0.85,
    tab: 'trends',
    hiddenZoneIds: new Set<string>(),
    hoveredZoneId: null,
    methodsOpen: false,
    infoCardOpen: false,

    meta: null,
    metaStatus: 'idle',
    metaError: null,

    zoneFeatures: [],
    geoStatus: 'idle',
    geoError: null,

    statsRows: [],
    statsStatus: 'idle',
    statsError: null,
    compareStatsRows: [],
    compareStatsStatus: 'idle',

    seriesRows: [],
    seriesStatus: 'idle',
    seriesError: null,

    chirpsRows: [],
    chirpsBaselineYears: [1991, 2020],
    chirpsStatus: 'idle',
    chirpsError: null,

    changeSurface: idleChangeSurface,
    changeRows: [],
    changeClasses: [],
    changeStatsStatus: 'idle',
    changeStatsError: null,

    tests: null,
    testsStatus: 'idle',
    validation: null,
    validationStatus: 'idle',

    tilePrimary: idleTile,
    tileCompare: idleTile,

    surfacePrimary: idleSurface,
    surfaceCompare: idleSurface,
    surfaceVisible: true,

    scenes: {},
    scenesStatus: 'idle',
    scenesError: null,

    isSample,
    sourceLabel,
  };
}
