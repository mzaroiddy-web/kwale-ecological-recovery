/**
 * Compare mode: a switch, plus a second year selector that appears when it is
 * on. The map region reacts by opening a second synced MapLibre GL map.
 */

import { seasonLabel } from '../config/app';
import type { AppController } from '../state/controller';
import { el } from '../ui/dom';

export function CompareControl(controller: AppController): HTMLElement {
  const checkbox = el('input', {
    type: 'checkbox',
    id: 'compare-toggle',
  }) as HTMLInputElement;
  checkbox.checked = controller.state.compare;

  const select = el('select', {
    id: 'compare-year',
    'aria-label': 'Comparison year',
  }) as HTMLSelectElement;

  const fillYears = () => {
    const current = controller.state.compareYear;
    select.replaceChildren(
      ...controller.state.years.map((year) =>
        el('option', { value: String(year), text: String(year) }),
      ),
    );
    select.value = String(current);
  };
  fillYears();

  const season = el('span', { class: 'season-window' });

  const syncSeason = () => {
    const { compareYear, index } = controller.state;
    season.textContent = index === 'CHIRPS' ? `Annual ${compareYear}` : seasonLabel(compareYear);
  };
  syncSeason();

  const modeNote = el('p', { class: 'hint' });

  const secondary = el('div', { class: 'rail-block' }, [
    el('div', { class: 'year-row' }, [
      el('label', { for: 'compare-year', class: 'hint', text: 'Second year' }),
      select,
    ]),
    season,
  ]);
  secondary.hidden = !controller.state.compare;

  checkbox.addEventListener('change', () => controller.setCompare(checkbox.checked));
  select.addEventListener('change', () => controller.setCompareYear(Number(select.value)));

  controller.store.watch(
    (s) => s.compare,
    (compare) => {
      checkbox.checked = compare;
      secondary.hidden = !compare;
    },
  );

  /**
   * In change mode the map is already showing a comparison, of two epochs, so
   * comparing two single years at the same time has nothing to show on the
   * second map. Disabled with the reason stated rather than hidden, so the
   * control does not vanish from under the reader.
   */
  const syncMode = () => {
    const isChange = controller.state.mapMode === 'change';
    checkbox.disabled = isChange;
    modeNote.textContent = isChange
      ? 'Not available while the map is showing change: a change layer already compares two epochs.'
      : '';
  };

  controller.store.watch((s) => s.years, fillYears);
  controller.store.watch((s) => s.index, syncSeason);
  controller.store.watch((s) => s.mapMode, syncMode);
  syncMode();

  controller.store.watch(
    (s) => s.compareYear,
    (year) => {
      select.value = String(year);
      syncSeason();
    },
  );

  return el('div', { class: 'rail-block', 'data-tour': 'compare' }, [
    el('span', { class: 'label', text: 'Compare' }),
    el('div', { class: 'switch-row' }, [
      el('label', { class: 'switch', for: 'compare-toggle' }, [
        checkbox,
        'Two years side by side',
      ]),
    ]),
    modeNote,
    secondary,
  ]);
}
