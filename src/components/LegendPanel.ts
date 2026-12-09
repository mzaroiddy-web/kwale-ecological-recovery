/**
 * The legend, the index-layer switch and the opacity slider, in a panel that
 * slides out from the left edge of the map.
 *
 * It used to be a fixed box sitting over the bottom-left of the map. That cost
 * a 300x140 bite out of every view and overlapped the attribution control, so
 * the credit line was partly unreadable -- and the one thing a map's credit
 * must be is readable. Collapsed to a tab, the whole map is visible, and the
 * dock is height-capped well clear of the scale bar and the attribution, so
 * neither can be covered no matter how tall the legend's content grows.
 *
 * One dock serves both maps in compare mode: the two maps share an index, a
 * palette and an opacity, so a second legend would only be a second copy of
 * the same reading.
 */

import { isLegendToggleKey, readLegendOpen, writeLegendOpen } from '../map/legendState';
import type { AppController } from '../state/controller';
import { el } from '../ui/dom';
import { Legend } from './Legend';
import { LAYOUT_CHANGE_EVENT } from './Onboarding';

const PANEL_ID = 'legend-panel';

export interface LegendPanel {
  element: HTMLElement;
  /** Open, close, or flip the panel. */
  toggle(open?: boolean): void;
  readonly isOpen: boolean;
}

export function createLegendPanel(controller: AppController): LegendPanel {
  // ---- the controls ------------------------------------------------------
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

  const visible = el('input', { type: 'checkbox', id: 'surface-visible' }) as HTMLInputElement;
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

  const panel = el(
    'div',
    {
      class: 'legend-panel',
      id: PANEL_ID,
      role: 'group',
      'aria-label': 'Legend and index layer',
    },
    [
      // Grabbable-looking bar for the mobile bottom sheet; decorative, and the
      // tab above it is the real control, so it is hidden from assistive tech.
      el('div', { class: 'legend-sheet-handle', 'aria-hidden': 'true' }),
      el('label', { class: 'switch', for: 'surface-visible' }, [visible, 'Show index layer']),
      Legend(controller),
      el('div', { class: 'opacity-row' }, [
        el('label', { class: 'hint', for: 'raster-opacity', text: 'Opacity' }),
        slider,
        value,
      ]),
    ],
  );

  // ---- the tab -----------------------------------------------------------
  const tabLabel = el('span', { class: 'legend-tab-text', text: 'Legend' });
  const tabChevron = el('span', { class: 'legend-tab-chevron', 'aria-hidden': 'true', text: '▸' });
  const tab = el('button', {
    type: 'button',
    class: 'legend-tab',
    'aria-expanded': 'false',
    'aria-controls': PANEL_ID,
    title: 'Show the legend and index-layer controls (L)',
  }, [tabLabel, tabChevron]);

  const dock = el('div', { class: 'legend-dock', 'data-open': 'false' }, [panel, tab]);

  // ---- open / close ------------------------------------------------------
  let open = readLegendOpen();

  const apply = (moveFocus: boolean): void => {
    dock.dataset.open = String(open);
    tab.setAttribute('aria-expanded', String(open));
    tabChevron.textContent = open ? '◂' : '▸';
    tab.title = open
      ? 'Hide the legend and index-layer controls (L)'
      : 'Show the legend and index-layer controls (L)';
    // Keeps the collapsed panel out of the tab order and off screen readers,
    // so nothing can be focused in a box the visitor cannot see.
    panel.inert = !open;

    if (open && moveFocus) visible.focus();

    // The dock overlays the map rather than resizing it, but the transition
    // still ends with a changed layout in compare mode and on the mobile
    // sheet; MapRegion re-measures both maps on this event.
    window.dispatchEvent(new CustomEvent(LAYOUT_CHANGE_EVENT));
  };

  const setOpen = (next: boolean, moveFocus: boolean): void => {
    if (next === open) return;
    open = next;
    writeLegendOpen(open);
    apply(moveFocus);
  };

  tab.addEventListener('click', () => setOpen(!open, true));

  // Escape closes the panel while focus is inside it, as a transient surface
  // should; the global Escape handler keeps its other duties.
  dock.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      setOpen(false, false);
      tab.focus();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (!isLegendToggleKey(event)) return;
    setOpen(!open, true);
  });

  apply(false);

  return {
    element: dock,
    toggle: (next?: boolean) => setOpen(next ?? !open, false),
    get isOpen() {
      return open;
    },
  };
}
