/**
 * Parameter toggle: NDVI | SAVI | LST, as a segmented control. Implemented
 * with real buttons in a radiogroup so arrow keys and screen readers behave
 * as expected.
 *
 * CHIRPS is deliberately not here. It is a single study-area rainfall series
 * with no per-zone geometry and no map surface, so selecting it put the map
 * into a state where the legend, the zone list and the compare control all
 * had to special-case an index that could not be drawn. It lives on its own
 * dashboard instead, where a rainfall series is what the page is for.
 */

import type { IndexName } from '../services/IndexService';
import type { AppController } from '../state/controller';
import { el } from '../ui/dom';

const OPTIONS: { id: IndexName; label: string }[] = [
  { id: 'NDVI', label: 'NDVI' },
  { id: 'SAVI', label: 'SAVI' },
  { id: 'LST', label: 'LST (°C)' },
];

export function IndexToggle(controller: AppController): HTMLElement {
  const buttons = OPTIONS.map(({ id, label }) =>
    el('button', {
      type: 'button',
      role: 'radio',
      'aria-checked': String(controller.state.index === id),
      'data-index': id,
      text: label,
    }),
  );

  const group = el(
    'div',
    {
      class: 'segmented segmented--fit',
      role: 'radiogroup',
      'aria-label': 'Ecological parameter',
    },
    buttons,
  );

  const sync = (index: IndexName) => {
    for (const button of buttons) {
      const isCurrent = button.dataset.index === index;
      button.setAttribute('aria-checked', String(isCurrent));
      button.classList.toggle('is-active', isCurrent);
      button.tabIndex = isCurrent ? 0 : -1;
    }
  };

  for (const [i, button] of buttons.entries()) {
    button.addEventListener('click', () => controller.setIndex(OPTIONS[i].id));
    button.addEventListener('keydown', (event) => {
      const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
      const next = (i + delta + OPTIONS.length) % OPTIONS.length;
      controller.setIndex(OPTIONS[next].id);
      buttons[next].focus();
    });
  }

  controller.store.watch((s) => s.index, sync);
  sync(controller.state.index);

  return el('div', { class: 'rail-block', 'data-tour': 'index' }, [
    el('span', { class: 'label', id: 'index-label', text: 'Parameter' }),
    group,
  ]);
}
