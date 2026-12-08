/**
 * Report builder: fill in the cover, choose what the report covers, preview it,
 * print it, or download the matching data package.
 *
 * There is one report rather than a choice of report types. The earlier split
 * between a "status" and a "change" report made the reader pick which half of
 * the evidence to see; change detection is now section 4 of the same document,
 * so a single report carries the whole argument and the section toggles decide
 * how much of it is printed.
 *
 * The builder and the rendered report share one overlay. Printing is the
 * browser's own: the print stylesheet hides the app and the toolbar, so the
 * preview on screen is the document that comes out.
 */

import { LOW_QUALITY_THRESHOLD, periodPresets, seasonLabel } from '../config/app';
import { REPORT_SECTIONS, type ReportSectionId } from '../config/report';
import { changeIntervals } from '../services/change';
import type {
  ChangeInterval,
  ChangeSurface,
  IndexName,
  IndexSurface,
  Scene,
  StatRow,
} from '../services/IndexService';
import type { AppController } from '../state/controller';
import { drawnZones } from '../state/selectors';
import { rainfallContextChart } from '../charts/rainfall';
import {
  COVER_FIELDS,
  defaultCoverFields,
  loadCoverFields,
  saveCoverFields,
  type CoverFieldId,
  type CoverFields,
} from '../report/coverFields';
import { packageEntries } from '../report/csv';
import { outlookContent } from '../report/outlook';
import {
  buildStatusSnapshot,
  latestGoodYear,
  type SnapshotZone,
  type StatusSnapshot,
} from '../report/snapshot';
import { toCSV, type CsvRow } from '../utils/csv';
import { downloadZip } from '../utils/zip';
import { trapFocus, type FocusTrap } from '../ui/focusTrap';
import { el, replace } from '../ui/dom';
import { renderReport } from './ReportView';

/** Fired by the header button and the Year panel's "Report on this year". */
export const OPEN_REPORT_EVENT = 'kwale:open-report';

const REPORTABLE_INDICES: IndexName[] = ['NDVI', 'SAVI', 'LST'];

/** Figures are drawn at the width of the A4 text column. */
const FIGURE_WIDTH = 640;

export interface OpenReportDetail {
  /** Preselect this year as the status year. */
  year?: number;
  trigger?: HTMLElement | null;
}

export interface ReportBuilder {
  element: HTMLElement;
  open(detail?: OpenReportDetail): void;
  close(): void;
}

function intervalKey(index: IndexName, interval: ChangeInterval): string {
  return `${index}:${interval.from}_${interval.to}`;
}

function sameInterval(a: ChangeInterval, b: ChangeInterval): boolean {
  return a.from === b.from && a.to === b.to;
}

export function createReportBuilder(controller: AppController): ReportBuilder {
  let open = false;
  let trap: FocusTrap | null = null;
  let statusYear: number | null = null;
  let indices: IndexName[] = [];
  let zoneIds = new Set<string>();
  let sections = new Set<ReportSectionId>(
    REPORT_SECTIONS.filter((s) => s.default).map((s) => s.id),
  );
  let period: [number, number] = [2000, 2026];
  let intervalsToDraw: ChangeInterval[] = [];
  let cover: CoverFields = defaultCoverFields();
  let lastSnapshot: StatusSnapshot | null = null;
  /** Author's replacement for the generated map title; empty means generated. */
  let mapTitleOverride = '';

  /** index:year -> surface, or null once a fetch came back empty. */
  const surfaceCache = new Map<string, IndexSurface | null>();
  const surfacePending = new Set<string>();
  /** index:from_to -> classified change layer, or null once a fetch came back empty. */
  const changeCache = new Map<string, ChangeSurface | null>();
  const changePending = new Set<string>();
  /** index -> full zonal series, so multi-index reports never come up blank. */
  const seriesCache = new Map<IndexName, StatRow[]>();
  const seriesPending = new Set<IndexName>();

  const optionsHost = el('div', { class: 'report-options' });
  const previewHost = el('div', { class: 'report-preview' });

  const printButton = el('button', { type: 'button', class: 'is-active', text: 'Print / Save PDF' });
  const dataButton = el('button', { type: 'button', text: 'Download data (.zip)' });
  const closeButton = el('button', { type: 'button', text: 'Close' });

  const panel = el(
    'div',
    {
      class: 'report-panel',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'Report builder',
      tabindex: '-1',
    },
    [
      el('div', { class: 'report-toolbar' }, [
        el('h2', { class: 'report-toolbar-title', text: 'Report builder' }),
        el('div', { class: 'report-toolbar-actions' }, [printButton, dataButton, closeButton]),
      ]),
      el('div', { class: 'report-body' }, [optionsHost, previewHost]),
    ],
  );

  const backdrop = el('div', { class: 'report-backdrop' }, [panel]);
  backdrop.hidden = true;

  // ---- helpers -----------------------------------------------------------

  function zonesForSnapshot(): SnapshotZone[] {
    return drawnZones(controller.state)
      .filter((z) => zoneIds.has(z.id))
      .map((z) => ({
        id: z.id,
        name: z.name,
        type: z.type,
        color: z.color,
        areaHa: z.areaHa,
      }));
  }

  function scenesFor(year: number): Scene[] {
    return controller.state.scenes[year] ?? [];
  }

  function scenesByYear(): Record<number, number> {
    const out: Record<number, number> = {};
    for (const [year, list] of Object.entries(controller.state.scenes)) {
      out[Number(year)] = list.length;
    }
    return out;
  }

  /**
   * Read the zonal series for any reportable index. Uses the store when it
   * already matches, otherwise fetches lazily and re-renders once ready.
   */
  function seriesFor(index: IndexName): StatRow[] {
    const state = controller.state;
    if (state.index === index && state.seriesStatus === 'ready') {
      seriesCache.set(index, state.seriesRows);
      return state.seriesRows;
    }
    const cached = seriesCache.get(index);
    if (cached) return cached;

    if (!seriesPending.has(index)) {
      seriesPending.add(index);
      void controller.fetchSeries(index).then((rows) => {
        seriesPending.delete(index);
        seriesCache.set(index, rows);
        if (open) {
          renderOptions();
          renderPreview();
        }
      });
    }
    return [];
  }

  function snapshotFor(index: IndexName): StatusSnapshot {
    return buildStatusSnapshot({
      index,
      statusYear: statusYear ?? controller.state.year,
      rows: seriesFor(index),
      zones: zonesForSnapshot(),
      meta: controller.state.meta,
      scenesByYear: scenesByYear(),
    });
  }

  /**
   * Surfaces are fetched lazily and cached: the report can show a year the map
   * is not displaying. A miss schedules a fetch and re-renders when it lands.
   */
  function surfaceFor(index: IndexName, year: number): IndexSurface | null {
    const key = `${index}:${year}`;
    if (surfaceCache.has(key)) return surfaceCache.get(key) ?? null;

    if (!surfacePending.has(key)) {
      surfacePending.add(key);
      void controller.fetchSurface(index, year).then((surface) => {
        surfacePending.delete(key);
        surfaceCache.set(key, surface);
        if (open) renderPreview();
      });
    }
    return null;
  }

  /** Same lazy pattern for the classified change layers section 4 draws. */
  function changeSurfaceFor(index: IndexName, interval: ChangeInterval): ChangeSurface | null {
    const key = intervalKey(index, interval);
    if (changeCache.has(key)) return changeCache.get(key) ?? null;

    if (!changePending.has(key)) {
      changePending.add(key);
      void controller.fetchChangeSurface(index, interval.from, interval.to).then((surface) => {
        changePending.delete(key);
        changeCache.set(key, surface);
        if (open) renderPreview();
      });
    }
    return null;
  }

  /** Every interval the engine published for any reported parameter. */
  function availableIntervals(): ChangeInterval[] {
    const changeMeta = controller.state.meta?.change;
    const out: ChangeInterval[] = [];
    for (const index of indices.length > 0 ? indices : REPORTABLE_INDICES) {
      for (const interval of changeIntervals(changeMeta, index)) {
        if (!out.some((i) => sameInterval(i, interval))) out.push(interval);
      }
    }
    return out.sort((a, b) => a.from - b.from || a.to - b.to);
  }

  function changeSurfaceMap(): Map<string, ChangeSurface | null> {
    const out = new Map<string, ChangeSurface | null>();
    if (!sections.has('change')) return out;
    for (const interval of intervalsToDraw) {
      for (const index of indices) {
        out.set(intervalKey(index, interval), changeSurfaceFor(index, interval));
      }
    }
    return out;
  }

  // ---- rendering ---------------------------------------------------------

  function renderPreview(): void {
    const state = controller.state;

    if (zoneIds.size === 0 || indices.length === 0) {
      replace(previewHost, [
        el('p', {
          class: 'report-empty',
          text: 'Choose at least one zone and one parameter to build a report.',
        }),
      ]);
      return;
    }

    const snapshots = indices.map((index) => snapshotFor(index));
    lastSnapshot = snapshots[0] ?? null;

    const colors: Record<string, string> = {};
    for (const zone of drawnZones(state)) colors[zone.id] = zone.color;

    const reportedYear = snapshots[0]?.statusYear ?? statusYear ?? state.year;
    // Fetching the index surfaces keeps them warm for any map page that wants
    // one; section 4 draws change layers, not these.
    for (const index of indices) surfaceFor(index, reportedYear);

    const doc = renderReport({
      cover,
      sections,
      snapshots,
      period,
      meta: state.meta,
      geo: controller.geoBundle,
      zoneColors: colors,
      allZones: drawnZones(state).map((z) => ({ id: z.id, name: z.name, type: z.type })),
      scenes: scenesFor(reportedYear),
      changeSurfaces: changeSurfaceMap(),
      changeRows: state.changeRows,
      changeIntervalsToDraw: sections.has('change') ? intervalsToDraw : [],
      tests: state.tests,
      validation: state.validation,
      loading: {
        changeStats: state.changeStatsStatus === 'loading',
        tests: state.testsStatus === 'loading',
        validation: state.validationStatus === 'loading',
      },
      chirps: state.chirpsRows,
      rainfallFigure: sections.has('rainfall')
        ? rainfallContextChart({ rows: state.chirpsRows, period, width: FIGURE_WIDTH })
        : null,
      outlook: sections.has('outlook')
        ? outlookContent({ snapshots, meta: state.meta, width: FIGURE_WIDTH })
        : null,
      mapTitleOverride,
    });

    replace(previewHost, [doc]);
  }

  function reRender(): void {
    renderOptions();
    renderPreview();
  }

  function yearSelect(
    id: string,
    value: number,
    onChange: (year: number) => void,
  ): HTMLSelectElement {
    const select = el('select', { id }) as HTMLSelectElement;
    for (const year of controller.state.years) {
      select.appendChild(el('option', { value: String(year), text: String(year) }));
    }
    select.value = String(value);
    select.addEventListener('change', () => {
      onChange(Number(select.value));
      reRender();
    });
    return select;
  }

  function checkboxList(
    legend: string,
    items: Array<{ id: string; label: string; checked: boolean }>,
    onToggle: (id: string, checked: boolean) => void,
  ): HTMLElement {
    const group = el('fieldset', { class: 'report-fieldset' }, [
      el('legend', { class: 'label', text: legend }),
    ]);
    for (const item of items) {
      const box = el('input', {
        type: 'checkbox',
        id: `rb-${legend.replace(/\s+/g, '-')}-${item.id}`,
      }) as HTMLInputElement;
      box.checked = item.checked;
      box.addEventListener('change', () => {
        onToggle(item.id, box.checked);
        reRender();
      });
      group.appendChild(el('label', { class: 'switch' }, [box, item.label]));
    }
    return group;
  }

  /**
   * Cover fields are saved on every edit rather than on close. The author may
   * print and then close the tab, and losing a typed institution name because
   * the overlay was never dismissed would be the wrong lesson to teach.
   */
  function coverField(id: CoverFieldId, label: string, type: 'text' | 'date'): HTMLElement {
    const input = el('input', { type, id: `rb-cover-${id}` }) as HTMLInputElement;
    input.value = cover[id];
    input.addEventListener('input', () => {
      cover = { ...cover, [id]: input.value };
      saveCoverFields(cover);
      renderPreview();
    });
    return el('div', { class: 'report-field' }, [
      el('label', { class: 'label', for: `rb-cover-${id}`, text: label }),
      input,
    ]);
  }

  function coverTextarea(id: CoverFieldId, label: string, hint: string): HTMLElement {
    const area = el('textarea', {
      id: `rb-cover-${id}`,
      rows: '6',
    }) as HTMLTextAreaElement;
    area.value = cover[id];
    area.addEventListener('input', () => {
      cover = { ...cover, [id]: area.value };
      saveCoverFields(cover);
      renderPreview();
    });
    return el('div', { class: 'report-field' }, [
      el('label', { class: 'label', for: `rb-cover-${id}`, text: label }),
      area,
      el('p', { class: 'hint', text: hint }),
    ]);
  }

  function periodBlock(): HTMLElement {
    const years = controller.state.years;
    const block = el('fieldset', { class: 'report-fieldset' }, [
      el('legend', { class: 'label', text: 'Period for every chart' }),
    ]);

    const presets = el('div', { class: 'segmented period-presets' });
    for (const preset of periodPresets(years)) {
      const button = el('button', {
        type: 'button',
        class: period[0] === preset.range[0] && period[1] === preset.range[1] ? 'is-active' : '',
        text: preset.label,
      });
      button.addEventListener('click', () => {
        period = [preset.range[0], preset.range[1]];
        reRender();
      });
      presets.appendChild(button);
    }
    block.appendChild(presets);

    block.appendChild(
      el('div', { class: 'year-row' }, [
        el('label', { class: 'hint', for: 'rb-period-from', text: 'From' }),
        yearSelect('rb-period-from', period[0], (y) => {
          period = [Math.min(y, period[1]), period[1]];
        }),
        el('label', { class: 'hint', for: 'rb-period-to', text: 'To' }),
        yearSelect('rb-period-to', period[1], (y) => {
          period = [period[0], Math.max(y, period[0])];
        }),
      ]),
    );
    block.appendChild(
      el('p', {
        class: 'hint',
        text:
          'The period sets what the trajectories, matrices and rainfall figure cover. The '
          + 'change intervals below are published epochs and are not clipped by it.',
      }),
    );
    return block;
  }

  function intervalBlock(): HTMLElement {
    const available = availableIntervals();
    if (available.length === 0) {
      return el('div', { class: 'report-fieldset' }, [
        el('span', { class: 'label', text: 'Change intervals' }),
        el('p', {
          class: 'hint',
          text:
            'None published yet. Run the Earth Engine workflow in full mode to generate the '
            + 'change layers; section 4 will then offer one map per interval.',
        }),
      ]);
    }

    return checkboxList(
      'Change intervals',
      available.map((interval) => ({
        id: `${interval.from}_${interval.to}`,
        label: `${interval.from} → ${interval.to}`,
        checked: intervalsToDraw.some((i) => sameInterval(i, interval)),
      })),
      (id, checked) => {
        const [from, to] = id.split('_').map(Number);
        const interval = { from, to };
        intervalsToDraw = checked
          ? [...intervalsToDraw, interval].sort((a, b) => a.from - b.from || a.to - b.to)
          : intervalsToDraw.filter((i) => !sameInterval(i, interval));
      },
    );
  }

  function renderOptions(): void {
    const state = controller.state;
    const pct = Math.round((state.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD) * 100);
    const nodes: Node[] = [];

    // ---- cover -----------------------------------------------------------
    const coverGroup = el('fieldset', { class: 'report-fieldset' }, [
      el('legend', { class: 'label', text: 'Cover' }),
      ...COVER_FIELDS.map((field) => coverField(field.id, field.label, field.type)),
      el('p', {
        class: 'hint',
        text: 'Remembered in this browser only. Nothing is uploaded anywhere.',
      }),
    ]);
    nodes.push(coverGroup);

    // ---- reported year ---------------------------------------------------
    const year = statusYear ?? state.year;
    const yearBlock = el('div', { class: 'report-fieldset' }, [
      el('label', { class: 'label', for: 'rb-status-year', text: 'Reported year' }),
      yearSelect('rb-status-year', year, (y) => {
        statusYear = y;
        void controller.loadScenes(y).then(() => {
          if (open) renderPreview();
        });
      }),
      el('p', { class: 'hint', text: seasonLabel(year) }),
    ]);

    // Warn, and offer the nearest good year as one click.
    const probe = snapshotFor(indices[0] ?? 'NDVI');
    if (probe.statusYearIsLowQuality) {
      const warning = el('div', { class: 'report-inline-warning' }, [
        el('strong', { text: 'Low data quality. ' }),
        `At least one zone had under ${pct} % valid pixels in ${year}.`,
      ]);
      if (probe.nearestGoodYear !== null) {
        const swap = el('button', {
          type: 'button',
          class: 'report-swap',
          text: `Use ${probe.nearestGoodYear} instead`,
        });
        swap.addEventListener('click', () => {
          statusYear = probe.nearestGoodYear;
          reRender();
        });
        warning.append(' ', swap);
      }
      yearBlock.appendChild(warning);
    }
    nodes.push(yearBlock);

    nodes.push(periodBlock());

    // ---- map title override ----------------------------------------------
    const titleField = el('input', {
      type: 'text',
      id: 'rb-map-title',
      placeholder: 'Generated automatically',
    }) as HTMLInputElement;
    titleField.value = mapTitleOverride;
    titleField.addEventListener('input', () => {
      mapTitleOverride = titleField.value;
      renderPreview();
    });
    nodes.push(
      el('div', { class: 'report-fieldset' }, [
        el('label', { class: 'label', for: 'rb-map-title', text: 'Map title' }),
        titleField,
        el('p', {
          class: 'hint',
          text: 'Leave blank to use the title built from the zones, parameter and years.',
        }),
      ]),
    );

    // ---- parameters ------------------------------------------------------
    nodes.push(
      checkboxList(
        'Parameters',
        REPORTABLE_INDICES.map((i) => ({
          id: i,
          label: i === 'LST' ? 'LST (°C)' : i,
          checked: indices.includes(i),
        })),
        (id, checked) => {
          const index = id as IndexName;
          indices = checked
            ? REPORTABLE_INDICES.filter((i) => i === index || indices.includes(i))
            : indices.filter((i) => i !== index);
        },
      ),
    );

    // ---- zones -----------------------------------------------------------
    nodes.push(
      checkboxList(
        'Zones',
        drawnZones(state).map((z) => ({
          id: z.id,
          label: z.name,
          checked: zoneIds.has(z.id),
        })),
        (id, checked) => {
          if (checked) zoneIds.add(id);
          else zoneIds.delete(id);
        },
      ),
    );

    // ---- sections --------------------------------------------------------
    nodes.push(
      checkboxList(
        'Sections',
        REPORT_SECTIONS.map((s) => ({
          id: s.id,
          label: `${s.number} ${s.label}`,
          checked: sections.has(s.id),
        })),
        (id, checked) => {
          const section = id as ReportSectionId;
          if (checked) sections.add(section);
          else sections.delete(section);
        },
      ),
    );

    if (sections.has('change')) nodes.push(intervalBlock());

    // ---- editable prose --------------------------------------------------
    nodes.push(
      el('fieldset', { class: 'report-fieldset' }, [
        el('legend', { class: 'label', text: 'Editable text' }),
        coverTextarea(
          'limitations',
          '9 Limitations and recommendations',
          'One per line. Prefilled; edit or remove any of them.',
        ),
        coverTextarea(
          'conclusion',
          '11 Conclusion',
          'Blank by default. Section 1 states what the measures show; what to conclude from '
          + 'that is yours to write.',
        ),
      ]),
    );

    replace(optionsHost, nodes);
  }

  // ---- data package ------------------------------------------------------

  async function downloadPackage(): Promise<void> {
    const state = controller.state;
    const index: IndexName =
      indices[0] ?? (REPORTABLE_INDICES.includes(state.index) ? state.index : 'NDVI');

    let rows = seriesCache.get(index);
    if (!rows || rows.length === 0) {
      rows = await controller.fetchSeries(index);
      seriesCache.set(index, rows);
    }

    const seriesRows: CsvRow[] = rows.map((r) => ({
      zone_id: r.zoneId,
      year: r.year,
      index: r.index,
      mean: r.mean,
      sd: r.sd,
      valid_pixels: r.validPixels,
      total_pixels: r.totalPixels,
    }));

    const snapshot =
      lastSnapshot && lastSnapshot.index === index ? lastSnapshot : snapshotFor(index);
    downloadZip(`kwale_report_${snapshot.statusYear}_${snapshot.index}.zip`, [
      ...packageEntries({
        snapshot,
        scenes: scenesFor(snapshot.statusYear),
        meta: state.meta,
        seriesCsv: toCSV(seriesRows),
        changeRows: state.changeRows,
      }),
    ]);
  }

  // ---- lifecycle ---------------------------------------------------------

  function openBuilder(detail: OpenReportDetail = {}): void {
    const state = controller.state;
    const defaultIndex: IndexName = REPORTABLE_INDICES.includes(state.index)
      ? state.index
      : 'NDVI';

    if (!open) {
      indices = [defaultIndex];
      const seedRows = seriesFor(defaultIndex);
      statusYear = detail.year ?? latestGoodYear(seedRows, defaultIndex) ?? state.year;
      zoneIds = new Set(drawnZones(state).map((z) => z.id));
      sections = new Set(REPORT_SECTIONS.filter((s) => s.default).map((s) => s.id));
      period = [...state.period] as [number, number];

      const pct = Math.round((state.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD) * 100);
      cover = loadCoverFields(
        defaultCoverFields({ period: `${period[0]}–${period[1]}`, lowQualityPct: pct }),
      );

      // The last published interval is the one the report leads with: it is the
      // longest span the engine has, and a reader opening the builder for the
      // first time should see a map rather than an empty section.
      const available = availableIntervals();
      intervalsToDraw = available.length > 0 ? [available[available.length - 1]] : [];
    } else if (detail.year !== undefined) {
      statusYear = detail.year;
    }

    open = true;
    backdrop.hidden = false;
    document.body.classList.add('is-reporting');

    renderOptions();
    renderPreview();

    // The report draws on files the panel may never have needed.
    void controller.loadScenes(statusYear ?? state.year).then(() => {
      if (open) renderPreview();
    });
    for (const load of [
      controller.loadChangeStats(),
      controller.loadTests(),
      controller.loadValidation(),
      controller.loadChirps(),
    ]) {
      void load.then(() => {
        if (open) renderPreview();
      });
    }

    trap = trapFocus(panel, detail.trigger ?? null);
  }

  function closeBuilder(): void {
    if (!open) return;
    open = false;
    backdrop.hidden = true;
    document.body.classList.remove('is-reporting');
    trap?.release();
    trap = null;
    window.dispatchEvent(new CustomEvent('kwale:layout-change'));
  }

  printButton.addEventListener('click', () => window.print());
  dataButton.addEventListener('click', () => void downloadPackage());
  closeButton.addEventListener('click', closeBuilder);
  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      closeBuilder();
    }
  });

  window.addEventListener(OPEN_REPORT_EVENT, (event) => {
    openBuilder((event as CustomEvent<OpenReportDetail>).detail ?? {});
  });

  return { element: backdrop, open: openBuilder, close: closeBuilder };
}
