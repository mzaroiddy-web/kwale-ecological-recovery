/**
 * The map region: one MapLibre GL map, or two synced maps in compare mode, plus
 * the custom controls that sit over them (basemap toggle, legend, raster
 * opacity, status, zone info card).
 *
 * All maps are resized whenever the region changes dimensions, so panels
 * opening or compare mode toggling never leaves a map mis-sized.
 */

import { seasonLabel } from '../config/app';
import { BASEMAPS } from '../map/basemaps';
import { assertMapHealth } from '../map/mapHealth';
import { MapView } from '../map/MapView';
import { syncMaps, type MapSync } from '../map/syncMaps';
import type { GeoBundle } from '../services/geoData';
import type { AppController } from '../state/controller';
import type { SurfaceState, TileState } from '../state/appState';
import { zoneViews } from '../state/selectors';
import { el } from '../ui/dom';
import { InfoCard } from './InfoCard';
import { LAYOUT_CHANGE_EVENT } from './Onboarding';
import { Legend } from './Legend';

export function MapRegion(controller: AppController): HTMLElement {
  const pair = el('div', { class: 'map-pair' });
  const primaryFrame = el('div', { class: 'map-frame' });
  pair.appendChild(primaryFrame);

  const region = el('section', {
    class: 'map-region',
    id: 'main-map',
    'data-tour': 'map',
    'aria-label': 'Index map',
  }, [pair]);

  // ---- overlays ---------------------------------------------------------
  const status = statusOverlay(controller);
  const basemapToggle = basemapOverlay(controller);
  const rasterControls = rasterOverlay(controller);
  const infoCard = InfoCard(controller);
  region.append(status.element, basemapToggle, rasterControls, infoCard);

  // ---- maps -------------------------------------------------------------
  let geo: GeoBundle | null = null;
  let compareFrame: HTMLElement | null = null;
  let compareView: MapView | null = null;
  let sync: MapSync | null = null;
  let observeFrame: ((frame: HTMLElement) => void) | null = null;
  let unobserveFrame: ((frame: HTMLElement) => void) | null = null;

  const primary = new MapView({
    container: primaryFrame,
    cornerLabel: '',
    onZoneClick: (zoneId) => controller.selectZone(zoneId),
  });

  // Honour initial state if anything changed before mount.
  primary.setBasemap(controller.state.basemap);
  primary.setRasterOpacity(controller.state.rasterOpacity);
  primary.setSurfaceVisible(controller.state.surfaceVisible);
  primary.setTile(controller.state.tilePrimary);
  primary.setMapMode(controller.state.mapMode);
  primary.setSurface(controller.state.surfacePrimary);
  primary.setChangeSurface(controller.state.changeSurface);

  const applyGeo = (view: MapView) => {
    if (geo) view.setGeo(geo, zoneViews(controller.state));
  };

  // Zone layers are rebuilt from this one callback; it also fires immediately
  // if the bundle has already arrived, so there is no second redraw path.
  controller.onGeo((bundle) => {
    geo = bundle;
    applyGeo(primary);
    primary.setSelectedZone(controller.state.selectedZoneId);
    if (compareView) {
      applyGeo(compareView);
      compareView.setSelectedZone(controller.state.selectedZoneId);
    }
  });

  const openCompare = () => {
    if (compareView) return;
    compareFrame = el('div', { class: 'map-frame' });
    pair.appendChild(compareFrame);
    pair.classList.add('is-compare');
    observeFrame?.(compareFrame);

    compareView = new MapView({
      container: compareFrame,
      cornerLabel: seasonLabel(controller.state.compareYear),
      autoFit: false,
      onZoneClick: (zoneId) => controller.selectZone(zoneId),
    });
    applyGeo(compareView);
    compareView.setSelectedZone(controller.state.selectedZoneId);
    compareView.setBasemap(controller.state.basemap);
    compareView.setRasterOpacity(controller.state.rasterOpacity);
    compareView.setTile(controller.state.tileCompare);
    compareView.setSurfaceVisible(controller.state.surfaceVisible);
    compareView.setMapMode(controller.state.mapMode);
    compareView.setSurface(controller.state.surfaceCompare);
    // Compare mode puts two YEARS side by side, which is a different question
    // from the change layer's two epochs, so the second map never paints one.
    compareView.setChangeSurface({ status: 'idle', surface: null, error: null });

    sync = syncMaps(primary.map, compareView.map);
    primary.setCornerLabel(seasonLabel(controller.state.year));

    invalidateAll();
  };

  const closeCompare = () => {
    sync?.destroy();
    sync = null;
    compareView?.destroy();
    compareView = null;
    if (compareFrame) {
      unobserveFrame?.(compareFrame);
      compareFrame.remove();
      compareFrame = null;
    }
    pair.classList.remove('is-compare');
    primary.setCornerLabel('');
    invalidateAll();
  };

  function invalidateAll(): void {
    // After the browser has applied the new layout.
    requestAnimationFrame(() => {
      primary.invalidate();
      compareView?.invalidate();
      if (import.meta.env?.DEV) assertMapHealth('MapRegion');
    });
  }

  // ---- state wiring -----------------------------------------------------

  controller.store.watch(
    (s) => s.compare,
    (compare) => (compare ? openCompare() : closeCompare()),
  );

  // watch() only fires on a change, so honour compare mode if it is already on
  // when the region is built.
  if (controller.state.compare) openCompare();

  controller.store.watch(
    (s) => s.basemap,
    (basemap) => {
      primary.setBasemap(basemap);
      compareView?.setBasemap(basemap);
    },
  );

  controller.store.watch(
    (s) => s.rasterOpacity,
    (opacity) => {
      primary.setRasterOpacity(opacity);
      compareView?.setRasterOpacity(opacity);
    },
  );

  controller.store.watch(
    (s) => s.tilePrimary,
    (tile) => primary.setTile(tile),
  );

  controller.store.watch(
    (s) => s.tileCompare,
    (tile) => compareView?.setTile(tile),
  );

  controller.store.watch(
    (s) => s.surfacePrimary,
    (surface) => primary.setSurface(surface),
  );

  controller.store.watch(
    (s) => s.surfaceCompare,
    (surface) => compareView?.setSurface(surface),
  );

  controller.store.watch(
    (s) => s.changeSurface,
    (surface) => primary.setChangeSurface(surface),
  );

  controller.store.watch(
    (s) => s.mapMode,
    (mode) => {
      primary.setMapMode(mode);
      compareView?.setMapMode(mode);
    },
  );

  controller.store.watch(
    (s) => s.surfaceVisible,
    (visible) => {
      primary.setSurfaceVisible(visible);
      compareView?.setSurfaceVisible(visible);
    },
  );

  controller.store.watch(
    (s) => s.selectedZoneId,
    (zoneId) => {
      primary.setSelectedZone(zoneId);
      compareView?.setSelectedZone(zoneId);
      if (zoneId) {
        primary.fitZone(zoneId);
      } else {
        primary.fitStudyArea();
      }
    },
  );

  controller.store.watch(
    (s) => s.year,
    (year) => {
      if (controller.state.compare) primary.setCornerLabel(seasonLabel(year));
    },
  );

  controller.store.watch(
    (s) => s.compareYear,
    (year) => compareView?.setCornerLabel(seasonLabel(year)),
  );

  // Panels opening and closing change the map's size. Watch the frames as well
  // as the region so a zero-height start always recovers once laid out.
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => {
      primary.invalidate();
      compareView?.invalidate();
    });
    observer.observe(region);
    observer.observe(primaryFrame);
    observeFrame = (frame: HTMLElement) => observer.observe(frame);
    unobserveFrame = (frame: HTMLElement) => observer.unobserve(frame);
  }
  window.addEventListener('resize', invalidateAll);
  window.addEventListener(LAYOUT_CHANGE_EVENT, invalidateAll);
  window.addEventListener('load', invalidateAll, { once: true });
  invalidateAll();

  return region;
}

/** Loading / error / "no layer" messages over the map. */
function statusOverlay(controller: AppController) {
  const text = el('span', {});
  const spinner = el('span', { class: 'spinner', 'aria-hidden': 'true' });
  const retry = el('button', { type: 'button', text: 'Retry' });
  retry.addEventListener('click', () => void controller.retryAll());

  const element = el(
    'div',
    { class: 'map-overlay map-status', role: 'status', 'aria-live': 'polite' },
    [spinner, text, retry],
  );
  element.hidden = true;

  const sync = () => {
    const state = controller.state;
    const tileStates: TileState[] = state.compare
      ? [state.tilePrimary, state.tileCompare]
      : [state.tilePrimary];
    const surfaceStates: SurfaceState[] = state.compare
      ? [state.surfacePrimary, state.surfaceCompare]
      : [state.surfacePrimary];

    const isChange = state.mapMode === 'change';

    const errorMessage =
      state.geoError ??
      state.metaError ??
      state.statsError ??
      state.seriesError ??
      (isChange ? state.changeSurface.error : null) ??
      surfaceStates.find((s) => s.status === 'error')?.error ??
      tileStates.find((t) => t.status === 'error')?.error ??
      null;

    const loading =
      state.statsStatus === 'loading' ||
      state.seriesStatus === 'loading' ||
      state.metaStatus === 'loading' ||
      state.geoStatus === 'loading' ||
      (isChange && state.changeSurface.status === 'loading') ||
      (!isChange && surfaceStates.some((s) => s.status === 'loading')) ||
      tileStates.some((t) => t.status === 'loading');

    const missingYears: number[] = [];
    if (
      state.surfacePrimary.status === 'unavailable' &&
      state.tilePrimary.status !== 'ready'
    ) {
      missingYears.push(state.year);
    }
    if (
      state.compare &&
      state.surfaceCompare.status === 'unavailable' &&
      state.tileCompare.status !== 'ready' &&
      !missingYears.includes(state.compareYear)
    ) {
      missingYears.push(state.compareYear);
    }

    const isChirps = state.index === 'CHIRPS';
    const unavailable = !isChirps && !isChange && missingYears.length > 0;
    // In change mode the map has one layer, not one per year, so "which years
    // are missing" is the wrong question: either the interval's layer is there
    // or it is not.
    const changeUnavailable =
      isChange && !isChirps && state.changeSurface.status !== 'ready';

    element.classList.toggle('is-error', Boolean(errorMessage));
    element.classList.toggle(
      'is-notice',
      !errorMessage && !loading && (unavailable || changeUnavailable || isChirps),
    );

    if (errorMessage) {
      element.hidden = false;
      spinner.hidden = true;
      retry.hidden = false;
      text.textContent = errorMessage;
      return;
    }

    if (loading) {
      element.hidden = false;
      spinner.hidden = false;
      retry.hidden = true;
      text.textContent = 'Loading…';
      return;
    }

    if (isChirps) {
      element.hidden = false;
      spinner.hidden = true;
      retry.hidden = true;
      text.textContent = isChange
        ? 'CHIRPS is one regional rainfall series, so it has no change layer — switch to NDVI, SAVI or LST.'
        : 'CHIRPS is a study-area annual rainfall series — switch to NDVI, SAVI or LST for a 30 m map layer.';
      return;
    }

    if (changeUnavailable) {
      element.hidden = false;
      spinner.hidden = true;
      retry.hidden = true;
      const interval = state.changeInterval;
      text.textContent = interval
        ? `No change layer for ${state.index} ${interval.from}–${interval.to} yet — run the engine in full mode to generate it`
        : `No change layers for ${state.index} yet — run the engine in full mode to generate them`;
      return;
    }

    if (unavailable) {
      element.hidden = false;
      spinner.hidden = true;
      retry.hidden = true;
      text.textContent = `No index layer for ${state.index} ${missingYears.join(' & ')} yet — run the engine in full mode to generate it`;
      return;
    }

    element.hidden = true;
  };

  controller.store.subscribe(sync);
  sync();

  return { element };
}

/** Light / Imagery toggle over the map. */
function basemapOverlay(controller: AppController): HTMLElement {
  const buttons = BASEMAPS.map((definition) => {
    const button = el('button', {
      type: 'button',
      'aria-pressed': String(controller.state.basemap === definition.id),
      text: definition.label,
    });
    button.addEventListener('click', () => controller.setBasemap(definition.id));
    return { id: definition.id, button };
  });

  controller.store.watch(
    (s) => s.basemap,
    (basemap) => {
      for (const { id, button } of buttons) {
        button.setAttribute('aria-pressed', String(id === basemap));
      }
    },
  );

  return el(
    'div',
    { class: 'map-overlay basemap-toggle', role: 'group', 'aria-label': 'Basemap' },
    buttons.map((b) => b.button),
  );
}

/** Legend plus the surface opacity slider. */
function rasterOverlay(controller: AppController): HTMLElement {
  const slider = el('input', {
    type: 'range',
    min: '0',
    max: '100',
    step: '5',
    value: String(Math.round(controller.state.rasterOpacity * 100)),
    id: 'raster-opacity',
    'aria-label': 'Index layer opacity',
  }) as HTMLInputElement;

  const value = el('span', {
    class: 'opacity-value',
    text: `${Math.round(controller.state.rasterOpacity * 100)} %`,
  });

  slider.addEventListener('input', () => controller.setRasterOpacity(Number(slider.value) / 100));

  controller.store.watch(
    (s) => s.rasterOpacity,
    (opacity) => {
      slider.value = String(Math.round(opacity * 100));
      value.textContent = `${Math.round(opacity * 100)} %`;
    },
  );

  const visible = el('input', {
    type: 'checkbox',
    id: 'surface-visible',
  }) as HTMLInputElement;
  visible.checked = controller.state.surfaceVisible;
  visible.addEventListener('change', () => controller.setSurfaceVisible(visible.checked));

  controller.store.watch(
    (s) => s.surfaceVisible,
    (on) => {
      visible.checked = on;
      slider.disabled = !on;
    },
  );
  slider.disabled = !controller.state.surfaceVisible;

  return el('div', { class: 'map-overlay raster-controls' }, [
    el('label', { class: 'switch', for: 'surface-visible' }, [visible, 'Show index layer']),
    Legend(controller),
    el('div', { class: 'opacity-row' }, [
      el('label', { class: 'hint', for: 'raster-opacity', text: 'Opacity' }),
      slider,
      value,
    ]),
  ]);
}
