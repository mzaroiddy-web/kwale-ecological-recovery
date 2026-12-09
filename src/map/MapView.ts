import {
  AttributionControl,
  LngLatBounds,
  Map as MaplibreMap,
  NavigationControl,
  Popup,
  ScaleControl,
  type GeoJSONSource,
  type LayerSpecification,
  type StyleSpecification,
} from 'maplibre-gl';
import { MAP_DEFAULT_CENTER, MAP_DEFAULT_ZOOM } from '../config/app';
import type { GeoBundle } from '../services/geoData';
import type { IndexName, SurfaceClass } from '../services/IndexService';
import type {
  BasemapId,
  ChangeSurfaceState,
  MapMode,
  SurfaceState,
  TileState,
} from '../state/appState';
import type { ZoneView } from '../state/selectors';
import {
  BASEMAPS,
  basemapCustomAttribution,
  rasterBasemaps,
  vectorBasemaps,
  type VectorBasemap,
} from './basemaps';
import {
  buildSurfaceColorExpression,
  buildZoneFeatureCollection,
  LAYER_COLORS,
} from './layers';

export interface MapViewOptions {
  container: HTMLElement;
  onZoneClick?: (zoneId: string) => void;
  cornerLabel?: string;
  /** Fit the study area automatically when GeoJSON loads. Default true; false for synced compare maps. */
  autoFit?: boolean;
}

type GeoData = Parameters<GeoJSONSource['setData']>[0];
const EMPTY_FC: GeoData = { type: 'FeatureCollection', features: [] };

function toLngLat(center: readonly [number, number]): [number, number] {
  const [c0, c1] = center;
  return Math.abs(c0) < 20 && Math.abs(c1) > 20 ? [c1, c0] : [c0, c1];
}

function computeBounds(geojson: unknown): LngLatBounds | null {
  const bounds = new LngLatBounds();
  let hasCoords = false;
  const extend = (coords: unknown): void => {
    if (!Array.isArray(coords)) return;
    if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
      bounds.extend([coords[0], coords[1]]);
      hasCoords = true;
    } else {
      for (const item of coords) extend(item);
    }
  };
  const fc = geojson as {
    features?: Array<{ geometry?: { coordinates?: unknown } }>;
    geometry?: { coordinates?: unknown };
  };
  if (Array.isArray(fc?.features)) {
    for (const f of fc.features) extend(f.geometry?.coordinates);
  } else if (fc?.geometry) {
    extend(fc.geometry.coordinates);
  }
  return hasCoords ? bounds : null;
}

function createWaterHatchImage(): { width: number; height: number; data: Uint8Array } | null {
  const size = 12;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = 'rgba(122, 155, 181, 0.22)';
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = '#7A9BB5';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-2, size + 2);
  ctx.lineTo(size + 2, -2);
  ctx.moveTo(-2, 2);
  ctx.lineTo(2, -2);
  ctx.moveTo(size - 2, size + 2);
  ctx.lineTo(size + 2, size - 2);
  ctx.stroke();
  return {
    width: size,
    height: size,
    data: new Uint8Array(ctx.getImageData(0, 0, size, size).data.buffer),
  };
}

export class MapView {
  readonly map: MaplibreMap;
  private styleReady = false;
  private destroyed = false;
  private readonly autoFit: boolean;

  private basemapId: BasemapId = 'light';
  /** Layer ids merged in from each vector basemap's style, in draw order. */
  private readonly vectorLayerIds = new Map<BasemapId, string[]>();
  private attributionControl: AttributionControl | null = null;
  private rasterUrl: string | null = null;
  /** What is painted into src-surface right now; null when nothing is. */
  private surfaceKey: string | null = null;
  private mapMode: MapMode = 'index';
  private surfaceVisible = true;
  private opacity = 0.85;
  private zoneBounds = new Map<string, LngLatBounds>();
  private studyBounds: LngLatBounds | null = null;
  private selectedZoneId: string | null = null;

  private latestGeo: { bundle: GeoBundle; zoneViews: ZoneView[] } | null = null;
  private latestSurface: SurfaceState | null = null;
  private latestChangeSurface: ChangeSurfaceState | null = null;
  private latestTile: TileState | null = null;

  private readonly onZoneClick?: (zoneId: string) => void;
  private readonly labelEl: HTMLElement | null = null;
  private readonly hoverPopup: Popup;
  private pendingFit: { kind: 'study' } | { kind: 'zone'; zoneId: string } | null = null;

  constructor(options: MapViewOptions) {
    this.onZoneClick = options.onZoneClick;
    this.autoFit = options.autoFit ?? true;

    const canvas = document.createElement('div');
    canvas.className = 'map-canvas';
    options.container.appendChild(canvas);

    const sources: StyleSpecification['sources'] = {
      'src-surface': { type: 'geojson', data: EMPTY_FC },
      'src-water': { type: 'geojson', data: EMPTY_FC },
      'src-study-area': { type: 'geojson', data: EMPTY_FC },
      'src-lease': { type: 'geojson', data: EMPTY_FC },
      'src-tsf': { type: 'geojson', data: EMPTY_FC },
      'src-zones': { type: 'geojson', data: EMPTY_FC },
    };

    const layers: LayerSpecification[] = [
      { id: 'background', type: 'background', paint: { 'background-color': '#f4f4f0' } },
    ];

    // Raster basemaps are part of the initial style. Vector ones are whole
    // style documents and are fetched and merged in once the map has loaded.
    for (const def of rasterBasemaps()) {
      sources[`basemap-${def.id}`] = {
        type: 'raster',
        tiles: [def.url],
        tileSize: 256,
        maxzoom: def.maxZoom,
      };
      layers.push({
        id: `basemap-${def.id}`,
        type: 'raster',
        source: `basemap-${def.id}`,
        layout: { visibility: def.id === this.basemapId ? 'visible' : 'none' },
      });
    }

    layers.push(
      {
        id: 'index-surface',
        type: 'fill',
        source: 'src-surface',
        paint: { 'fill-color': '#F6E8C3', 'fill-opacity': this.opacity, 'fill-antialias': false },
      },
      {
        id: 'water-fill',
        type: 'fill',
        source: 'src-water',
        paint: { 'fill-color': LAYER_COLORS.water, 'fill-opacity': 0.35 },
      },
      {
        id: 'water-outline',
        type: 'line',
        source: 'src-water',
        paint: { 'line-color': LAYER_COLORS.water, 'line-width': 0.8 },
      },
      {
        id: 'study-area-outline',
        type: 'line',
        source: 'src-study-area',
        paint: { 'line-color': LAYER_COLORS.studyArea, 'line-width': 1.5, 'line-dasharray': [6, 4] },
      },
      {
        id: 'lease-outline',
        type: 'line',
        source: 'src-lease',
        paint: { 'line-color': LAYER_COLORS.lease, 'line-width': 1.5 },
      },
      {
        id: 'tsf-fill',
        type: 'fill',
        source: 'src-tsf',
        paint: { 'fill-color': LAYER_COLORS.tsf, 'fill-opacity': 0.12 },
      },
      {
        id: 'tsf-outline',
        type: 'line',
        source: 'src-tsf',
        paint: { 'line-color': LAYER_COLORS.tsf, 'line-width': 1.2, 'line-dasharray': [2, 3] },
      },
      {
        id: 'zones-fill',
        type: 'fill',
        source: 'src-zones',
        paint: { 'fill-color': ['get', '_color'], 'fill-opacity': ['get', '_baseFillOpacity'] },
      },
      {
        id: 'zones-outline-mined',
        type: 'line',
        source: 'src-zones',
        filter: ['!', ['get', '_isRef']],
        paint: { 'line-color': ['get', '_color'], 'line-width': 1.6 },
      },
      {
        id: 'zones-outline-ref',
        type: 'line',
        source: 'src-zones',
        filter: ['get', '_isRef'],
        paint: { 'line-color': ['get', '_color'], 'line-width': 1.6, 'line-dasharray': [4, 3] },
      },
    );

    this.map = new MaplibreMap({
      container: canvas,
      style: { version: 8, sources, layers },
      center: toLngLat(MAP_DEFAULT_CENTER),
      zoom: MAP_DEFAULT_ZOOM,
      attributionControl: false,
      pitchWithRotate: false,
      dragRotate: false,
    });

    this.map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    this.map.addControl(new ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-left');
    this.syncAttribution();

    this.hoverPopup = new Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
      className: 'map-hover-tooltip',
    });

    this.map.on('load', () => {
      if (this.destroyed) return;
      this.styleReady = true;

      if (!this.map.hasImage('water-hatch')) {
        const hatch = createWaterHatchImage();
        if (hatch) {
          this.map.addImage('water-hatch', hatch);
          this.map.setPaintProperty('water-fill', 'fill-pattern', 'water-hatch');
          this.map.setPaintProperty('water-fill', 'fill-opacity', 1);
        }
      }

      this.applyBasemap();
      for (const def of vectorBasemaps()) void this.mergeVectorBasemap(def);
      if (this.latestGeo) this.applyGeo(this.latestGeo.bundle, this.latestGeo.zoneViews);
      if (this.latestTile) this.applyTile(this.latestTile);
      this.paintSurface();
      this.applySurfaceVisibility();
      this.applyOpacity();
      this.applySelectionPaint();
      if (this.pendingFit && this.hasSize()) this.applyFit(this.pendingFit);
    });

    this.map.on('click', 'zones-fill', (e) => {
      const zoneId = e.features?.[0]?.properties?._zoneId;
      if (zoneId) this.onZoneClick?.(String(zoneId));
    });
    this.map.on('mousemove', 'zones-fill', (e) => {
      const name = e.features?.[0]?.properties?._zoneName;
      if (!name) return;
      this.map.getCanvas().style.cursor = 'pointer';
      this.hoverPopup.setLngLat(e.lngLat).setText(String(name)).addTo(this.map);
    });
    this.map.on('mouseleave', 'zones-fill', () => {
      this.map.getCanvas().style.cursor = '';
      this.hoverPopup.remove();
    });
    this.map.on('mousemove', 'tsf-fill', (e) => {
      if (e.features?.length) {
        this.hoverPopup
          .setLngLat(e.lngLat)
          .setText('Tailings storage facility (display only)')
          .addTo(this.map);
      }
    });
    this.map.on('mouseleave', 'tsf-fill', () => this.hoverPopup.remove());

    if (options.cornerLabel !== undefined) {
      const label = document.createElement('div');
      label.className = 'map-overlay map-corner-label num';
      options.container.appendChild(label);
      this.labelEl = label;
      this.setCornerLabel(options.cornerLabel);
    }
  }

  setCornerLabel(text: string): void {
    if (!this.labelEl) return;
    this.labelEl.textContent = text;
    this.labelEl.hidden = text === '';
  }

  /**
   * Rebuild the attribution control for the active basemap.
   *
   * What goes in customAttribution depends on the basemap, and the difference
   * is not cosmetic: a vector basemap's TileJSON supplies the provider's own
   * credit and MapLibre prints it, so adding ours as well printed it twice.
   * See basemapCustomAttribution. Source attributions still merge in, so the
   * Earth Engine tile credit is unaffected either way.
   */
  private syncAttribution(): void {
    if (this.attributionControl) this.map.removeControl(this.attributionControl);
    this.attributionControl = new AttributionControl({
      compact: true,
      customAttribution: basemapCustomAttribution(this.basemapId),
    });
    this.map.addControl(this.attributionControl, 'bottom-right');
  }

  private applyBasemap(): void {
    this.syncAttribution();
    if (!this.styleReady) return;
    for (const def of BASEMAPS) {
      const visibility = def.id === this.basemapId ? 'visible' : 'none';
      const ids =
        def.kind === 'vector'
          ? this.vectorLayerIds.get(def.id) ?? []
          : [`basemap-${def.id}`];
      for (const layerId of ids) {
        if (this.map.getLayer(layerId)) {
          this.map.setLayoutProperty(layerId, 'visibility', visibility);
        }
      }
    }
  }

  /**
   * Fetch a vector basemap's style document and merge it into this map.
   *
   * Its sources and layers are re-keyed under a prefix so nothing can collide
   * with this app's own ids, and its glyphs and sprite are adopted -- without
   * them the symbol layers would have no font to render and every place name
   * would silently vanish.
   *
   * Where each layer lands matters. Everything that is not a label goes BELOW
   * the index surface, so the backdrop sits under the data. The labels go
   * above the zone outlines, because the index surface is a near-opaque fill
   * across the whole study area: left underneath it, every town name would be
   * painted over, and a basemap whose labels cannot be read is just a texture.
   *
   * A failure here is deliberately not fatal. The style is a third-party file
   * fetched at runtime; if it will not load, the map keeps its background
   * colour, the zones and the index layer, and stays usable. Falling back to
   * another provider's tiles instead would quietly reinstate the basemap this
   * one replaced.
   */
  private async mergeVectorBasemap(def: VectorBasemap): Promise<void> {
    if (this.vectorLayerIds.has(def.id)) return;
    this.vectorLayerIds.set(def.id, []);

    let style: StyleSpecification;
    try {
      const response = await fetch(def.styleUrl);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      style = (await response.json()) as StyleSpecification;
    } catch (error) {
      this.vectorLayerIds.delete(def.id);
      console.warn(`Basemap "${def.id}" could not be loaded from ${def.styleUrl}`, error);
      return;
    }
    if (this.destroyed) return;
    // Deliberately not gated on isStyleLoaded(). It was, and that guard threw
    // the whole basemap away: the fetch resolves a moment after the load
    // event, isStyleLoaded() can still be false while tiles settle, and the
    // merge returned having already claimed the id, so it never ran again.
    // The symptom was a blank backdrop with the credit line still printed --
    // the style document was the only request the browser ever made.

    const prefix = `bm-${def.id}-`;

    for (const [sourceId, source] of Object.entries(style.sources ?? {})) {
      const id = `${prefix}${sourceId}`;
      if (this.map.getSource(id)) continue;
      this.map.addSource(id, source);
    }

    if (style.glyphs) this.map.setGlyphs(style.glyphs);
    // A style may declare several sprite sheets; MapLibre's setSprite takes one
    // URL, so the first is adopted and the rest are left behind -- a missing
    // icon is a cosmetic loss, a thrown error would cost the whole basemap.
    const sprite = Array.isArray(style.sprite) ? style.sprite[0]?.url : style.sprite;
    if (sprite) this.map.setSprite(sprite);

    const visibility = def.id === this.basemapId ? 'visible' : 'none';
    const added: string[] = [];
    const underData = this.map.getLayer('index-surface') ? 'index-surface' : undefined;

    for (const layer of style.layers ?? []) {
      const id = `${prefix}${layer.id}`;
      if (this.map.getLayer(id)) continue;
      const spec = { ...layer, id } as LayerSpecification;
      if ('source' in spec && spec.source) {
        (spec as { source: string }).source = `${prefix}${spec.source}`;
      }
      spec.layout = { ...(spec.layout ?? {}), visibility } as LayerSpecification['layout'];
      try {
        this.map.addLayer(spec, layer.type === 'symbol' ? undefined : underData);
        added.push(id);
      } catch (error) {
        console.warn(`Basemap "${def.id}" layer ${layer.id} was skipped`, error);
      }
    }

    this.vectorLayerIds.set(def.id, added);
    this.applyBasemap();
  }

  setBasemap(id: BasemapId): void {
    if (id === this.basemapId && this.styleReady) return;
    this.basemapId = id;
    this.applyBasemap();
  }

  private hasSize(): boolean {
    const el = this.map.getContainer();
    return el.offsetWidth > 0 && el.offsetHeight > 0;
  }

  private applyFit(fit: { kind: 'study' } | { kind: 'zone'; zoneId: string }): void {
    if (!this.hasSize()) {
      this.pendingFit = fit;
      return;
    }
    this.pendingFit = null;
    if (fit.kind === 'study') {
      if (this.studyBounds && !this.studyBounds.isEmpty()) {
        this.map.fitBounds(this.studyBounds, { padding: 16, duration: 0 });
      }
      return;
    }
    const bounds = this.zoneBounds.get(fit.zoneId);
    if (bounds && !bounds.isEmpty()) {
      this.map.fitBounds(bounds, { padding: 32, maxZoom: 15, duration: 350 });
    }
  }

  private applyGeo(bundle: GeoBundle, zoneViews: ZoneView[]): void {
    this.zoneBounds.clear();
    const setData = (sourceId: string, data: unknown) => {
      const src = this.map.getSource(sourceId) as GeoJSONSource | undefined;
      src?.setData((data as GeoData) ?? EMPTY_FC);
    };
    setData('src-water', bundle.water);
    setData('src-study-area', bundle.studyArea);
    setData('src-lease', bundle.miningLease);
    setData('src-tsf', bundle.tsf ?? EMPTY_FC);

    const zonesFc = buildZoneFeatureCollection(bundle.zones, zoneViews);
    setData('src-zones', zonesFc);
    for (const feature of zonesFc.features) {
      const id = feature.properties?._zoneId;
      const b = computeBounds(feature);
      if (id && b) this.zoneBounds.set(String(id), b);
    }
    this.studyBounds = computeBounds(bundle.studyArea);
    if (this.autoFit) this.applyFit({ kind: 'study' });
    this.applySelectionPaint();
  }

  setGeo(bundle: GeoBundle, zoneViews: ZoneView[]): void {
    this.latestGeo = { bundle, zoneViews };
    if (!this.styleReady) return;
    this.applyGeo(bundle, zoneViews);
  }

  private applySelectionPaint(): void {
    if (!this.styleReady) return;
    const sel = this.selectedZoneId ?? '';
    if (this.map.getLayer('zones-fill')) {
      this.map.setPaintProperty('zones-fill', 'fill-opacity', [
        'case',
        ['==', ['get', '_zoneId'], sel],
        0.35,
        ['get', '_baseFillOpacity'],
      ]);
    }
    for (const id of ['zones-outline-mined', 'zones-outline-ref']) {
      if (this.map.getLayer(id)) {
        this.map.setPaintProperty(id, 'line-width', [
          'case',
          ['==', ['get', '_zoneId'], sel],
          3,
          1.6,
        ]);
      }
    }
  }

  setSelectedZone(zoneId: string | null): void {
    if (this.selectedZoneId === zoneId) return;
    this.selectedZoneId = zoneId;
    this.applySelectionPaint();
  }

  fitZone(zoneId: string): void {
    this.applyFit({ kind: 'zone', zoneId });
  }

  fitStudyArea(): void {
    this.applyFit({ kind: 'study' });
  }

  private applyTile(tileState: TileState): void {
    const url = tileState.status === 'ready' ? tileState.tile?.urlTemplate ?? null : null;
    if (url === this.rasterUrl) return;
    this.rasterUrl = url;

    if (this.map.getLayer('index-tile')) this.map.removeLayer('index-tile');
    if (this.map.getSource('src-index-tile')) this.map.removeSource('src-index-tile');
    if (!url) return;

    this.map.addSource('src-index-tile', {
      type: 'raster',
      tiles: [url],
      tileSize: 256,
      maxzoom: 19,
      attribution: tileState.tile?.attribution ?? '',
    });
    const beforeLayer = this.map.getLayer('index-surface') ? 'index-surface' : undefined;
    this.map.addLayer(
      {
        id: 'index-tile',
        type: 'raster',
        source: 'src-index-tile',
        layout: { visibility: this.surfaceVisible ? 'visible' : 'none' },
        paint: { 'raster-opacity': this.opacity },
      },
      beforeLayer,
    );
  }

  setTile(tileState: TileState): void {
    this.latestTile = tileState;
    if (!this.styleReady) return;
    this.applyTile(tileState);
  }

  /**
   * Paint whichever surface the active mode calls for into the one fill layer.
   *
   * The index surface and the change surface are the same kind of thing -- a
   * classified polygon layer whose features carry a class code -- so they share
   * a source, a layer, the opacity slider and the visibility switch. Only the
   * mode decides which one is in it, and the key includes the mode so switching
   * back and forth always repaints.
   */
  private paintSurface(): void {
    if (!this.styleReady) return;

    const payload = this.activeSurface();
    if (payload?.key === this.surfaceKey) return;
    this.surfaceKey = payload?.key ?? null;

    const src = this.map.getSource('src-surface') as GeoJSONSource | undefined;
    if (!payload) {
      src?.setData(EMPTY_FC);
      return;
    }
    src?.setData(payload.geojson as GeoData);
    if (this.map.getLayer('index-surface')) {
      this.map.setPaintProperty(
        'index-surface',
        'fill-color',
        buildSurfaceColorExpression(payload.classes, payload.index),
      );
      this.map.setPaintProperty('index-surface', 'fill-opacity', this.opacity);
    }
  }

  private activeSurface(): {
    key: string;
    geojson: unknown;
    classes: SurfaceClass[];
    index: IndexName;
  } | null {
    if (this.mapMode === 'change') {
      const state = this.latestChangeSurface;
      const surface = state?.status === 'ready' ? state.surface : null;
      if (!surface) return null;
      return {
        key: `change:${surface.index}:${surface.from}_${surface.to}`,
        geojson: surface.geojson,
        classes: surface.classes,
        index: surface.index,
      };
    }
    const state = this.latestSurface;
    const surface = state?.status === 'ready' ? state.surface : null;
    if (!surface) return null;
    return {
      key: `index:${surface.index}:${surface.year}`,
      geojson: surface.geojson,
      classes: surface.classes,
      index: surface.index,
    };
  }

  setSurface(state: SurfaceState): void {
    this.latestSurface = state;
    this.paintSurface();
  }

  setChangeSurface(state: ChangeSurfaceState): void {
    this.latestChangeSurface = state;
    this.paintSurface();
  }

  setMapMode(mode: MapMode): void {
    if (mode === this.mapMode) return;
    this.mapMode = mode;
    this.paintSurface();
  }

  private applySurfaceVisibility(): void {
    if (!this.styleReady) return;
    const vis = this.surfaceVisible ? 'visible' : 'none';
    if (this.map.getLayer('index-surface')) {
      this.map.setLayoutProperty('index-surface', 'visibility', vis);
    }
    if (this.map.getLayer('index-tile')) {
      this.map.setLayoutProperty('index-tile', 'visibility', vis);
    }
  }

  setSurfaceVisible(visible: boolean): void {
    if (visible === this.surfaceVisible && this.styleReady) return;
    this.surfaceVisible = visible;
    this.applySurfaceVisibility();
  }

  private applyOpacity(): void {
    if (!this.styleReady) return;
    if (this.map.getLayer('index-surface')) {
      this.map.setPaintProperty('index-surface', 'fill-opacity', this.opacity);
    }
    if (this.map.getLayer('index-tile')) {
      this.map.setPaintProperty('index-tile', 'raster-opacity', this.opacity);
    }
  }

  setRasterOpacity(opacity: number): void {
    this.opacity = opacity;
    this.applyOpacity();
  }

  invalidate(): void {
    if (this.destroyed) return;
    this.map.resize();
    if (this.pendingFit && this.hasSize()) this.applyFit(this.pendingFit);
  }

  destroy(): void {
    this.destroyed = true;
    this.hoverPopup.remove();
    this.map.remove();
    this.labelEl?.remove();
  }
}
