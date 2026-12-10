/**
 * Full-page dashboard: a KPI row, charts, and a written reading of them.
 *
 * It owns no arithmetic. Every number comes from src/content/dashboards.ts,
 * which is pure and tested, and every chart is the same one the map page
 * draws, so a dashboard cannot quietly tell a different story from the tab it
 * was opened from.
 *
 * The change dashboard is the one that earns its place rather than restating
 * the Patterns tab: that tab shows one epoch interval at a time, chosen by the
 * map, so comparing 2000-2005 against 2020-2025 meant clicking back and forth
 * and holding six numbers in your head. Here the intervals are a toggle and
 * the reading is rewritten under each one.
 */

import { rainfallContextChart } from '../charts/rainfall';
import { epochChangeChart, matrixChart } from '../charts/matrix';
import { trendsChart } from '../charts/trends';
import {
  changeDashboardModel,
  chirpsDashboardModel,
  dashboardIndex,
  DASHBOARD_IDS,
  DASHBOARD_LABEL,
  indexDashboardModel,
  isIndexDashboard,
  type DashboardId,
  type DashboardModel,
  type Kpi,
} from '../content/dashboards';
import { changeIntervals } from '../services/change';
import type { ChangeInterval } from '../services/IndexService';
import type { AppController } from '../state/controller';
import { dashboardHash } from '../state/router';
import {
  changeIsInverted,
  changeTableRows,
  matrixCells,
  periodYears,
  referenceBand,
  slopeTable,
  trendSeries,
} from '../state/selectors';
import { el, replace } from '../ui/dom';

export interface DashboardViewHandle {
  element: HTMLElement;
  show(id: DashboardId): void;
  render(): void;
}

/** Fallback diverging ends, matching the Patterns tab's. */
const FALLBACK_VEG = { improve: '#276419', decline: '#8C510A' };
const FALLBACK_LST = { improve: '#2166AC', decline: '#B2182B' };

function kpiCard(kpi: Kpi): HTMLElement {
  return el('div', { class: `kpi kpi--${kpi.tone}` }, [
    el('span', { class: 'kpi-label', text: kpi.label }),
    el('strong', { class: 'kpi-value', text: kpi.value }),
    el('span', { class: 'kpi-detail', text: kpi.detail }),
  ]);
}

export function createDashboardView(
  controller: AppController,
  onExit: () => void,
): DashboardViewHandle {
  let current: DashboardId = 'ndvi';

  const exitButton = el('button', {
    type: 'button',
    class: 'view-exit-btn',
    'data-dash': 'back',
  }, [
    el('span', { class: 'view-exit-arrow', 'aria-hidden': 'true', text: '←' }),
    document.createTextNode(' Back to the map'),
  ]);
  exitButton.addEventListener('click', onExit);

  const title = el('h2', { class: 'view-exit-title' });
  const subtitle = el('p', { class: 'dash-subtitle' });

  // ---- the dashboard switcher ------------------------------------------
  const tabs = DASHBOARD_IDS.map((id) => {
    const link = el('a', {
      class: 'dash-tab',
      href: dashboardHash(id),
      'data-dash-tab': id,
      text: DASHBOARD_LABEL[id].split(' — ')[0],
    });
    link.title = DASHBOARD_LABEL[id];
    return link;
  });
  const tabRow = el('nav', { class: 'dash-tabs', 'aria-label': 'Dashboards' }, tabs);

  const kpiRow = el('div', { class: 'kpi-row' });
  const intervalRow = el('div', { class: 'dash-intervals' });
  const chartsHost = el('div', { class: 'dash-charts' });
  const insight = el('p', { class: 'dash-insight' });

  const element = el('section', {
    id: 'dashboardView',
    class: 'dash-panel view-hidden',
    'aria-label': 'Dashboard',
  }, [
    el('div', { class: 'view-exit' }, [exitButton, title]),
    tabRow,
    subtitle,
    intervalRow,
    kpiRow,
    chartsHost,
    el('div', { class: 'dash-reading' }, [
      el('h3', { class: 'dash-reading-head', text: 'What this shows' }),
      insight,
    ]),
  ]);

  /** Charts are measured, so they must be drawn after the host has a width. */
  const chartWidth = (): number =>
    Math.max(320, Math.min(1180, chartsHost.clientWidth || element.clientWidth || 900));

  function figure(caption: string, node: Node | null, empty: string): HTMLElement {
    return el('figure', { class: 'dash-figure' }, [
      node ?? el('p', { class: 'empty-state', text: empty }),
      el('figcaption', { class: 'figure-caption', text: caption }),
    ]);
  }

  function renderIntervals(): ChangeInterval | null {
    const state = controller.state;
    if (current !== 'change') {
      replace(intervalRow, []);
      return null;
    }
    const index = dashboardIndex('change', state.index);
    const available = changeIntervals(state.meta?.change, index);
    const selected = state.changeInterval;

    /*
     * The change dashboard needs its own index picker. It reads whichever
     * index the map was last on, which is right -- the two should agree --
     * but arriving here from the CHIRPS dashboard or a shared link left the
     * reader looking at degrees Celsius with no way to ask for NDVI without
     * going back to the map first.
     */
    const indexButtons = (['NDVI', 'SAVI', 'LST'] as const).map((id) => {
      const isCurrent = index === id;
      const button = el('button', {
        type: 'button',
        class: isCurrent ? 'is-active' : '',
        'aria-pressed': String(isCurrent),
        'data-change-index': id,
        text: id,
      });
      button.addEventListener('click', () => {
        controller.setIndex(id);
        render();
      });
      return button;
    });

    const buttons = available.map((interval) => {
      const isCurrent =
        selected?.from === interval.from && selected?.to === interval.to;
      const button = el('button', {
        type: 'button',
        class: isCurrent ? 'is-active' : '',
        'aria-pressed': String(isCurrent),
        'data-interval': `${interval.from}-${interval.to}`,
        text: `${interval.from}–${interval.to}`,
      });
      button.addEventListener('click', () => {
        controller.setChangeInterval(interval);
        render();
      });
      return button;
    });

    replace(intervalRow, [
      el('span', { class: 'label', text: 'Parameter' }),
      el('div', { class: 'segmented dash-interval-set', role: 'group', 'aria-label': 'Change parameter' }, indexButtons),
      el('span', { class: 'label', text: 'Interval' }),
      el('div', { class: 'segmented dash-interval-set', role: 'group', 'aria-label': 'Change interval' }, buttons),
    ]);
    return selected;
  }

  function modelFor(): DashboardModel {
    const state = controller.state;
    if (current === 'chirps') {
      return chirpsDashboardModel({
        rows: state.chirpsRows,
        period: [state.period[0], state.period[1]],
        baselineYears: state.chirpsBaselineYears,
      });
    }
    if (current === 'change') {
      return changeDashboardModel({
        index: dashboardIndex('change', state.index),
        interval: state.changeInterval,
        rows: changeTableRows(state),
        inverted: changeIsInverted(state),
      });
    }
    return indexDashboardModel({
      index: dashboardIndex(current, state.index),
      points: trendSeries(state),
      slopes: slopeTable(state),
      years: periodYears(state),
    });
  }

  function renderCharts(): void {
    const state = controller.state;
    const width = chartWidth();

    if (current === 'chirps') {
      replace(chartsHost, [
        figure(
          `Seasonal rainfall anomaly against the ${state.chirpsBaselineYears[0]}–${state.chirpsBaselineYears[1]} normal, `
            + `Oct–Mar, ${state.period[0]}–${state.period[1]}.`,
          rainfallContextChart({ rows: state.chirpsRows, period: [state.period[0], state.period[1]], width }),
          'No CHIRPS seasons in the period shown.',
        ),
      ]);
      return;
    }

    const index = dashboardIndex(current, state.index);
    const inverted = changeIsInverted(state);
    const palette = state.meta?.change?.palettes?.[index];
    const fallback = inverted ? FALLBACK_LST : FALLBACK_VEG;

    if (current === 'change') {
      const interval = state.changeInterval;
      replace(chartsHost, [
        figure(
          interval
            ? `Mean change in ${index} per zone between the ${interval.from} and ${interval.to} `
              + 'composites, with the share of each zone that improved.'
            : `Mean change in ${index} per zone.`,
          interval
            ? epochChangeChart({
                index,
                rows: changeTableRows(state),
                interval,
                // Class 4 is always the best class and 0 the worst, whichever
                // way the index runs, so the palette's ends are the right two.
                improveColor: palette?.[4] ?? fallback.improve,
                declineColor: palette?.[0] ?? fallback.decline,
                inverted,
                emphasis: state.selectedZoneId,
                width,
              })
            : null,
          'No change rows for this interval.',
        ),
      ]);
      return;
    }

    replace(chartsHost, [
      figure(
        `Mean ${index} per zone per season, ${state.period[0]}–${state.period[1]}.`,
        trendsChart({
          index,
          points: trendSeries(state),
          band: referenceBand(state),
          selectedYear: state.year,
          selectedZoneId: state.selectedZoneId,
          width,
          ringLowQuality: true,
        }),
        'No series loaded yet.',
      ),
      figure(
        `Every zone-year in view, shaded on the map's own ${index} scale.`,
        matrixChart({
          index,
          cells: matrixCells(state),
          emphasis: state.selectedZoneId,
          selectedYear: state.year,
          width,
        }),
        'No zone-years in view.',
      ),
    ]);
  }

  function render(): void {
    if (element.classList.contains('view-hidden')) return;
    renderIntervals();
    const model = modelFor();
    title.textContent = model.title;
    subtitle.textContent = model.subtitle;
    replace(kpiRow, model.kpis.map(kpiCard));
    insight.textContent = model.insight;
    renderCharts();

    for (const tab of tabs) {
      const isCurrent = tab.dataset.dashTab === current;
      tab.classList.toggle('is-active', isCurrent);
      if (isCurrent) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
  }

  function show(id: DashboardId): void {
    current = id;
    // The change dashboard needs an interval; the map may never have been put
    // into change mode, in which case there is none yet.
    if (id === 'change' && controller.state.changeInterval === null) {
      const index = dashboardIndex('change', controller.state.index);
      const available = changeIntervals(controller.state.meta?.change, index);
      if (available.length) controller.setChangeInterval(available[available.length - 1]);
    }
    if (isIndexDashboard(id)) {
      controller.setIndex(dashboardIndex(id, controller.state.index));
    }
    render();
  }

  // Redraw when the data the dashboard reads lands or changes underneath it.
  controller.store.watch((s) => s.seriesRows, render);
  controller.store.watch((s) => s.changeRows, render);
  controller.store.watch((s) => s.chirpsRows, render);
  controller.store.watch((s) => s.period, render);
  window.addEventListener('resize', () => render());

  return { element, show, render };
}
