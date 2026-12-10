/**
 * Trend extrapolation panel.
 *
 * The rainfall scenario slider is gone, with the model that used it. It let the
 * reader move a projection by dragging a control, which implied the chart knew
 * how rainfall drives recovery; it did not. Rainfall is shown as its own
 * regional series instead. CHIRPS is also no longer an option here: it is a
 * study-area context measurement, not a zone recovery trajectory, and
 * projecting it would be a weather forecast.
 */
import { forecastChart } from '../charts/forecast';
import { FORECAST_DISCLAIMER, type ForecastResult } from '../services/forecast';
import type { IndexName } from '../services/IndexService';
import type { AppController } from '../state/controller';
import { forecastViewModel, type ForecastParityRow } from '../state/selectors';
import { formatIndex } from '../utils/format';

export interface ForecastPanelHandle {
  el: HTMLElement;
  render(): void;
  destroy(): void;
}

const HORIZON_YEARS = [2030, 2032, 2035] as const;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** The parity cell for one reference, or the reason there isn't one. */
function parityCell(forecast: ForecastResult, which: 'baseline' | 'forest'): string {
  if (forecast.status !== 'ok') return '<span class="parity-na">—</span>';
  const results = forecast.parity[which];
  if (!results) return '<span class="parity-na">no reference</span>';
  return results
    .map((p) => `<div class="parity-line">${escapeHtml(p.label)}</div>`)
    .join('');
}

function statusCell(row: ForecastParityRow): string {
  if (row.status === 'ok') {
    return `<span class="parity-badge ok">${row.n} yrs fitted</span>`;
  }
  const label = row.status === 'insufficient-data'
    ? 'Insufficient data'
    : row.status === 'no-rehab-year'
      ? 'No rehab year'
      : 'Not applicable';
  return `<span class="parity-badge needs-action">${label}</span>`;
}

export function createForecastPanel(controller: AppController): ForecastPanelHandle {
  const el = document.createElement('section');
  el.id = 'forecastView';
  el.className = 'forecast-panel view-hidden';
  el.setAttribute('aria-label', 'Recovery trend extrapolation');

  /*
   * The way out, stated on the page.
   *
   * Opening the forecast hides the rail, the map and the analysis panel, so
   * the only things left were the header's Forecast button -- which still
   * reads "Forecast", not "close" -- and the Escape key, which is not
   * signposted anywhere. Readers got here and were stuck. The exit row is
   * the first thing in the panel and the first thing in its tab order.
   */
  el.innerHTML = `
    <div class="view-exit">
      <button type="button" class="view-exit-btn" data-fc="back">
        <span class="view-exit-arrow" aria-hidden="true">&#8592;</span>
        Back to the map
      </button>
      <h2 class="view-exit-title">Recovery trend extrapolation</h2>
    </div>

    <p class="forecast-disclaimer" data-fc="disclaimer">
      <strong>${FORECAST_DISCLAIMER}.</strong>
      A single straight line is fitted by least squares to each zone's good-quality
      years since rehabilitation began, and extended. It contains no growth model,
      no saturation ceiling and no rainfall response, so it will eventually predict
      values vegetation cannot reach. Bands are 95% prediction intervals from the
      regression itself.
    </p>

    <div class="forecast-controls">
      <label class="fc-control">
        <span>Index</span>
        <select data-fc="index">
          <option value="NDVI">NDVI (canopy vigour)</option>
          <option value="SAVI">SAVI (soil-adjusted cover)</option>
          <option value="LST">LST (surface temperature, °C)</option>
        </select>
      </label>

      <label class="fc-control">
        <span>Horizon</span>
        <select data-fc="horizon">
          <option value="2030">2030</option>
          <option value="2032">2032</option>
          <option value="2035" selected>2035</option>
        </select>
      </label>

      <label class="fc-control">
        <span>Focus series</span>
        <select data-fc="zone">
          <option value="__REHAB_MEAN__" selected>Rehabilitated dunes mean</option>
        </select>
      </label>
    </div>

    <div class="fc-kpis" data-fc="kpis"></div>
    <div class="fc-chart-host" data-fc="chart"></div>
    <p class="hint" data-fc="note"></p>

    <div class="fc-table-wrap">
      <table class="stats-table">
        <thead>
          <tr>
            <th>Zone</th>
            <th>Latest observed</th>
            <th data-fc="horizon-col">Projected 2035</th>
            <th>Trend</th>
            <th>vs. own pre-mining baseline</th>
            <th>vs. forest benchmark</th>
            <th>Fit</th>
          </tr>
        </thead>
        <tbody data-fc="tbody"></tbody>
      </table>
    </div>
  `;

  const indexEl = el.querySelector<HTMLSelectElement>('[data-fc="index"]')!;
  const horizonEl = el.querySelector<HTMLSelectElement>('[data-fc="horizon"]')!;
  const zoneEl = el.querySelector<HTMLSelectElement>('[data-fc="zone"]')!;
  const kpisEl = el.querySelector<HTMLElement>('[data-fc="kpis"]')!;
  const chartHost = el.querySelector<HTMLElement>('[data-fc="chart"]')!;
  const noteEl = el.querySelector<HTMLElement>('[data-fc="note"]')!;
  const horizonCol = el.querySelector<HTMLElement>('[data-fc="horizon-col"]')!;
  const tbody = el.querySelector<HTMLTableSectionElement>('[data-fc="tbody"]')!;

  function render(): void {
    const state = controller.state;
    if (state.index !== 'CHIRPS') indexEl.value = state.index;

    const horizonYear = Number(horizonEl.value);
    const vm = forecastViewModel(state, { horizonYear, focusZoneId: zoneEl.value });

    if (!vm) {
      kpisEl.innerHTML = '';
      chartHost.innerHTML = state.index === 'CHIRPS'
        ? '<p class="empty-note">Rainfall is shown as a regional context series and is not '
          + 'projected: extrapolating a rainfall anomaly would be a weather forecast.</p>'
        : '<p class="empty-note">Loading series data…</p>';
      noteEl.textContent = '';
      tbody.innerHTML = '';
      return;
    }

    HORIZON_YEARS.forEach((yr, i) => {
      const opt = horizonEl.options[i];
      if (!opt) return;
      const span = Math.max(0, yr - vm.lastHistYear);
      opt.textContent = `${yr} (${span} yr${span === 1 ? '' : 's'})`;
    });

    if (zoneEl.options.length <= 1 && vm.availableZones.length > 0) {
      for (const z of vm.availableZones) {
        const opt = document.createElement('option');
        opt.value = z.id;
        opt.textContent = z.name;
        zoneEl.appendChild(opt);
      }
    }
    if (zoneEl.value !== vm.focusZoneId) zoneEl.value = vm.focusZoneId;

    const fmt = (v: number | null) => (v === null ? '—' : formatIndex(v, vm.index));

    const focus = vm.forecast;
    const delta =
      vm.lastObserved !== null && vm.projectedHorizon !== null
        ? vm.projectedHorizon - vm.lastObserved
        : null;

    const baselineOfFocus = focus.parity.baseline?.[0]?.targetValue ?? null;

    kpisEl.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">${vm.lastHistYear} observed (${escapeHtml(vm.focusZoneName)})</div>
        <div class="kpi-value">${fmt(vm.lastObserved)}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Extrapolated ${horizonYear}</div>
        <div class="kpi-value">${focus.status === 'ok' ? fmt(vm.projectedHorizon) : '—'}</div>
        <div class="kpi-sub">${
          focus.status === 'ok' && delta !== null
            ? `${delta >= 0 ? '+' : ''}${formatIndex(delta, vm.index)} vs. ${vm.lastHistYear}`
            : escapeHtml(focus.note)
        }</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Forest benchmark</div>
        <div class="kpi-value">${fmt(vm.forestBenchmark)}</div>
        <div class="kpi-sub">Reference forests mean</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Trend</div>
        <div class="kpi-value">${
          focus.status === 'ok'
            ? `${focus.slope >= 0 ? '+' : ''}${formatIndex(focus.slope, vm.index)}/yr`
            : '—'
        }</div>
        <div class="kpi-sub">${
          focus.status === 'ok'
            ? `R² ${focus.rSquared.toFixed(2)} · p ${focus.slopeP < 0.001 ? '< 0.001' : focus.slopeP.toFixed(3)} · n ${focus.n}`
            : `Needs ${vm.minYears} good-quality years`
        }</div>
      </div>
    `;

    const width = Math.max(320, chartHost.clientWidth || 680);
    if (focus.status === 'ok') {
      chartHost.replaceChildren(
        forecastChart({
          index: vm.index,
          zoneName: vm.focusZoneName,
          observed: vm.observed,
          points: focus.points,
          forestBenchmark: vm.forestBenchmark,
          baseline: baselineOfFocus,
          width,
        }),
      );
    } else {
      chartHost.innerHTML = `<p class="empty-note">${escapeHtml(focus.note)}</p>`;
    }
    noteEl.textContent = focus.status === 'ok' ? focus.note : '';

    horizonCol.textContent = `Projected ${horizonYear}`;
    tbody.innerHTML = vm.parityRows
      .map((row) => {
        const rate = row.status === 'ok'
          ? `${row.annualRate >= 0 ? '+' : ''}${formatIndex(row.annualRate, vm.index)}/yr`
          : '—';
        return `
          <tr class="${row.isCohort ? 'is-cohort-row' : ''}">
            <td><strong>${escapeHtml(row.zoneName)}</strong></td>
            <td>${fmt(row.lastObserved)}</td>
            <td><strong>${row.status === 'ok' ? fmt(row.projectedHorizon) : '—'}</strong></td>
            <td>${rate}</td>
            <td>${parityCell(row.forecast, 'baseline')}</td>
            <td>${parityCell(row.forecast, 'forest')}</td>
            <td>${statusCell(row)}</td>
          </tr>
        `;
      })
      .join('');
  }

  const renderIfVisible = (): void => {
    if (!el.classList.contains('view-hidden')) render();
  };

  indexEl.addEventListener('change', () => {
    controller.setIndex(indexEl.value as IndexName);
  });
  horizonEl.addEventListener('change', render);
  zoneEl.addEventListener('change', render);

  const unsubs = [
    controller.store.watch((s) => s.index, renderIfVisible),
    controller.store.watch((s) => s.seriesRows, renderIfVisible),
    controller.store.watch((s) => s.years, renderIfVisible),
    controller.store.watch((s) => s.zoneFeatures, renderIfVisible),
    controller.store.watch((s) => s.meta, renderIfVisible),
  ];

  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(renderIfVisible) : null;
  ro?.observe(chartHost);

  return {
    el,
    render,
    destroy: () => {
      ro?.disconnect();
      for (const unsub of unsubs) unsub();
    },
  };
}
