/**
 * The controller owns the store and is the only place that calls the service.
 *
 * Components dispatch intent (setIndex, setYear, selectZone, ...) and read
 * state; they never fetch. Stale responses are discarded with a per-load token
 * so that a slow Earth Engine reply cannot overwrite a newer selection.
 */

import { THESIS_PERIOD, defaultPeriod } from '../config/app';
import { changeIntervals } from '../services/change';
import { clearChirpsCache, loadChirpsData } from '../services/chirps';
import { loadGeoBundle, zoneInfoFromCollection, type GeoBundle } from '../services/geoData';
import {
  IndexServiceError,
  type ChangeInterval,
  type IndexName,
  type IndexService,
  type StatRow,
} from '../services/IndexService';
import { drawnZoneIds, isLowQuality } from './selectors';
import { createStore, type Store } from './store';
import {
  idleChangeSurface,
  idleSurface,
  idleTile,
  initialAppState,
  type AppState,
  type AppView,
  type BasemapId,
  type MapMode,
  type TabId,
} from './appState';

function messageFor(err: unknown): string {
  if (err instanceof IndexServiceError) return err.message;
  if (err instanceof Error) return err.message;
  return 'Unexpected error';
}

export class AppController {
  readonly store: Store<AppState>;
  private readonly service: IndexService;

  /** GeoJSON bundle, kept outside the store: large and never mutated. */
  private geo: GeoBundle | null = null;
  private readonly geoListeners = new Set<(bundle: GeoBundle) => void>();

  private statsToken = 0;
  private compareStatsToken = 0;
  private seriesToken = 0;
  private chirpsToken = 0;
  private tileToken = 0;
  private compareTileToken = 0;
  private surfaceToken = 0;
  private compareSurfaceToken = 0;
  private changeSurfaceToken = 0;
  private changeStatsToken = 0;
  private testsToken = 0;
  private validationToken = 0;
  /** Set once the user picks an interval, so meta cannot move it under them. */
  private intervalTouched = false;
  /** Set once the user narrows the period, for the same reason. */
  private periodTouched = false;
  /** Set once the user picks a year, so meta cannot move it under them. */
  private yearTouched = false;
  /** Ensure the auto-selected initial good-quality year runs at most once. */
  private defaultYearApplied = false;

  constructor(service: IndexService) {
    this.service = service;
    this.store = createStore<AppState>(
      initialAppState(service.isSample, service.sourceLabel),
    );
  }

  get state(): AppState {
    return this.store.getState();
  }

  private patch(patch: Partial<AppState>): void {
    this.store.setState(patch);
  }

  // ---- bootstrap -------------------------------------------------------

  async init(): Promise<void> {
    await Promise.all([this.loadGeo(), this.loadMeta()]);
    await Promise.all([
      this.loadSeries(),
      this.loadStats(),
      this.loadChirps(),
      this.loadTiles(),
      this.loadSurface(),
      this.loadScenes(this.state.year),
      this.loadChangeStats(),
      this.loadChangeSurface(),
      this.loadTests(),
      this.loadValidation(),
      // No-ops while compare is off, but correct if it starts on.
      this.loadCompareStats(),
      this.loadCompareTiles(),
      this.loadCompareSurface(),
    ]);
  }

  /** The loaded boundary layers, for consumers that draw their own map. */
  get geoBundle(): GeoBundle | null {
    return this.geo;
  }

  onGeo(listener: (bundle: GeoBundle) => void): () => void {
    if (this.geo) listener(this.geo);
    this.geoListeners.add(listener);
    return () => this.geoListeners.delete(listener);
  }

  private async loadGeo(): Promise<void> {
    this.patch({ geoStatus: 'loading', geoError: null });
    try {
      const bundle = await loadGeoBundle();
      this.geo = bundle;
      this.patch({
        zoneFeatures: zoneInfoFromCollection(bundle.zones),
        geoStatus: 'ready',
      });
      for (const listener of this.geoListeners) listener(bundle);
    } catch (err) {
      this.patch({ geoStatus: 'error', geoError: messageFor(err) });
    }
  }

  private async loadMeta(): Promise<void> {
    this.patch({ metaStatus: 'loading', metaError: null });
    try {
      const meta = await this.service.getMeta();
      this.patch({ meta, metaStatus: 'ready' });
      this.adoptMetaYears(meta.years);
      // meta is what says which change layers exist, so the opening interval
      // can only be chosen now. A choice the user has already made stands.
      if (!this.intervalTouched) {
        this.patch({ changeInterval: this.defaultChangeInterval(this.state.index) });
      } else {
        this.reconcileChangeInterval(this.state.index);
      }
      if (meta.change?.classes?.length) {
        this.patch({ changeClasses: meta.change.classes });
      }
    } catch (err) {
      this.patch({ metaStatus: 'error', metaError: messageFor(err) });
    }
  }

  /**
   * meta.years is authoritative: the engine decides which seasons are complete.
   * On first load the selection jumps to the newest year; after the user has
   * chosen one it is only clamped into range.
   */
  private adoptMetaYears(years: number[] | undefined): void {
    if (!years?.length) return;
    const sorted = [...years].sort((a, b) => a - b);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];

    const year = this.yearTouched
      ? Math.min(last, Math.max(first, this.state.year))
      : last;
    const compareYear = Math.min(last, Math.max(first, this.state.compareYear));

    // The period follows the record until the user narrows it: a new season
    // should appear without anyone touching the filter.
    const period: [number, number] = this.periodTouched
      ? [
          Math.min(last, Math.max(first, this.state.period[0])),
          Math.min(last, Math.max(first, this.state.period[1])),
        ]
      : defaultPeriod(sorted);

    this.patch({ years: sorted, year, compareYear, period });
  }

  /**
   * The interval the Change view opens on.
   *
   * Prefers the thesis window, because that is the comparison the written
   * report makes and the one a reader arriving from it will be looking for.
   * Otherwise the most recent pair of epochs. Never an interval whose layer is
   * missing: the selector only offers what the engine actually wrote.
   */
  private defaultChangeInterval(index: IndexName): ChangeInterval | null {
    const available = changeIntervals(this.state.meta?.change, index);
    if (available.length === 0) return null;
    const thesis = available.find(
      (i) => i.from === THESIS_PERIOD[0] && i.to === THESIS_PERIOD[1],
    );
    return thesis ?? available[available.length - 1];
  }

  /**
   * Keep the selected interval valid for the active index.
   *
   * The engine can have written 2013-2026 for NDVI but not yet for LST, so
   * switching the parameter can strand the selection on a layer that does not
   * exist. Returns true when the selection moved.
   */
  private reconcileChangeInterval(index: IndexName): boolean {
    const available = changeIntervals(this.state.meta?.change, index);
    const current = this.state.changeInterval;
    const stillThere =
      current !== null &&
      available.some((i) => i.from === current.from && i.to === current.to);
    if (stillThere) return false;

    // The user's own choice is kept where the new index also has it; where it
    // does not, fall back rather than show an empty map.
    const next = this.defaultChangeInterval(index);
    if (next === null && current === null) return false;
    this.patch({ changeInterval: next });
    return true;
  }

  /**
   * Open on the newest year worth looking at.
   *
   * The latest season can be thin, and landing on a year the UI immediately
   * flags as low quality makes a poor first impression of good data. Only
   * applies once on initial load before the user chooses a year.
   */
  private applyDefaultYear(): void {
    if (this.yearTouched || this.defaultYearApplied) return;
    const state = this.state;
    const ids = new Set(drawnZoneIds(state));
    if (ids.size === 0 || state.seriesRows.length === 0) return;

    this.defaultYearApplied = true;
    const threshold = state.meta?.lowQualityThreshold;

    for (const year of [...state.years].sort((a, b) => b - a)) {
      const rows = state.seriesRows.filter((r) => r.year === year && ids.has(r.zoneId));
      if (rows.length === 0) continue;
      if (rows.some((row) => isLowQuality(row, threshold))) continue;
      if (year !== state.year) {
        this.patch({ year });
        void this.loadStats();
        void this.loadTiles();
        void this.loadSurface();
        void this.loadScenes(year);
      }
      return;
    }
  }

  private yearRange(): [number, number] {
    const years = this.state.years;
    return [years[0], years[years.length - 1]];
  }

  // ---- loads -----------------------------------------------------------

  async loadStats(): Promise<void> {
    const token = ++this.statsToken;
    const { index, year } = this.state;
    this.patch({ statsStatus: 'loading', statsError: null });
    try {
      const { rows } = await this.service.getStats(index, year);
      if (token !== this.statsToken) return;
      this.patch({ statsRows: rows, statsStatus: 'ready' });
    } catch (err) {
      if (token !== this.statsToken) return;
      this.patch({ statsRows: [], statsStatus: 'error', statsError: messageFor(err) });
    }
  }

  async loadCompareStats(): Promise<void> {
    const token = ++this.compareStatsToken;
    const { index, compare, compareYear } = this.state;
    if (!compare) {
      this.patch({ compareStatsRows: [], compareStatsStatus: 'idle' });
      return;
    }
    this.patch({ compareStatsStatus: 'loading' });
    try {
      const { rows } = await this.service.getStats(index, compareYear);
      if (token !== this.compareStatsToken) return;
      this.patch({ compareStatsRows: rows, compareStatsStatus: 'ready' });
    } catch {
      if (token !== this.compareStatsToken) return;
      this.patch({ compareStatsRows: [], compareStatsStatus: 'error' });
    }
  }

  async loadSeries(): Promise<void> {
    const token = ++this.seriesToken;
    const { index } = this.state;
    this.patch({ seriesStatus: 'loading', seriesError: null });
    try {
      const { rows } = await this.service.getSeries(index);
      if (token !== this.seriesToken) return;
      this.patch({ seriesRows: rows, seriesStatus: 'ready' });
      this.applyDefaultYear();
    } catch (err) {
      if (token !== this.seriesToken) return;
      this.patch({ seriesRows: [], seriesStatus: 'error', seriesError: messageFor(err) });
    }
  }

  /** Annual CHIRPS v2.0 rainfall & anomaly series (non-blocking if absent). */
  async loadChirps(): Promise<void> {
    const token = ++this.chirpsToken;
    const file = this.state.meta?.chirps?.file;
    this.patch({ chirpsStatus: 'loading', chirpsError: null });
    try {
      const data = await loadChirpsData(file);
      if (token !== this.chirpsToken) return;
      const baseline: [number, number] =
        Array.isArray(data.baselineYears) && data.baselineYears.length >= 2
          ? [data.baselineYears[0], data.baselineYears[1]]
          : this.state.chirpsBaselineYears;
      this.patch({
        chirpsRows: Array.isArray(data.rows) ? data.rows : [],
        chirpsBaselineYears: baseline,
        chirpsStatus: 'ready',
      });
    } catch (err) {
      if (token !== this.chirpsToken) return;
      this.patch({
        chirpsRows: [],
        chirpsStatus: 'error',
        chirpsError: messageFor(err),
      });
    }
  }

  /**
   * Per-zone change statistics for every interval on disk.
   *
   * Loaded once and kept whole rather than per interval: the file is one small
   * table and the Change table, the net-change chart and the report all read
   * different slices of it.
   */
  async loadChangeStats(): Promise<void> {
    const token = ++this.changeStatsToken;
    this.patch({ changeStatsStatus: 'loading', changeStatsError: null });
    try {
      const { rows, classes } = await this.service.getChangeStats();
      if (token !== this.changeStatsToken) return;
      this.patch({
        changeRows: rows,
        // meta.change is the authority on the classes; this is the fallback for
        // a service that serves the stats file without serving meta.
        changeClasses: this.state.meta?.change?.classes ?? classes,
        changeStatsStatus: 'ready',
      });
    } catch (err) {
      if (token !== this.changeStatsToken) return;
      this.patch({
        changeRows: [],
        changeStatsStatus: 'error',
        changeStatsError: messageFor(err),
      });
    }
  }

  /**
   * The change layer for the active index and interval.
   *
   * "unavailable" rather than an error when there is no layer, for the same
   * reason as the index surface: an incremental run only rebuilds the
   * intervals whose epochs moved, so a gap is expected rather than a fault.
   */
  async loadChangeSurface(): Promise<void> {
    const token = ++this.changeSurfaceToken;
    const { index, changeInterval } = this.state;
    if (!changeInterval) {
      this.patch({ changeSurface: idleChangeSurface });
      return;
    }
    this.patch({ changeSurface: { status: 'loading', surface: null, error: null } });
    try {
      const surface = await this.service.getChangeSurface(
        index,
        changeInterval.from,
        changeInterval.to,
      );
      if (token !== this.changeSurfaceToken) return;
      this.patch({
        changeSurface: surface
          ? { status: 'ready', surface, error: null }
          : { status: 'unavailable', surface: null, error: null },
      });
    } catch (err) {
      if (token !== this.changeSurfaceToken) return;
      this.patch({
        changeSurface: { status: 'error', surface: null, error: messageFor(err) },
      });
    }
  }

  /**
   * The engine's statistical tests and its Sentinel-2 cross-check.
   *
   * Both are optional outputs and both are read only by the report, so a
   * failure here never blocks the dashboard: the status goes to error and the
   * report section says what is missing.
   */
  async loadTests(): Promise<void> {
    const token = ++this.testsToken;
    this.patch({ testsStatus: 'loading' });
    try {
      const tests = await this.service.getTests();
      if (token !== this.testsToken) return;
      this.patch({ tests, testsStatus: 'ready' });
    } catch {
      if (token !== this.testsToken) return;
      this.patch({ tests: null, testsStatus: 'error' });
    }
  }

  async loadValidation(): Promise<void> {
    const token = ++this.validationToken;
    this.patch({ validationStatus: 'loading' });
    try {
      const validation = await this.service.getValidation();
      if (token !== this.validationToken) return;
      this.patch({ validation, validationStatus: 'ready' });
    } catch {
      if (token !== this.validationToken) return;
      this.patch({ validation: null, validationStatus: 'error' });
    }
  }

  /**
   * Fetch any change layer without disturbing the app's own state. The report
   * draws one map per interval, which is not the interval the map is showing.
   */
  async fetchChangeSurface(index: IndexName, from: number, to: number) {
    try {
      return await this.service.getChangeSurface(index, from, to);
    } catch {
      return null;
    }
  }

  async loadTiles(): Promise<void> {
    const token = ++this.tileToken;
    const { index, year } = this.state;
    this.patch({ tilePrimary: { status: 'loading', tile: null, error: null } });
    try {
      const tile = await this.service.getTiles(index, year);
      if (token !== this.tileToken) return;
      this.patch({
        tilePrimary: tile
          ? { status: 'ready', tile, error: null }
          : { status: 'unavailable', tile: null, error: null },
      });
    } catch (err) {
      if (token !== this.tileToken) return;
      this.patch({ tilePrimary: { status: 'error', tile: null, error: messageFor(err) } });
    }
  }

  async loadCompareTiles(): Promise<void> {
    const token = ++this.compareTileToken;
    const { index, compare, compareYear } = this.state;
    if (!compare) {
      this.patch({ tileCompare: idleTile });
      return;
    }
    this.patch({ tileCompare: { status: 'loading', tile: null, error: null } });
    try {
      const tile = await this.service.getTiles(index, compareYear);
      if (token !== this.compareTileToken) return;
      this.patch({
        tileCompare: tile
          ? { status: 'ready', tile, error: null }
          : { status: 'unavailable', tile: null, error: null },
      });
    } catch (err) {
      if (token !== this.compareTileToken) return;
      this.patch({ tileCompare: { status: 'error', tile: null, error: messageFor(err) } });
    }
  }

  /**
   * The classified vector index layer for the selected index-year.
   *
   * A missing layer is "unavailable", not an error: an incremental engine run
   * only writes the latest season, so older years legitimately have none.
   */
  async loadSurface(): Promise<void> {
    const token = ++this.surfaceToken;
    const { index, year } = this.state;
    this.patch({ surfacePrimary: { status: 'loading', surface: null, error: null } });
    try {
      const surface = await this.service.getSurface(index, year);
      if (token !== this.surfaceToken) return;
      this.patch({
        surfacePrimary: surface
          ? { status: 'ready', surface, error: null }
          : { status: 'unavailable', surface: null, error: null },
      });
    } catch (err) {
      if (token !== this.surfaceToken) return;
      this.patch({ surfacePrimary: { status: 'error', surface: null, error: messageFor(err) } });
    }
  }

  async loadCompareSurface(): Promise<void> {
    const token = ++this.compareSurfaceToken;
    const { index, compare, compareYear } = this.state;
    if (!compare) {
      this.patch({ surfaceCompare: idleSurface });
      return;
    }
    this.patch({ surfaceCompare: { status: 'loading', surface: null, error: null } });
    try {
      const surface = await this.service.getSurface(index, compareYear);
      if (token !== this.compareSurfaceToken) return;
      this.patch({
        surfaceCompare: surface
          ? { status: 'ready', surface, error: null }
          : { status: 'unavailable', surface: null, error: null },
      });
    } catch (err) {
      if (token !== this.compareSurfaceToken) return;
      this.patch({ surfaceCompare: { status: 'error', surface: null, error: messageFor(err) } });
    }
  }

  /**
   * Fetch a surface for any index-year without disturbing the app's own state.
   * The report draws years the map is not currently showing.
   */
  async fetchSurface(index: IndexName, year: number) {
    try {
      return await this.service.getSurface(index, year);
    } catch {
      return null;
    }
  }

  /**
   * Fetch the full zonal series for any index without changing the active index.
   * Used by ReportBuilder when generating multi-index reports.
   */
  async fetchSeries(index: IndexName): Promise<StatRow[]> {
    try {
      const { rows } = await this.service.getSeries(index);
      return rows;
    } catch {
      return [];
    }
  }

  setSurfaceVisible(visible: boolean): void {
    this.patch({ surfaceVisible: visible });
  }

  /** Scenes are cached in state per year; the methods drawer lists them. */
  async loadScenes(year: number): Promise<void> {
    if (this.state.scenes[year]) return;
    this.patch({ scenesStatus: 'loading', scenesError: null });
    try {
      const { scenes } = await this.service.getScenes(year);
      this.patch({
        scenes: { ...this.state.scenes, [year]: scenes },
        scenesStatus: 'ready',
      });
    } catch (err) {
      this.patch({ scenesStatus: 'error', scenesError: messageFor(err) });
    }
  }

  /** Load every year's scenes, for the methods drawer's per-year list. */
  async loadAllScenes(): Promise<void> {
    this.patch({ scenesStatus: 'loading', scenesError: null });
    try {
      const entries = await Promise.all(
        this.state.years.filter((year) => !this.state.scenes[year]).map(async (year) => {
          const { scenes } = await this.service.getScenes(year);
          return [year, scenes] as const;
        }),
      );
      this.patch({
        scenes: { ...this.state.scenes, ...Object.fromEntries(entries) },
        scenesStatus: 'ready',
      });
    } catch (err) {
      this.patch({ scenesStatus: 'error', scenesError: messageFor(err) });
    }
  }

  /** Re-run everything after an error banner retry. */
  async retryAll(): Promise<void> {
    if ('clearCache' in this.service && typeof this.service.clearCache === 'function') {
      (this.service as { clearCache: () => void }).clearCache();
    }
    clearChirpsCache();
    if (!this.geo || this.state.geoStatus === 'error') await this.loadGeo();
    if (this.state.metaStatus !== 'ready') await this.loadMeta();
    await Promise.all([
      this.loadSeries(),
      this.loadStats(),
      this.loadChirps(),
      this.loadTiles(),
      this.loadSurface(),
      this.loadScenes(this.state.year),
      this.loadChangeStats(),
      this.loadChangeSurface(),
      this.loadTests(),
      this.loadValidation(),
      this.loadCompareStats(),
      this.loadCompareTiles(),
      this.loadCompareSurface(),
    ]);
  }

  // ---- actions ---------------------------------------------------------

  setActiveView(activeView: AppView): void {
    if (this.state.activeView === activeView) return;
    this.patch({ activeView });
  }

  setIndex(index: IndexName): void {
    if (this.state.index === index) return;
    this.patch({ index });
    void this.loadSeries();
    void this.loadStats();
    if (index === 'CHIRPS' && this.state.chirpsStatus !== 'ready') {
      void this.loadChirps();
    }
    void this.loadTiles();
    void this.loadSurface();
    void this.loadCompareStats();
    void this.loadCompareTiles();
    void this.loadCompareSurface();
    this.reconcileChangeInterval(index);
    void this.loadChangeSurface();
  }

  // ---- change mode -----------------------------------------------------

  setMapMode(mapMode: MapMode): void {
    if (this.state.mapMode === mapMode) return;
    // Pick an interval on the way in rather than on meta load, so the first
    // switch into Change mode always lands on a layer that exists.
    if (mapMode === 'change' && this.state.changeInterval === null) {
      this.patch({ changeInterval: this.defaultChangeInterval(this.state.index) });
    }
    this.patch({ mapMode });
    if (mapMode === 'change') {
      // Compare mode is two YEARS side by side; a change layer is already a
      // comparison, of two epochs. Running both would put one layer next to an
      // empty map and invite the reader to compare the wrong pair.
      this.setCompare(false);
      // The zone change table lives in the Patterns tab, and it is part of
      // what "show me the change" means. Switching the panel on the way in
      // puts it in front of the reader; switching back out leaves whatever
      // tab they then chose alone.
      this.patch({ tab: 'patterns' });
      void this.loadChangeSurface();
    }
  }

  setChangeInterval(interval: ChangeInterval | null): void {
    const current = this.state.changeInterval;
    if (
      current?.from === interval?.from &&
      current?.to === interval?.to
    ) {
      return;
    }
    this.intervalTouched = true;
    this.patch({ changeInterval: interval });
    void this.loadChangeSurface();
  }

  // ---- period filter ---------------------------------------------------

  /**
   * Narrow every chart to a year window. Clamped to the record and ordered, so
   * a dragged slider cannot produce a window with no years in it.
   */
  setPeriod(from: number, to: number): void {
    const years = this.state.years;
    if (years.length === 0) return;
    const first = years[0];
    const last = years[years.length - 1];
    const lo = Math.min(last, Math.max(first, Math.round(Math.min(from, to))));
    const hi = Math.min(last, Math.max(first, Math.round(Math.max(from, to))));
    const [currentLo, currentHi] = this.state.period;
    if (currentLo === lo && currentHi === hi) return;
    this.periodTouched = true;
    this.patch({ period: [lo, hi] });
  }

  resetPeriod(): void {
    this.periodTouched = false;
    this.patch({ period: defaultPeriod(this.state.years) });
  }

  setYear(year: number): void {
    const [first, last] = this.yearRange();
    const clamped = Math.min(last, Math.max(first, Math.round(year)));
    this.yearTouched = true;
    if (this.state.year === clamped) return;
    this.patch({ year: clamped });
    void this.loadStats();
    void this.loadTiles();
    void this.loadSurface();
    void this.loadScenes(clamped);
  }

  stepYear(delta: number): void {
    this.setYear(this.state.year + delta);
  }

  setCompareYear(year: number): void {
    const [first, last] = this.yearRange();
    const clamped = Math.min(last, Math.max(first, Math.round(year)));
    if (this.state.compareYear === clamped) return;
    this.patch({ compareYear: clamped });
    void this.loadCompareStats();
    void this.loadCompareTiles();
    void this.loadCompareSurface();
    void this.loadScenes(clamped);
  }

  setCompare(compare: boolean): void {
    if (this.state.compare === compare) return;
    this.patch({ compare });
    void this.loadCompareStats();
    void this.loadCompareTiles();
    void this.loadCompareSurface();
    if (compare) void this.loadScenes(this.state.compareYear);
  }

  toggleCompare(): void {
    this.setCompare(!this.state.compare);
  }

  selectZone(zoneId: string | null): void {
    this.patch({ selectedZoneId: zoneId, infoCardOpen: zoneId !== null });
  }

  closeInfoCard(): void {
    this.patch({ infoCardOpen: false });
  }

  setBasemap(basemap: BasemapId): void {
    this.patch({ basemap });
  }

  setRasterOpacity(opacity: number): void {
    this.patch({ rasterOpacity: Math.min(1, Math.max(0, opacity)) });
  }

  /**
   * Show or hide a zone in the charts. A new Set each time, because the store
   * compares with Object.is and would not see a mutation.
   */
  toggleZoneHidden(zoneId: string): void {
    const next = new Set(this.state.hiddenZoneIds);
    if (next.has(zoneId)) next.delete(zoneId);
    else next.add(zoneId);
    this.patch({ hiddenZoneIds: next });
  }

  /** Alt-click on a legend item: show this zone alone, or restore all. */
  showOnlyZone(zoneId: string, allZoneIds: string[]): void {
    const others = allZoneIds.filter((id) => id !== zoneId);
    const isolated =
      this.state.hiddenZoneIds.size === others.length &&
      others.every((id) => this.state.hiddenZoneIds.has(id));
    this.patch({ hiddenZoneIds: isolated ? new Set<string>() : new Set(others) });
  }

  showAllZones(): void {
    if (this.state.hiddenZoneIds.size === 0) return;
    this.patch({ hiddenZoneIds: new Set<string>() });
  }

  setHoveredZone(zoneId: string | null): void {
    if (this.state.hoveredZoneId === zoneId) return;
    this.patch({ hoveredZoneId: zoneId });
  }

  setTab(tab: TabId): void {
    this.patch({ tab });
  }

  setMethodsOpen(open: boolean): void {
    this.patch({ methodsOpen: open });
    if (open) void this.loadAllScenes();
  }

  toggleMethods(): void {
    this.setMethodsOpen(!this.state.methodsOpen);
  }
}
