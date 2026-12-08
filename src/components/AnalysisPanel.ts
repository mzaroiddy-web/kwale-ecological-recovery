/**
 * Analysis panel: three tabs over one state store.
 *
 * Tabs follow the ARIA tabs pattern: arrow keys move between tabs, only the
 * selected tab is in the tab order, and the inactive panels are hidden rather
 * than removed so Observable Plot does not re-render invisible figures.
 */

import type { AppController } from '../state/controller';
import type { TabId } from '../state/appState';
import { el } from '../ui/dom';
import { DataTab } from './DataTab';
import { PatternsTab } from './PatternsTab';
import { RecoveryTab } from './RecoveryTab';
import { TrendsTab } from './TrendsTab';

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'trends', label: 'Trends' },
  { id: 'patterns', label: 'Patterns' },
  { id: 'recovery', label: 'Recovery' },
  { id: 'data', label: 'Data' },
];

export function AnalysisPanel(controller: AppController): HTMLElement {
  const tabs = TrendsRecoveryData(controller);

  const buttons = TABS.map(({ id, label }) =>
    el('button', {
      type: 'button',
      role: 'tab',
      id: `tab-${id}`,
      'aria-controls': `panel-${id}`,
      'aria-selected': String(controller.state.tab === id),
      text: label,
    }),
  );

  const tablist = el(
    'div',
    { class: 'panel-tabs', role: 'tablist', 'aria-label': 'Analysis views', 'data-tour': 'tabs' },
    buttons,
  );

  const body = el(
    'div',
    { class: 'panel-body' },
    TABS.map(({ id }) =>
      el(
        'div',
        {
          role: 'tabpanel',
          id: `panel-${id}`,
          'aria-labelledby': `tab-${id}`,
          tabindex: '0',
        },
        [tabs[id].element],
      ),
    ),
  );

  const panels = [...body.children] as HTMLElement[];

  const panel = el('section', { class: 'analysis-panel', 'aria-label': 'Analysis' }, [
    tablist,
    body,
  ]);

  const sync = () => {
    const active = controller.state.tab;
    for (const [i, { id }] of TABS.entries()) {
      const isActive = id === active;
      buttons[i].setAttribute('aria-selected', String(isActive));
      buttons[i].tabIndex = isActive ? 0 : -1;
      panels[i].hidden = !isActive;
    }
    // Render only when the panel itself is visible: a hidden container measures zero width.
    if (!panel.classList.contains('view-hidden')) {
      tabs[active].render();
    }
  };

  for (const [i, button] of buttons.entries()) {
    button.addEventListener('click', () => controller.setTab(TABS[i].id));
    button.addEventListener('keydown', (event) => {
      const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
      if (!keys.includes(event.key)) return;
      event.preventDefault();
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? TABS.length - 1
            : (i + (event.key === 'ArrowRight' ? 1 : -1) + TABS.length) % TABS.length;
      controller.setTab(TABS[next].id);
      buttons[next].focus();
    });
  }

  // Anything that changes the numbers redraws the active tab.
  controller.store.watch((s) => s.tab, sync);
  controller.store.watch((s) => s.index, sync);
  controller.store.watch((s) => s.year, sync);
  controller.store.watch((s) => s.seriesRows, sync);
  controller.store.watch((s) => s.seriesStatus, sync);
  controller.store.watch((s) => s.chirpsRows, sync);
  controller.store.watch((s) => s.chirpsStatus, sync);
  controller.store.watch((s) => s.meta, sync);
  controller.store.watch((s) => s.selectedZoneId, sync);
  controller.store.watch((s) => s.zoneFeatures, sync);
  controller.store.watch((s) => s.scenes, sync);
  // Legend toggles and line highlighting live in the store, so the panel has
  // to redraw for them too.
  controller.store.watch((s) => s.hiddenZoneIds, sync);
  controller.store.watch((s) => s.hoveredZoneId, sync);
  // The period filter changes every figure in the panel.
  controller.store.watch((s) => s.period, sync);
  controller.store.watch((s) => s.changeRows, sync);
  controller.store.watch((s) => s.changeStatsStatus, sync);
  controller.store.watch((s) => s.changeInterval, sync);
  controller.store.watch((s) => s.changeSurface, sync);

  // Figures are measured from their container, so re-render on resize.
  let resizeTimer: number | undefined;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      if (!panel.classList.contains('view-hidden')) {
        tabs[controller.state.tab].render();
      }
    }, 150);
  });

  sync();

  // Before the panel is attached, its container measures zero, so the figures
  // would be drawn at the fallback width. Redraw once the layout exists.
  requestAnimationFrame(() => {
    if (!panel.classList.contains('view-hidden')) {
      tabs[controller.state.tab].render();
    }
  });

  return panel;
}

function TrendsRecoveryData(controller: AppController): Record<
  TabId,
  { element: HTMLElement; render: () => void }
> {
  return {
    trends: TrendsTab(controller),
    patterns: PatternsTab(controller),
    recovery: RecoveryTab(controller),
    data: DataTab(controller),
  };
}
