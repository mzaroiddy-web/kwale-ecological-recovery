/**
 * The map legend, in both of the map's modes.
 *
 * Index mode: a continuous gradient across the index's domain, with ticks.
 *
 * Change mode: the five discrete classes the engine cut the layer at, drawn as
 * a diverging ramp with loss on the left. The colours, the labels and the
 * thresholds all come from meta.change rather than from anything restated
 * here, so the legend cannot claim a boundary the published layer does not
 * use. For LST the bounds are shown in degrees with their real sign, and the
 * labels say which direction is the damage: a reader seeing "strong loss"
 * beside -3 degrees would read the map backwards.
 */

import { INDEX_DOMAIN, legendTicks, paletteGradient } from '../config/palette';
import {
  changeClassLabels,
  changeInverted,
  changeLegendOrder,
  changeSurfaceClasses,
} from '../services/change';
import type { IndexName } from '../services/IndexService';
import type { AppController } from '../state/controller';
import { formatIndex } from '../utils/format';
import { el, replace } from '../ui/dom';

const LEGEND_TITLE: Record<IndexName, string> = {
  NDVI: 'NDVI (unitless index)',
  SAVI: 'SAVI (unitless index)',
  LST: 'LST (Land Surface Temperature, °C)',
  CHIRPS: 'CHIRPS (Rainfall anomaly, %)',
};

const LEGEND_ENDPOINTS: Record<IndexName, [string, string]> = {
  NDVI: ['bare ground', 'dense vegetation'],
  SAVI: ['bare ground', 'dense vegetation'],
  LST: ['cooler vegetated surface', 'hot bare sand'],
  CHIRPS: ['severe drought', 'very wet'],
};

export function Legend(controller: AppController): HTMLElement {
  // Index mode.
  const bar = el('div', { class: 'legend-bar', role: 'img' });
  const ticks = el('div', { class: 'legend-ticks' });
  const indexParts = el('div', { class: 'legend-index' }, [bar, ticks]);

  // Change mode.
  const classes = el('div', { class: 'legend-classes', role: 'img' });

  const note = el('p', { class: 'legend-note' });
  const title = el('span', { class: 'label' });

  const syncIndexMode = (index: IndexName): void => {
    const [min, max] = INDEX_DOMAIN[index];
    const [lowLabel, highLabel] = LEGEND_ENDPOINTS[index];

    title.textContent = LEGEND_TITLE[index];
    bar.style.background = paletteGradient(index);

    replace(
      ticks,
      legendTicks(index).map((value) => el('span', { text: formatIndex(value, index) })),
    );

    bar.setAttribute(
      'aria-label',
      `${index} colour ramp from ${formatIndex(min, index)}, ${lowLabel}, to ${formatIndex(max, index)}, ${highLabel}`,
    );

    note.textContent =
      index === 'CHIRPS'
        ? `Study-area annual anomaly vs. 1991–2020 climatology (${formatIndex(min, index)} to ${formatIndex(max, index)}).`
        : `Domain ${formatIndex(min, index)} to ${formatIndex(max, index)}; values outside are clamped.`;
  };

  const syncChangeMode = (index: IndexName): void => {
    const state = controller.state;
    const meta = state.meta?.change;
    const interval = state.changeInterval;
    const swatches = changeSurfaceClasses(meta, index);
    const labels = changeClassLabels(meta);
    const inverted = changeInverted(meta, index);

    title.textContent = interval
      ? `Change in ${index === 'LST' ? 'LST (°C)' : index}, ${interval.from} → ${interval.to}`
      : `Change in ${index}`;

    if (swatches.length === 0) {
      replace(classes, []);
      note.textContent =
        index === 'CHIRPS'
          ? 'Rainfall is one regional series, so it has no change layer.'
          : 'No change layers have been generated yet.';
      return;
    }

    const byCode = new Map(swatches.map((s) => [s.c, s]));
    const order = changeLegendOrder(meta);

    const boundText = (value: number): string =>
      Number.isFinite(value) ? formatIndex(value, index) : '';

    replace(
      classes,
      order.map((code) => {
        const swatchClass = byCode.get(code);
        if (!swatchClass) return el('span', {});
        const lo = boundText(swatchClass.min);
        const hi = boundText(swatchClass.max);
        const range = lo && hi ? `${lo} to ${hi}` : lo ? `≥ ${lo}` : hi ? `≤ ${hi}` : '';
        return el('span', { class: 'legend-class', title: range }, [
          el('span', {
            class: 'legend-class-swatch',
            style: `background:${swatchClass.color}`,
            'aria-hidden': 'true',
          }),
          el('span', { class: 'legend-class-label', text: labels[code] ?? String(code) }),
          el('span', { class: 'legend-class-range num', text: range }),
        ]);
      }),
    );

    classes.setAttribute(
      'aria-label',
      `Change classes for ${index}, worst first: `
        + order.map((code) => labels[code] ?? String(code)).join(', ')
        + '.',
    );

    note.textContent = inverted
      ? 'Warming is the damage, so a rise in temperature is shown as loss and coloured red. '
        + 'Each end of the interval is a 3-year median.'
      : 'Loss is a fall in vegetation. Each end of the interval is a 3-year median.';
  };

  const sync = () => {
    const state = controller.state;
    const index = state.index;
    const isChange = state.mapMode === 'change';

    indexParts.hidden = isChange;
    classes.hidden = !isChange;

    if (isChange) syncChangeMode(index);
    else syncIndexMode(index);
  };

  controller.store.watch((s) => s.index, sync);
  controller.store.watch((s) => s.mapMode, sync);
  controller.store.watch((s) => s.meta, sync);
  controller.store.watch((s) => s.changeInterval, sync);
  sync();

  return el('div', { class: 'legend' }, [title, indexParts, classes, note]);
}
