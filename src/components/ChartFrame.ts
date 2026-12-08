/**
 * A chart in the analysis panel: a static preview that opens the interactive
 * version when clicked.
 *
 * All interaction lives in ChartModal: crosshair, tooltip, click-to-select-a-year,
 * legend toggles, keyboard, zoom and the downloads.
 */

import type { AppController } from '../state/controller';
import type { ChartRenderOptions, ChartSpec } from '../charts/chartSpec';
import { el, replace } from '../ui/dom';
import { openChartModal } from './ChartModal';

/** Wording for the button that opens the interactive view; edit here. */
const ENLARGE_LABEL = 'View larger graph';

export interface ChartFrameHandle {
  element: HTMLElement;
  render(): void;
}

export function createChartFrame(
  controller: AppController,
  spec: ChartSpec,
): ChartFrameHandle {
  const legend = el('div', { class: 'plot-legend' });
  const captionEl = el('figcaption', { class: 'figure-caption' });
  const summaryEl = el('p', { class: 'figure-summary' });

  const enlargeButton = el('button', {
    type: 'button',
    class: 'chart-enlarge',
    'aria-label': `${ENLARGE_LABEL}: ${spec.title}`,
    title: 'Opens tooltips, zoom and downloads',
  });
  enlargeButton.append(
    el('span', { class: 'chart-enlarge-icon', 'aria-hidden': 'true', text: '⤢' }),
    ENLARGE_LABEL,
  );

  const plotHost = el('div', {
    class: 'figure-plot chart-static',
    role: 'button',
    tabindex: '0',
    'aria-label': `${spec.title}. Open the enlarged, interactive view.`,
  });

  function open(): void {
    openChartModal(controller, spec, enlargeButton);
  }

  const enlargeLink = el('button', {
    type: 'button',
    class: 'chart-enlarge-link',
    text: `${ENLARGE_LABEL} for tooltips, zoom and downloads`,
  });
  enlargeLink.addEventListener('click', (event) => {
    event.stopPropagation();
    open();
  });

  plotHost.addEventListener('click', open);
  plotHost.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open();
    }
  });
  enlargeButton.addEventListener('click', (event) => {
    event.stopPropagation();
    open();
  });

  function options(): ChartRenderOptions {
    const state = controller.state;
    return {
      width: Math.max(260, plotHost.clientWidth || 360),
      hidden: state.hiddenZoneIds,
      emphasis: state.selectedZoneId,
      // The period filter applies to every chart in the panel. The enlarged
      // view can zoom further inside it, but never outside it.
      yearRange: state.period,
      lowQualityMode: 'ring',
      index: state.index,
      selectedYear: state.year,
    };
  }

  /** A plain key, not switches: toggling belongs to the enlarged view. */
  function renderLegend(opts: ChartRenderOptions): void {
    const all = spec.series({ ...opts, hidden: new Set<string>() });
    if (all.length === 0) {
      replace(legend, [
        el('span', {
          class: 'key',
          text: opts.index === 'CHIRPS' ? 'No rainfall records' : 'No zones drawn',
        }),
      ]);
      return;
    }

    replace(
      legend,
      all.map((series) => {
        const hidden = opts.hidden.has(series.zoneId);
        const key = el('span', {
          class: `key${hidden ? ' is-off' : ''}`,
          title: hidden ? 'Hidden in the enlarged view' : undefined,
        });
        const label =
          opts.index === 'CHIRPS' ? series.label : `${series.label} (${series.type})`;
        key.append(
          el('span', {
            class: 'swatch-inline',
            style: `background:${hidden ? 'transparent' : series.color};border-color:${series.color}`,
          }),
          label,
        );
        return key;
      }),
    );
  }

  function render(): void {
    const opts = options();
    renderLegend(opts);

    const plot = spec.render(opts);
    if (!plot) {
      replace(plotHost, [el('p', { class: 'empty-state', text: spec.emptyMessage(opts) })]);
      captionEl.textContent = '';
      summaryEl.textContent = '';
      return;
    }

    replace(plotHost, [plot]);
    replace(captionEl, [
      el('b', { text: `${spec.figureNumber} ` }),
      spec.caption(opts),
    ]);
    summaryEl.textContent = spec.summary(opts);
  }

  const element = el('figure', { class: 'figure chart-figure' }, [
    el('div', { class: 'chart-head' }, [legend, enlargeButton]),
    plotHost,
    el('div', { class: 'chart-foot' }, [enlargeLink]),
    captionEl,
    summaryEl,
  ]);

  return { element, render };
}
