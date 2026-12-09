/**
 * The map's "Index | Change" switch, the epoch-interval selector that goes
 * with it, and the period filter.
 *
 * The two map modes answer different questions -- "how green is it now?"
 * against "what changed?" -- and need different legends, so they are a mode
 * rather than two more entries in the parameter list.
 *
 * The interval selector only ever offers layers the engine has actually
 * written: an option that resolves to a missing file is worse than no option,
 * because the reader cannot tell a gap in the data from a broken app.
 */

import { periodPresets } from '../config/app';
import { changeIntervals } from '../services/change';
import type { AppController } from '../state/controller';
import type { MapMode } from '../state/appState';
import { el, replace } from '../ui/dom';

const MODES: Array<{ id: MapMode; label: string; hint: string }> = [
  { id: 'index', label: 'Index', hint: 'One year’s index values' },
  { id: 'change', label: 'Change', hint: 'Difference between two epochs' },
];

export function MapViewControl(controller: AppController): HTMLElement {
  // ---- mode switch -----------------------------------------------------
  const modeButtons = MODES.map(({ id, label, hint }) => {
    const button = el('button', {
      type: 'button',
      role: 'radio',
      'aria-checked': String(controller.state.mapMode === id),
      'data-mode': id,
      title: hint,
      text: label,
    });
    button.addEventListener('click', () => controller.setMapMode(id));
    return button;
  });

  const modeGroup = el(
    'div',
    {
      class: 'segmented',
      role: 'radiogroup',
      'aria-label': 'Map shows',
      'data-tour': 'map-mode',
    },
    modeButtons,
  );

  for (const [i, button] of modeButtons.entries()) {
    button.addEventListener('keydown', (event) => {
      const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
      const next = (i + delta + MODES.length) % MODES.length;
      controller.setMapMode(MODES[next].id);
      modeButtons[next].focus();
    });
  }

  // ---- interval selector -----------------------------------------------
  const intervalSelect = el('select', {
    id: 'change-interval',
    'aria-describedby': 'change-interval-note',
  }) as HTMLSelectElement;

  intervalSelect.addEventListener('change', () => {
    const [from, to] = intervalSelect.value.split('_').map(Number);
    if (Number.isFinite(from) && Number.isFinite(to)) {
      controller.setChangeInterval({ from, to });
    }
  });

  const intervalNote = el('p', { class: 'hint', id: 'change-interval-note' });
  const intervalBlock = el('div', { class: 'rail-field' }, [
    el('label', { class: 'hint', for: 'change-interval', text: 'Interval' }),
    intervalSelect,
    intervalNote,
  ]);

  const syncIntervals = () => {
    const state = controller.state;
    const options = changeIntervals(state.meta?.change, state.index);
    const current = state.changeInterval;

    replace(
      intervalSelect,
      options.map((interval) =>
        el('option', {
          value: `${interval.from}_${interval.to}`,
          text: `${interval.from} → ${interval.to}`,
          selected: current?.from === interval.from && current?.to === interval.to,
        }),
      ),
    );
    intervalSelect.disabled = options.length === 0;

    if (state.index === 'CHIRPS') {
      intervalNote.textContent =
        'Rainfall is one regional series, so it has no change layer.';
    } else if (options.length === 0) {
      intervalNote.textContent =
        `No change layers for ${state.index} yet. Run the engine in full mode to build them.`;
    } else {
      const windows = state.meta?.change?.epochWindows ?? {};
      const window = (epoch: number | undefined): string => {
        const years = epoch === undefined ? undefined : windows[String(epoch)];
        if (!years?.length) return '';
        return years.length === 1
          ? String(years[0])
          : `${years[0]}–${years[years.length - 1]}`;
      };
      const a = window(current?.from);
      const b = window(current?.to);
      intervalNote.textContent =
        a && b
          ? `Each end is a 3-year median: ${a} against ${b}.`
          : 'Each end is the median of the three dry seasons centred on that year.';
    }
  };

  // ---- period filter ---------------------------------------------------
  const presetButtons: HTMLButtonElement[] = [];
  /**
   * What the drawn buttons were built from.
   *
   * The presets are rebuilt when this signature changes, not when the button
   * COUNT changes. Counting was the bug: there are two presets before
   * meta.json loads and two after, so the buttons were never rebuilt and kept
   * the labels and ranges derived from the YEAR_START..YEAR_END fallback. The
   * panel then read "Full record (2000-2025)" beside a To box showing 2026,
   * and clicking the preset set the period to the stale range -- the handler
   * closes over it -- so the filter actively dropped the newest season.
   */
  let presetSignature = '';
  const presetGroup = el('div', {
    class: 'segmented period-presets',
    role: 'group',
    'aria-label': 'Period',
  });

  const fromInput = el('input', {
    type: 'number',
    id: 'period-from',
    step: '1',
    'aria-label': 'Period, first year',
  }) as HTMLInputElement;
  const toInput = el('input', {
    type: 'number',
    id: 'period-to',
    step: '1',
    'aria-label': 'Period, last year',
  }) as HTMLInputElement;

  const commitPeriod = () => {
    controller.setPeriod(Number(fromInput.value), Number(toInput.value));
  };
  fromInput.addEventListener('change', commitPeriod);
  toInput.addEventListener('change', commitPeriod);

  const periodNote = el('p', { class: 'hint' });

  const syncPeriod = () => {
    const state = controller.state;
    const [lo, hi] = state.period;
    const years = state.years;
    const first = years[0];
    const last = years[years.length - 1];

    const presets = periodPresets(years);
    const signature = presets.map((p) => `${p.id}:${p.label}:${p.range[0]}-${p.range[1]}`).join('|');
    if (signature !== presetSignature) {
      presetSignature = signature;
      presetButtons.length = 0;
      replace(
        presetGroup,
        presets.map((preset) => {
          const button = el('button', {
            type: 'button',
            'data-preset': preset.id,
            text: preset.label,
          });
          button.addEventListener('click', () =>
            controller.setPeriod(preset.range[0], preset.range[1]),
          );
          presetButtons.push(button);
          return button;
        }),
      );
    }
    for (const [i, button] of presetButtons.entries()) {
      const preset = presets[i];
      const active = preset.range[0] === lo && preset.range[1] === hi;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    }

    for (const [input, value] of [
      [fromInput, lo],
      [toInput, hi],
    ] as const) {
      input.min = String(first ?? '');
      input.max = String(last ?? '');
      input.value = String(value);
    }

    const count = years.filter((y) => y >= lo && y <= hi).length;
    periodNote.textContent =
      `${count} season${count === 1 ? '' : 's'} in view. Applies to every chart; the `
      + 'map still shows the year chosen above.';
  };

  // ---- assembly --------------------------------------------------------
  const sync = () => {
    const mode = controller.state.mapMode;
    for (const button of modeButtons) {
      const isCurrent = button.dataset.mode === mode;
      button.setAttribute('aria-checked', String(isCurrent));
      button.classList.toggle('is-active', isCurrent);
      button.tabIndex = isCurrent ? 0 : -1;
    }
    intervalBlock.hidden = mode !== 'change';
    syncIntervals();
    syncPeriod();
  };

  controller.store.watch((s) => s.mapMode, sync);
  controller.store.watch((s) => s.index, sync);
  controller.store.watch((s) => s.meta, sync);
  controller.store.watch((s) => s.changeInterval, sync);
  controller.store.watch((s) => s.period, sync);
  controller.store.watch((s) => s.years, sync);
  sync();

  return el('div', { class: 'rail-block' }, [
    el('span', { class: 'label', text: 'Map shows' }),
    modeGroup,
    intervalBlock,
    el('span', { class: 'label', text: 'Period' }),
    presetGroup,
    el('div', { class: 'period-range' }, [
      el('label', { class: 'hint', for: 'period-from', text: 'From' }),
      fromInput,
      el('label', { class: 'hint', for: 'period-to', text: 'to' }),
      toInput,
    ]),
    periodNote,
  ]);
}
