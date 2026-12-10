/**
 * Header: title, subtitle with the analysis period, data-source tag, the
 * SAMPLE DATA badge while the mock service is active, and the action buttons.
 */

import { YEAR_END, YEAR_START, seasonWindowLabel } from '../config/app';
import type { MetaResponse } from '../services/IndexService';
import type { AppController } from '../state/controller';
import { GUIDE_BUTTON_LABEL } from '../content/onboarding';
import { OPEN_GUIDE_EVENT } from './Onboarding';
import { OPEN_REPORT_EVENT } from './ReportBuilder';
import { DASHBOARD_IDS, DASHBOARD_LABEL } from '../content/dashboards';
import { dashboardHash } from '../state/router';
import { el } from '../ui/dom';

export const OPEN_FORECAST_EVENT = 'kwale:open-forecast';

export function Header(controller: AppController): HTMLElement {
  const state = controller.state;

  const methodsButton = el('button', {
    type: 'button',
    'aria-expanded': 'false',
    'aria-controls': 'methods-drawer',
    'data-tour': 'methods',
    text: 'Methods',
  });
  methodsButton.addEventListener('click', () => controller.toggleMethods());

  /*
   * Dashboards are links, not buttons, because they are addressable: each one
   * has a hash, so it can be bookmarked, shared and opened in a new tab, and
   * the browser's own Back button returns to the map. A button would throw
   * all of that away for no gain.
   */
  const dashboardLinks = DASHBOARD_IDS.map((id) => {
    const link = el('a', {
      class: 'header-dash-link',
      href: dashboardHash(id),
      'data-dash-link': id,
      text: DASHBOARD_LABEL[id].split(' — ')[0],
    });
    link.title = `${DASHBOARD_LABEL[id]} dashboard`;
    return link;
  });
  const dashboardNav = el(
    'nav',
    { class: 'header-dash', 'data-tour': 'dashboards', 'aria-label': 'Dashboards' },
    [el('span', { class: 'header-dash-label', text: 'Dashboards' }), ...dashboardLinks],
  );

  const forecastButton = el('button', {
    type: 'button',
    'data-tour': 'forecast',
    'aria-pressed': 'false',
    text: 'Forecast',
    title: 'Toggle 2027–2035 ecological recovery forecast & climate scenarios',
  });
  forecastButton.addEventListener('click', () => {
    window.dispatchEvent(
      new CustomEvent(OPEN_FORECAST_EVENT, { detail: { trigger: forecastButton } }),
    );
  });

  const reportButton = el('button', {
    type: 'button',
    'data-tour': 'report',
    text: 'Report',
    title: 'Build a printable recovery report',
  });
  reportButton.addEventListener('click', () => {
    window.dispatchEvent(
      new CustomEvent(OPEN_REPORT_EVENT, { detail: { trigger: reportButton } }),
    );
  });

  const guideButton = el('button', {
    type: 'button',
    'data-tour': 'guide',
    text: GUIDE_BUTTON_LABEL,
    title: 'What this app shows, and a short guided tour',
  });
  guideButton.addEventListener('click', () => {
    window.dispatchEvent(new CustomEvent(OPEN_GUIDE_EVENT, { detail: { trigger: guideButton } }));
  });

  const sourceTag = el('span', {
    class: 'tag',
    text: state.sourceLabel,
    title: 'Where the index statistics come from',
  });

  const updated = el('span', {
    class: 'tag',
    title: 'When the Earth Engine workflow last refreshed the data',
  });
  updated.hidden = true;

  const badge = el('span', {
    class: 'badge-sample',
    text: 'Sample data',
    title: 'Synthetic values from the mock service: not measurements',
  });
  badge.hidden = !state.isSample;

  const subtitle = el('p', { class: 'header-subtitle' });

  const setSubtitle = () => {
    const years = controller.state.years;
    const first = years[0] ?? YEAR_START;
    const last = years[years.length - 1] ?? YEAR_END;
    subtitle.textContent =
      `NDVI, SAVI & LST (Landsat) + CHIRPS, ${first}–${last} · dry season (${seasonWindowLabel()})`;
  };
  setSubtitle();

  const syncMeta = (meta: MetaResponse | null) => {
    const stamp = meta?.generatedAt;
    if (!stamp) {
      updated.hidden = true;
      return;
    }
    const when = new Date(stamp);
    updated.hidden = false;
    updated.textContent = `Last updated ${Number.isNaN(when.getTime()) ? stamp : when.toISOString().slice(0, 10)}`;
    updated.title = `Earth Engine run of ${stamp}`;
  };
  syncMeta(state.meta);

  const header = el('header', { class: 'app-header' }, [
    el('div', { class: 'header-inner' }, [
      el('div', {}, [
        el('h1', { class: 'header-title', text: 'Kwale Ecological Recovery' }),
        subtitle,
      ]),
      el('div', { class: 'header-meta' }, [
        badge,
        sourceTag,
        updated,
        dashboardNav,
        forecastButton,
        reportButton,
        guideButton,
        methodsButton,
      ]),
    ]),
  ]);

  controller.store.watch((s) => s.years, setSubtitle);

  controller.store.watch(
    (s) => s.methodsOpen,
    (open) => methodsButton.setAttribute('aria-expanded', String(open)),
  );

  controller.store.watch(
    (s) => s.sourceLabel,
    (label) => {
      sourceTag.textContent = label;
    },
  );

  controller.store.watch(
    (s) => s.isSample,
    (isSample) => {
      badge.hidden = !isSample;
    },
  );

  controller.store.watch((s) => s.meta, syncMeta);

  return header;
}
