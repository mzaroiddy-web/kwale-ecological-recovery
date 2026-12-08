/**
 * Displays the active year's CHIRPS rainfall total, anomaly (%), and regime
 * so vegetation (NDVI/SAVI) and thermal (LST) shifts can be read in climate context.
 */

import type { AppController } from '../state/controller';
import { el } from '../ui/dom';

export function ChirpsContextCard(controller: AppController): HTMLElement {
  const valueEl = el('div', { class: 'chirps-context__value' }, ['—']);
  const metaEl = el('div', { class: 'chirps-context__meta' }, ['Loading 1991–2020 baseline…']);

  const card = el(
    'section',
    { class: 'control-section chirps-context', 'aria-label': 'CHIRPS rainfall context' },
    [
      el('div', { class: 'control-section__label' }, ['CHIRPS Rainfall Context']),
      valueEl,
      metaEl,
    ],
  );

  function render(): void {
    const { year, chirpsRows, chirpsBaselineYears, chirpsStatus } = controller.state;

    if (chirpsStatus === 'loading' || chirpsStatus === 'idle') {
      valueEl.textContent = '—';
      metaEl.textContent = 'Loading rainfall anomalies…';
      card.dataset.regime = 'neutral';
      return;
    }

    if (chirpsStatus === 'error') {
      valueEl.textContent = 'Unavailable';
      metaEl.textContent = 'Run the Earth Engine workflow to generate chirps.json';
      card.dataset.regime = 'neutral';
      return;
    }

    const row = chirpsRows.find((r) => r.year === year);
    if (!row) {
      valueEl.textContent = `${year}: N/A`;
      metaEl.textContent = 'Completed-year CHIRPS record not yet available';
      card.dataset.regime = 'neutral';
      return;
    }

    const sign = row.anomalyPct > 0 ? '+' : '';
    // Name the window: the figure is an October-March season total, and a bare
    // "mm" next to a year reads as a calendar-year total.
    const season = row.seasonLabel ?? `Oct ${row.year - 1} – Mar ${row.year}`;
    valueEl.textContent = `${row.rainfallMm.toFixed(0)} mm (${sign}${row.anomalyPct.toFixed(1)}%)`;
    // The preliminary marker is not decoration: a near-real-time season total
    // can be revised, and an unlabelled figure invites a conclusion that the
    // next engine run may contradict.
    const prelim = row.preliminary ? ' · preliminary, may be revised' : '';
    metaEl.textContent = `${row.regime} · ${season} · vs. ${chirpsBaselineYears[0]}–${chirpsBaselineYears[1]} same season (${row.climMm.toFixed(0)} mm)${prelim}`;
    card.dataset.preliminary = row.preliminary ? 'true' : 'false';
    card.dataset.regime = row.anomalyPct >= 5 ? 'wet' : row.anomalyPct <= -5 ? 'dry' : 'neutral';
  }

  controller.store.watch((s) => s.year, render);
  controller.store.watch((s) => s.chirpsRows, render);
  controller.store.watch((s) => s.chirpsBaselineYears, render);
  controller.store.watch((s) => s.chirpsStatus, render);
  controller.store.watch((s) => s.chirpsError, render);
  render();

  return card;
}
