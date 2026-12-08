/**
 * "Patterns" tab: the three comparisons the written report is built on, plus
 * the change table for whichever interval the map is showing.
 *
 *  Fig. 4  the rehabilitated dunes against forest and against the open pit
 *  Fig. 5  every zone-year in the period as one tile
 *  Fig. 6  net change per zone across the period
 *  Table   per-zone change for the selected epoch interval
 *
 * All four follow the period filter. The table follows the map's interval
 * instead, because it is a statement about two epochs rather than about a
 * window of years.
 */

import { cohortChart } from '../charts/cohort';
import { matrixChart, netChangeChart } from '../charts/matrix';
import { seasonWindowLabel } from '../config/app';
import { ZONE_TYPE_LABEL } from '../config/zones';
import type { AppController } from '../state/controller';
import {
  changeEpochWindows,
  changeIsInverted,
  changeTableRows,
  cohortSeries,
  matrixCells,
  netChangeRows,
  periodYears,
  type ChangeTableRow,
} from '../state/selectors';
import { el, replace, swatch } from '../ui/dom';
import { formatIndex, formatPercent, MISSING } from '../utils/format';
import { createFigure } from './figure';

/** Fallback diverging ends, used only if meta.change carries no palette. */
const FALLBACK_VEG = { improve: '#276419', decline: '#8C510A' };
const FALLBACK_LST = { improve: '#2166AC', decline: '#B2182B' };

function formatDelta(value: number | null, index: string): string {
  if (value === null || !Number.isFinite(value)) return MISSING;
  const sign = value > 0 ? '+' : '';
  return index === 'LST' ? `${sign}${value.toFixed(2)} °C` : `${sign}${value.toFixed(3)}`;
}

export function PatternsTab(controller: AppController): {
  element: HTMLElement;
  render: () => void;
} {
  const periodLabel = (): string => {
    const [lo, hi] = controller.state.period;
    return `${lo}–${hi}`;
  };

  // ---- Fig. 4: cohort comparison ---------------------------------------
  const cohortFigure = createFigure({
    plot: (width) =>
      cohortChart({
        index: controller.state.index,
        points: cohortSeries(controller.state),
        selectedYear: controller.state.year,
        width,
      }),
    caption: () => ({
      number: 'Fig. 4.',
      text:
        `Mean ${controller.state.index} for the rehabilitated dunes, the reference forests and `
        + `the active mine pit, dry season (${seasonWindowLabel()}), ${periodLabel()}. `
        + 'Each line is the unweighted mean of its group’s zones, so every block counts '
        + 'once regardless of area; the band is the spread across the group’s own zones, '
        + 'not a confidence interval. The pit is drawn dashed: it is a contrast, not a '
        + 'zone under rehabilitation. Ringed points include a year flagged low quality.',
    }),
    summary: () => cohortSummary(controller),
    emptyMessage: () =>
      controller.state.index === 'CHIRPS'
        ? 'Rainfall is a single regional series, so there is nothing to compare between zones.'
        : 'No zone has a published value in this period.',
  });

  // ---- Fig. 5: zone x year matrix --------------------------------------
  const matrixFigure = createFigure({
    plot: (width) =>
      matrixChart({
        index: controller.state.index,
        cells: matrixCells(controller.state),
        emphasis: controller.state.selectedZoneId,
        selectedYear: controller.state.year,
        width,
      }),
    caption: () => ({
      number: 'Fig. 5.',
      text:
        `Mean ${controller.state.index} for every zone and year in ${periodLabel()}, one tile `
        + 'per zone-year, on the same colour ramp and domain as the map. Grey tiles have no '
        + 'published value, either because nothing was measured or because the engine withheld '
        + 'a mean computed from too few valid pixels; hover a tile to see which. A dot marks a '
        + 'year with under 70 % valid pixels. The vertical rule is the selected year.',
    }),
    summary: () => matrixSummary(controller),
    emptyMessage: () =>
      controller.state.index === 'CHIRPS'
        ? 'Rainfall is a single regional series, so there is no zone-by-year matrix.'
        : 'No zones are drawn, so there is no matrix to show.',
  });

  // ---- Fig. 6: net change ----------------------------------------------
  const netFigure = createFigure({
    plot: (width) => {
      const state = controller.state;
      const inverted = changeIsInverted(state);
      const palette = state.meta?.change?.palettes?.[state.index];
      const fallback = inverted ? FALLBACK_LST : FALLBACK_VEG;
      return netChangeChart({
        index: state.index,
        rows: netChangeRows(state),
        // Class 4 is always the best class and 0 the worst, whichever way the
        // index runs, so the palette's ends are the right two colours here.
        improveColor: palette?.[4] ?? fallback.improve,
        declineColor: palette?.[0] ?? fallback.decline,
        inverted,
        emphasis: state.selectedZoneId,
        width,
      });
    },
    caption: () => {
      const inverted = changeIsInverted(controller.state);
      return {
        number: 'Fig. 6.',
        text:
          `Net change in ${controller.state.index} per zone across ${periodLabel()}: the last `
          + 'good-quality year minus the first, with both years printed beside each bar. '
          + `Bars are coloured by direction, ${inverted ? 'cooling' : 'an increase'} counting as `
          + 'improvement. This is the difference between two endpoints, not a fitted rate; the '
          + 'Recovery tab’s Sen’s slope table is where a rate belongs. † marks a '
          + 'zone with no two good-quality years, where flagged years were used instead.',
      };
    },
    summary: () => netSummary(controller),
    emptyMessage: () =>
      controller.state.index === 'CHIRPS'
        ? 'Rainfall is a single regional series, so there is no per-zone net change.'
        : 'No zone has two years with a published value in this period.',
  });

  // ---- change table ----------------------------------------------------
  const tableHost = el('div', { class: 'table-scroll' });
  const tableSection = el('div', { class: 'figure' }, [
    el('span', { class: 'label', text: 'Change between epochs, by zone' }),
    tableHost,
  ]);

  const renderTable = () => {
    const state = controller.state;
    const interval = state.changeInterval;

    if (state.index === 'CHIRPS') {
      replace(tableHost, [
        el('p', {
          class: 'empty-state',
          text: 'Rainfall has no change layer: it is one regional series, not a map surface.',
        }),
      ]);
      return;
    }
    if (state.changeStatsStatus === 'loading') {
      replace(tableHost, [el('p', { class: 'empty-state', text: 'Loading the change table…' })]);
      return;
    }
    if (!interval) {
      replace(tableHost, [
        el('p', {
          class: 'empty-state',
          text:
            'No change layers have been generated yet. Run the engine in full mode to build '
            + 'them, then switch the map to Change.',
        }),
      ]);
      return;
    }

    const rows = changeTableRows(state);
    if (rows.length === 0) {
      replace(tableHost, [
        el('p', {
          class: 'empty-state',
          text: `No change statistics for ${state.index} ${interval.from}–${interval.to} yet.`,
        }),
      ]);
      return;
    }
    replace(tableHost, [changeTableElement(controller, rows)]);
  };

  const render = () => {
    const isChirps = controller.state.index === 'CHIRPS';
    cohortFigure.render();
    matrixFigure.render();
    netFigure.element.hidden = isChirps;
    if (!isChirps) netFigure.render();
    renderTable();
  };

  const element = el('div', { class: 'tab-panel' }, [
    cohortFigure.element,
    matrixFigure.element,
    netFigure.element,
    tableSection,
  ]);

  return { element, render };
}

function changeTableElement(
  controller: AppController,
  rows: ChangeTableRow[],
): HTMLElement {
  const state = controller.state;
  const interval = state.changeInterval!;
  const windows = changeEpochWindows(state);
  const inverted = changeIsInverted(state);

  const windowText = (epoch: number): string => {
    const years = windows[String(epoch)];
    if (!years?.length) return String(epoch);
    return years.length === 1 ? String(years[0]) : `${years[0]}–${years[years.length - 1]}`;
  };

  const body = el('tbody');
  for (const row of rows) {
    const tr = el('tr', {
      class: state.selectedZoneId === row.zoneId ? 'is-selected' : '',
    });
    tr.append(
      el('td', {}, [
        swatch(row.color),
        row.zoneName,
        row.type === 'mined'
          ? null
          : el('span', { class: 'hint', text: ` ${ZONE_TYPE_LABEL[row.type]}` }),
      ]),
      el('td', { class: 'numeric', text: formatDelta(row.meanDelta, state.index) }),
      el('td', { class: 'numeric', text: formatPercent(row.loss) }),
      el('td', { class: 'numeric', text: formatPercent(row.stable) }),
      el('td', { class: 'numeric', text: formatPercent(row.gain) }),
    );
    body.appendChild(tr);
  }

  const thresholds = state.meta?.change?.thresholds?.[state.index];
  const thresholdText = thresholds
    ? `Classes are cut at ±${formatIndex(thresholds.moderate, state.index)} and `
      + `±${formatIndex(thresholds.strong, state.index)}; `
    : '';

  return el('table', {}, [
    el('thead', {}, [
      el('tr', {}, [
        el('th', { scope: 'col', text: 'Zone' }),
        el('th', { scope: 'col', class: 'numeric', text: 'Mean Δ' }),
        el('th', { scope: 'col', class: 'numeric', text: '% worse' }),
        el('th', { scope: 'col', class: 'numeric', text: '% stable' }),
        el('th', { scope: 'col', class: 'numeric', text: '% better' }),
      ]),
    ]),
    body,
    el('caption', {
      text:
        `Change in ${state.index} from the ${windowText(interval.from)} epoch to the `
        + `${windowText(interval.to)} epoch, per zone. Each epoch is the median of the dry-season `
        + 'composites of the years shown. Mean Δ is in the index’s own units and sign'
        + (inverted
          ? ', so a positive value is warming, which is the damage: the percentage columns '
            + 'already account for that, and "% worse" means warmer. '
          : '. ')
        + thresholdText
        + 'The percentages are shares of each zone’s valid pixels, not of its full area, so '
        + 'a zone with a coverage gap still sums to 100 %. The five published classes are '
        + 'collapsed to three here; all five are in change_stats.json.',
    }),
  ]);
}

// ---------------------------------------------------------------------------
// Text alternatives. These are what a screen reader gets instead of the SVG,
// so each one has to state the finding, not describe the picture.

function cohortSummary(controller: AppController): string {
  const state = controller.state;
  const points = cohortSeries(state);
  const years = periodYears(state);
  const last = years[years.length - 1];
  if (last === undefined) return 'No years in the selected period.';

  const at = (id: string): string => {
    const point = [...points]
      .reverse()
      .find((p) => p.cohortId === id && p.mean !== null);
    if (!point) return 'no value';
    return `${formatIndex(point.mean, state.index)} in ${point.year}`;
  };
  return (
    `Mean ${state.index} by group, ${state.period[0]}–${state.period[1]}. `
    + `Rehabilitated dunes: ${at('mined')}. Reference forests: ${at('reference')}. `
    + `Active mine pit: ${at('active_mine')}.`
  );
}

function matrixSummary(controller: AppController): string {
  const state = controller.state;
  const cells = matrixCells(state);
  if (cells.length === 0) return 'No zone-years in the selected period.';
  const missing = cells.filter((c) => c.mean === null);
  const withheld = missing.filter((c) => c.withheld);
  const flagged = cells.filter((c) => c.mean !== null && c.lowQuality);

  const worstZone = [...new Set(missing.map((c) => c.zoneName))]
    .map((name) => ({
      name,
      n: missing.filter((c) => c.zoneName === name).length,
    }))
    .sort((a, b) => b.n - a.n)[0];

  return (
    `${cells.length} zone-years of ${state.index} in `
    + `${state.period[0]}–${state.period[1]}. `
    + `${missing.length} have no published value`
    + (withheld.length > 0 ? ` (${withheld.length} withheld as too thin)` : '')
    + (worstZone ? `, most of them in ${worstZone.name}` : '')
    + `. ${flagged.length} more are flagged low quality.`
  );
}

function netSummary(controller: AppController): string {
  const state = controller.state;
  const rows = netChangeRows(state);
  if (rows.length === 0) return 'No zone has two years with a published value in this period.';
  const inverted = changeIsInverted(state);
  const better = rows.filter((r) => (inverted ? r.net < 0 : r.net > 0));
  const ranked = [...rows].sort((a, b) => (inverted ? a.net - b.net : b.net - a.net));
  const best = ranked[0];
  const worst = ranked[ranked.length - 1];

  return (
    `Net change in ${state.index}, ${state.period[0]}–${state.period[1]}. `
    + `${better.length} of ${rows.length} zones improved. `
    + `Most improved: ${best.zoneName}, ${formatDelta(best.net, state.index)} `
    + `(${best.firstYear}–${best.lastYear}). `
    + `Least: ${worst.zoneName}, ${formatDelta(worst.net, state.index)} `
    + `(${worst.firstYear}–${worst.lastYear}).`
  );
}
