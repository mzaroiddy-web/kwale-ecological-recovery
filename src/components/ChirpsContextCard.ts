/**
 * Displays the active year's CHIRPS rainfall total, anomaly (%), and regime
 * so vegetation (NDVI/SAVI) and thermal (LST) shifts can be read in climate context.
 */

import { missingSeasonText, rainfallCardText } from '../content/rainfall';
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
    const chirpsMeta = controller.state.meta?.chirps;
    const text = row
      ? rainfallCardText(row, chirpsBaselineYears)
      : missingSeasonText(year, chirpsMeta?.latestCoveredDate, chirpsMeta?.version);

    valueEl.textContent = text.value;
    metaEl.textContent = text.meta;
    card.dataset.preliminary = String(text.preliminary);
    card.dataset.regime = text.regime;
  }

  controller.store.watch((s) => s.year, render);
  controller.store.watch((s) => s.chirpsRows, render);
  controller.store.watch((s) => s.chirpsBaselineYears, render);
  controller.store.watch((s) => s.chirpsStatus, render);
  controller.store.watch((s) => s.chirpsError, render);
  controller.store.watch((s) => s.meta, render);
  render();

  return card;
}
