/**
 * State-layer integration tests: one store feeding every view.
 *
 * The service is stubbed (no network, no DOM) and the GeoJSON fetch is faked,
 * so these tests cover exactly the wiring the UI depends on: a change of index,
 * year, compare mode or selected zone must leave the derived values consistent.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppController } from '../controller';
import { createStore } from '../store';
import {
  chartableRows,
  dataTableRows,
  drawnZoneIds,
  isBusy,
  recoverySeries,
  referenceBand,
  slopeTable,
  trendSeries,
  zoneViews,
} from '../selectors';
import { MockIndexService } from '../../services/MockIndexService';
import type { IndexName, IndexService } from '../../services/IndexService';
import { YEARS } from '../../config/app';
import { ZONES, availableZoneIds } from '../../config/zones';

/** zones.geojson as delivered today: Central Dune only. */
const ZONES_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {
        zone_id: 'central_dune',
        name: 'Central Dune',
        type: 'mined',
        rehab_year: null,
        area_ha: 171.9,
      },
      geometry: { type: 'Polygon', coordinates: [[[39.43, -4.39], [39.44, -4.39], [39.44, -4.4], [39.43, -4.39]]] },
    },
  ],
};

const EMPTY_COLLECTION = { type: 'FeatureCollection', features: [] };

function stubGeoFetch(zones: unknown = ZONES_GEOJSON) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      new Response(JSON.stringify(String(url).includes('zones') ? zones : EMPTY_COLLECTION), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
}

function fastService(): IndexService {
  return new MockIndexService({ latencyScale: 0 });
}

describe('createStore', () => {
  it('notifies subscribers once per actual change', () => {
    const store = createStore({ a: 1, b: 'x' });
    const listener = vi.fn();
    store.subscribe(listener);

    store.setState({ a: 2 });
    store.setState({ a: 2 }); // no change: no notification
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getState()).toEqual({ a: 2, b: 'x' });
  });

  it('watch fires only when the selected slice changes', () => {
    const store = createStore({ a: 1, b: 'x' });
    const seen: number[] = [];
    store.watch((s) => s.a, (value) => seen.push(value));

    store.setState({ b: 'y' });
    store.setState({ a: 5 });
    store.setState({ a: 5 });
    expect(seen).toEqual([5]);
  });

  it('unsubscribes cleanly', () => {
    const store = createStore({ a: 1 });
    const listener = vi.fn();
    const off = store.subscribe(listener);
    off();
    store.setState({ a: 2 });
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('AppController', () => {
  beforeEach(() => {
    stubGeoFetch();
  });

  it('loads meta, zones, statistics and the series on init', async () => {
    const controller = new AppController(fastService());
    await controller.init();

    const state = controller.state;
    expect(state.metaStatus).toBe('ready');
    expect(state.geoStatus).toBe('ready');
    expect(state.statsStatus).toBe('ready');
    expect(state.seriesStatus).toBe('ready');
    expect(state.zoneFeatures.map((z) => z.zoneId)).toEqual(['central_dune']);
    expect(state.statsRows.length).toBeGreaterThan(0);
    // The service reports every zone the registry marks available; the GeoJSON
    // fixture holds only one, so the *chartable* rows are a subset of these.
    expect(state.seriesRows.length).toBe(YEARS.length * availableZoneIds().length);
    expect(chartableRows(state).length).toBe(YEARS.length);
    expect(isBusy(state)).toBe(false);
  });

  it('marks the mock service as sample data', async () => {
    const controller = new AppController(fastService());
    expect(controller.state.isSample).toBe(true);
    expect(controller.state.sourceLabel).toMatch(/sample/i);
  });

  it('shows the raster as unavailable rather than failed when there are no tiles', async () => {
    const controller = new AppController(fastService());
    await controller.init();
    expect(controller.state.tilePrimary.status).toBe('unavailable');
    expect(controller.state.tilePrimary.error).toBeNull();
  });

  it('changing the index reloads stats, series and tiles consistently', async () => {
    const controller = new AppController(fastService());
    await controller.init();

    controller.setIndex('SAVI');
    await vi.waitFor(() => {
      expect(controller.state.seriesStatus).toBe('ready');
      expect(controller.state.statsStatus).toBe('ready');
    });

    expect(controller.state.index).toBe('SAVI');
    expect(controller.state.seriesRows.every((r) => r.index === 'SAVI')).toBe(true);
    expect(controller.state.statsRows.every((r) => r.index === 'SAVI')).toBe(true);
    // Only zones present in zones.geojson are charted.
    expect(trendSeries(controller.state).length).toBe(
      chartableRows(controller.state).length,
    );
  });

  it('changing the year reloads that year only', async () => {
    const controller = new AppController(fastService());
    await controller.init();

    controller.setYear(2015);
    await vi.waitFor(() => expect(controller.state.statsStatus).toBe('ready'));

    expect(controller.state.year).toBe(2015);
    expect(controller.state.statsRows.every((r) => r.year === 2015)).toBe(true);
  });

  it('clamps the year to the analysis period', async () => {
    const controller = new AppController(fastService());
    controller.setYear(1970);
    expect(controller.state.year).toBe(YEARS[0]);
    controller.setYear(2999);
    expect(controller.state.year).toBe(YEARS[YEARS.length - 1]);
  });

  it('stepYear moves one year and stops at the ends', async () => {
    const controller = new AppController(fastService());
    const last = YEARS[YEARS.length - 1];
    expect(controller.state.year).toBe(last);
    controller.stepYear(1);
    expect(controller.state.year).toBe(last);
    controller.stepYear(-1);
    expect(controller.state.year).toBe(last - 1);
  });

  it('compare mode loads the second year and clears it again when switched off', async () => {
    const controller = new AppController(fastService());
    await controller.init();

    controller.setCompare(true);
    controller.setCompareYear(2005);
    await vi.waitFor(() => expect(controller.state.compareStatsStatus).toBe('ready'));
    expect(controller.state.compareStatsRows.every((r) => r.year === 2005)).toBe(true);

    controller.setCompare(false);
    await vi.waitFor(() => expect(controller.state.compareStatsStatus).toBe('idle'));
    expect(controller.state.compareStatsRows).toEqual([]);
    expect(controller.state.tileCompare.status).toBe('idle');
  });

  it('selecting a zone opens the info card and clearing it closes it', async () => {
    const controller = new AppController(fastService());
    await controller.init();

    controller.selectZone('central_dune');
    expect(controller.state.selectedZoneId).toBe('central_dune');
    expect(controller.state.infoCardOpen).toBe(true);

    controller.closeInfoCard();
    expect(controller.state.infoCardOpen).toBe(false);
    expect(controller.state.selectedZoneId).toBe('central_dune');

    controller.selectZone(null);
    expect(controller.state.selectedZoneId).toBeNull();
  });

  it('keeps the raster opacity inside 0-1', () => {
    const controller = new AppController(fastService());
    controller.setRasterOpacity(2);
    expect(controller.state.rasterOpacity).toBe(1);
    controller.setRasterOpacity(-1);
    expect(controller.state.rasterOpacity).toBe(0);
  });

  it('opening the methods drawer loads every year of scenes', async () => {
    const controller = new AppController(fastService());
    await controller.init();

    controller.setMethodsOpen(true);
    await vi.waitFor(() => expect(controller.state.scenesStatus).toBe('ready'));
    expect(Object.keys(controller.state.scenes).length).toBe(YEARS.length);
  });

  it('records an error state when the GeoJSON cannot be loaded', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })));
    const controller = new AppController(fastService());
    await controller.init();
    expect(controller.state.geoStatus).toBe('error');
    expect(controller.state.geoError).toMatch(/404/);
  });

  it('records an error state when the service fails, and recovers on retry', async () => {
    let fail = true;
    const failing: IndexService = {
      isSample: false,
      sourceLabel: 'test',
      getMeta: async () => {
        if (fail) throw new Error('engine down');
        return (await fastService().getMeta()) as never;
      },
      getTiles: async () => null,
      getSurface: async () => null,
      getChangeSurface: async () => null,
      getChangeStats: async () => ({ classes: [], thresholds: {}, rows: [] }),
      getTests: async () => null,
      getValidation: async () => null,
      getStats: async (index: IndexName, year: number) => {
        if (fail) throw new Error('engine down');
        return fastService().getStats(index, year);
      },
      getSeries: async (index: IndexName) => {
        if (fail) throw new Error('engine down');
        return fastService().getSeries(index);
      },
      getScenes: async (year: number) => fastService().getScenes(year),
    };

    const controller = new AppController(failing);
    await controller.init();
    expect(controller.state.statsStatus).toBe('error');
    expect(controller.state.statsError).toBe('engine down');

    fail = false;
    await controller.retryAll();
    expect(controller.state.statsStatus).toBe('ready');
    expect(controller.state.statsError).toBeNull();
  });
});

describe('selectors with the delivered data', () => {
  beforeEach(() => {
    stubGeoFetch();
  });

  it('lists every registry zone, with those absent from the GeoJSON pending', async () => {
    const controller = new AppController(fastService());
    await controller.init();

    const views = zoneViews(controller.state);
    expect(views.length).toBe(ZONES.length);
    expect(views.filter((z) => z.drawn).map((z) => z.id)).toEqual(['central_dune']);
    expect(views.filter((z) => z.pending).length).toBe(ZONES.length - 1);
  });

  it('never charts or tabulates a pending zone', async () => {
    const controller = new AppController(fastService());
    await controller.init();

    const ids = new Set(drawnZoneIds(controller.state));
    expect([...ids]).toEqual(['central_dune']);
    for (const row of chartableRows(controller.state)) expect(ids.has(row.zoneId)).toBe(true);
    for (const point of trendSeries(controller.state)) expect(ids.has(point.zoneId)).toBe(true);
    for (const row of dataTableRows(controller.state)) expect(ids.has(row.zoneId)).toBe(true);
  });

  it('has no reference band or recovery ratio until a reference forest is delivered', async () => {
    const controller = new AppController(fastService());
    await controller.init();
    expect(referenceBand(controller.state)).toEqual([]);
    expect(recoverySeries(controller.state)).toEqual([]);
  });

  it('computes a recovery ratio and a reference band once a forest is delivered', async () => {
    const withForest = {
      type: 'FeatureCollection',
      features: [
        ...ZONES_GEOJSON.features,
        {
          type: 'Feature',
          properties: {
            zone_id: 'gongoni_forest',
            name: 'Gongoni Forest',
            type: 'reference',
            rehab_year: null,
            area_ha: 310.4,
          },
          geometry: ZONES_GEOJSON.features[0].geometry,
        },
      ],
    };
    stubGeoFetch(withForest);

    // The registry flag is what gates drawing, so flip it as a delivery would.
    const forest = ZONES.find((z) => z.id === 'gongoni_forest');
    const previous = forest?.available ?? false;
    if (forest) forest.available = true;

    try {
      const controller = new AppController(fastService());
      await controller.init();

      expect(drawnZoneIds(controller.state).sort()).toEqual(['central_dune', 'gongoni_forest']);
      expect(referenceBand(controller.state).length).toBeGreaterThan(0);

      const ratios = recoverySeries(controller.state);
      expect(ratios.length).toBeGreaterThan(0);
      expect(ratios.every((p) => p.zoneId === 'central_dune')).toBe(true);
      expect(ratios.some((p) => p.ratio !== null && p.ratio > 0)).toBe(true);
    } finally {
      if (forest) forest.available = previous;
    }
  });

  it("reports Sen's slope per mined zone, flagged as using the assumed start year", async () => {
    const controller = new AppController(fastService());
    await controller.init();

    const rows = slopeTable(controller.state);
    expect(rows.map((r) => r.zoneId)).toEqual(['central_dune']);
    expect(rows[0].sinceSource).toBe('assumed');
    expect(rows[0].slope).not.toBeNull();
    expect(rows[0].n).toBeGreaterThan(2);
  });

  it('flags low-quality rows in the data table', async () => {
    const controller = new AppController(fastService());
    await controller.init();

    const rows = dataTableRows(controller.state);
    expect(rows.length).toBe(YEARS.length);
    expect(rows.some((r) => r.lowQuality)).toBe(true);
    for (const row of rows) {
      if (row.validFraction !== null && row.validFraction < 0.7) expect(row.lowQuality).toBe(true);
    }
  });
});
