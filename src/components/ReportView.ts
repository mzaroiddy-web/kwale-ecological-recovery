/**
 * Renders the report as a sequence of A4 portrait pages.
 *
 * Screen and print are the same DOM: the print stylesheet hides the app shell
 * and the toolbar and lets these pages flow, so what is previewed is what is
 * printed. Figures stay SVG, so they stay sharp at any page size.
 *
 * Pagination is explicit rather than left to the browser. Every page is a
 * block with its own footer carrying the page number and the data version,
 * and no browser exposes a page counter to CSS `content` in a way that works
 * across engines. Laying the pages out here is what makes "page numbers in
 * every footer" true rather than aspirational; the cost is that a page whose
 * content overruns its sheet carries its footer onto the next one.
 *
 * Section numbers come from the registry, not from position: a reader quoting
 * "section 7" means the same section in two reports built with different
 * options selected.
 */

import { DATA_CREDIT, LOW_QUALITY_THRESHOLD, seasonWindowLabel } from '../config/app';
import { INDEX_FORMULA } from '../config/palette';
import { PMLU_PLACEHOLDER, PMLU_RULE_AVAILABLE } from '../config/pmlu';
import {
  RECOVERY_CLASS_NOTE,
  REPORT_SECTIONS,
  recoveryClassLegend,
  sectionHeading,
  type ReportSectionId,
} from '../config/report';
import { ZONE_TYPE_LABEL, type ZoneType } from '../config/zones';
import { cohortChart } from '../charts/cohort';
import { matrixChart, netChangeChart } from '../charts/matrix';
import {
  baselineRatioBarChart,
  baselineRatioSummary,
  statusTimeSeriesChart,
} from '../charts/reportCharts';
import type { ChirpsRow } from '../services/chirps';
import {
  changeIntervals,
  changeInverted,
  changeSurfaceClasses,
  collapseClassPct,
} from '../services/change';
import type { GeoBundle } from '../services/geoData';
import type {
  ChangeInterval,
  ChangeMeta,
  ChangeStatRow,
  ChangeSurface,
  CorrelationRow,
  IndexName,
  IndexTests,
  MetaResponse,
  OmnibusTest,
  PostHoc,
  Scene,
  TestsPayload,
  ValidationPayload,
} from '../services/IndexService';
import type { CoverFields } from '../report/coverFields';
import { proseLines } from '../report/coverFields';
import { forestRatioLabel, indicatorCard, lowerIsBetterIndex } from '../report/indicators';
import { executiveSummary } from '../report/executiveSummary';
import {
  cohortSeriesFrom,
  matrixCellsFrom,
  netChangeRowsFrom,
  type PatternZone,
} from '../report/patterns';
import { formatPValue } from '../report/stats';
import type { StatusRow, StatusSnapshot } from '../report/snapshot';
import { zoneStatusSentence, zoneTrendSentence } from '../report/narrative';
import {
  MISSING,
  formatCount,
  formatFraction,
  formatIndex,
  formatMeanSd,
  formatPercent,
  formatRatio,
  formatSlope,
} from '../utils/format';
import { el, swatch } from '../ui/dom';
import { buildMapPage } from './ReportMapPage';

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

export interface ReportInput {
  cover: CoverFields;
  sections: Set<ReportSectionId>;
  /** One snapshot per reported parameter, in display order. */
  snapshots: StatusSnapshot[];
  /** The period every chart covers, inclusive. */
  period: [number, number];

  meta: MetaResponse | null;
  geo: GeoBundle | null;
  zoneColors: Record<string, string>;
  /** Every selectable zone, so a map title can say "all zones". */
  allZones: Array<{ id: string; name: string; type: ZoneType }>;

  /** Scenes for the reported year. */
  scenes: Scene[];
  /** "index:from_to" -> the classified change layer, where one was fetched. */
  changeSurfaces: Map<string, ChangeSurface | null>;
  changeRows: ChangeStatRow[];
  /** Intervals to draw, in order. Empty means the engine has written none. */
  changeIntervalsToDraw: ChangeInterval[];

  tests: TestsPayload | null;
  validation: ValidationPayload | null;
  /**
   * Which of the optional data files are still being fetched. A section that
   * has no data has to say which kind of nothing it is: a file still loading
   * reads the same as a file the engine never wrote, and only one of the two
   * is worth re-running the engine over.
   */
  loading?: { changeStats?: boolean; tests?: boolean; validation?: boolean };
  chirps: ChirpsRow[];
  /** Section 8's figure, built by the caller so this module stays chart-agnostic. */
  rainfallFigure?: Node | null;

  /** Section 10's content, only built when the section is on. */
  outlook?: HTMLElement | null;
  /** Author's replacement for a generated map title. */
  mapTitleOverride?: string;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function h(level: 2 | 3 | 4, text: string, cls = ''): HTMLElement {
  return el(level === 2 ? 'h2' : level === 3 ? 'h3' : 'h4', { class: cls, text });
}

function td(text: string, cls = ''): HTMLElement {
  return el('td', { class: cls, text });
}

function signedDelta(value: number | null, index: IndexName): string {
  if (value === null || !Number.isFinite(value)) return MISSING;
  const formatted = formatIndex(value, index);
  return value > 0 ? `+${formatted}` : formatted;
}

function indexLabel(index: IndexName): string {
  return index === 'LST' ? 'LST (°C)' : index;
}

function note(text: string): HTMLElement {
  return el('p', { class: 'report-note', text });
}

function tableScroll(table: HTMLElement): HTMLElement {
  return el('div', { class: 'report-table-scroll' }, [table]);
}

function thead(headings: Array<[string, boolean]>): HTMLElement {
  return el('thead', {}, [
    el(
      'tr',
      {},
      headings.map(([label, numeric]) =>
        el('th', { scope: 'col', class: numeric ? 'numeric' : '', text: label }),
      ),
    ),
  ]);
}

function figure(
  plot: Node | null,
  number: string,
  caption: string,
  srOnly?: string,
): HTMLElement {
  const node = el('figure', { class: 'report-figure' });
  if (plot) node.appendChild(el('div', { class: 'report-plot' }, [plot]));
  else node.appendChild(note('No data to plot for this parameter and period.'));
  node.appendChild(
    el('figcaption', { class: 'report-caption' }, [el('b', { text: `${number} ` }), caption]),
  );
  if (srOnly) node.appendChild(el('p', { class: 'sr-only', text: srOnly }));
  return node;
}

/** The zone facts the pattern functions need, taken from a snapshot. */
function patternZones(snapshot: StatusSnapshot): PatternZone[] {
  return snapshot.zones.map((z) => ({
    id: z.zoneId,
    name: z.zoneName,
    type: z.zoneType,
    color: z.color,
  }));
}

function yearsIn(period: [number, number], years: number[]): number[] {
  return years.filter((y) => y >= period[0] && y <= period[1]);
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

/**
 * A page is a block with a footer. The footer is filled in after the whole
 * document is assembled, when the total page count is known.
 */
interface Page {
  element: HTMLElement;
  /** Called once the page number is known. */
  setFooter: (label: string, version: string, title: string) => void;
}

function page(children: Node[], cls = ''): Page {
  const footer = el('footer', { class: 'report-page-footer' });
  const element = el('section', { class: `report-page ${cls}`.trim() }, [
    el('div', { class: 'report-page-body' }, children),
    footer,
  ]);
  return {
    element,
    setFooter: (label, version, title) => {
      footer.replaceChildren(
        el('span', { class: 'report-footer-title', text: title }),
        el('span', { class: 'report-footer-meta mono', text: `Data version ${version} · ${label}` }),
      );
    },
  };
}

/**
 * A map page is a full sheet of SVG with no room for an HTML footer beside it,
 * so its page number is written into the credit panel the map already carries.
 */
function mapSheet(element: HTMLElement): Page {
  return {
    element,
    setFooter: (label) => writeMapPageNumber(element, label),
  };
}

/**
 * The map fills its sheet, so there is no room for an HTML footer beside it and
 * the page number goes inside the SVG's credit panel. buildMapPage leaves a
 * placed, empty element there for exactly this; writing the coordinates again
 * here would duplicate the panel's layout in a second place.
 */
function writeMapPageNumber(mapPage: HTMLElement, label: string): void {
  const slot = mapPage.querySelector('[data-page-label]');
  if (slot) slot.textContent = label;
}

// ---------------------------------------------------------------------------
// The document
// ---------------------------------------------------------------------------

export function renderReport(input: ReportInput): HTMLElement {
  const doc = el('article', { class: 'report-doc' });
  const { sections } = input;
  const pages: Page[] = [coverPage(input)];

  if (sections.has('summary')) pages.push(...summaryPages(input));
  if (sections.has('indicators')) pages.push(...indicatorPages(input));
  if (sections.has('trajectories')) pages.push(...trajectoryPages(input));
  if (sections.has('change')) pages.push(...changePages(input));
  if (sections.has('matrices')) pages.push(...matrixPages(input));
  if (sections.has('quality')) pages.push(...qualityPages(input));
  if (sections.has('tests')) pages.push(...testPages(input));
  if (sections.has('rainfall')) pages.push(...rainfallPages(input));
  if (sections.has('limitations')) pages.push(...limitationsPages(input));
  if (sections.has('outlook')) pages.push(...outlookPages(input));
  if (sections.has('conclusion')) pages.push(...conclusionPages(input));

  pages.push(methodsPage(input));

  const total = pages.length;
  const version = input.meta?.generatedAt ?? 'unknown';
  const title = input.cover.title || 'Kwale Ecological Recovery';
  pages.forEach((p, i) => {
    p.setFooter(`Page ${i + 1} of ${total}`, version, title);
    doc.appendChild(p.element);
  });

  return doc;
}

// ---------------------------------------------------------------------------
// Cover
// ---------------------------------------------------------------------------

function coverPage(input: ReportInput): Page {
  const { cover, snapshots, meta } = input;
  const params = snapshots.map((s) => indexLabel(s.index)).join(', ') || MISSING;

  const contents = el('div', { class: 'report-cover' }, [
    el('p', { class: 'report-kicker', text: 'Kwale Ecological Recovery' }),
    el('h1', { class: 'report-title', text: cover.title || 'Untitled report' }),
    el('dl', { class: 'report-meta' }, [
      el('dt', { text: 'Prepared by' }),
      el('dd', { text: cover.preparedBy || MISSING }),
      el('dt', { text: 'Institution' }),
      el('dd', { text: cover.institution || MISSING }),
      el('dt', { text: 'Date' }),
      el('dd', { text: cover.date || MISSING }),
      el('dt', { text: 'Period covered' }),
      el('dd', { text: cover.period || `${input.period[0]}–${input.period[1]}` }),
      el('dt', { text: 'Parameters' }),
      el('dd', { text: params }),
      el('dt', { text: 'Data version' }),
      el('dd', { class: 'mono', text: meta?.generatedAt ?? 'unknown' }),
    ]),
    el('nav', { class: 'report-contents' }, [
      h(2, 'Contents'),
      el(
        'ol',
        { class: 'report-contents-list' },
        REPORT_SECTIONS.filter((s) => input.sections.has(s.id)).map((s) =>
          el('li', {}, [
            el('span', { class: 'report-contents-number mono', text: String(s.number) }),
            el('span', { text: s.label }),
          ]),
        ),
      ),
    ]),
    note(
      'Independent monitoring, not affiliated with Base Titanium. Every figure in this report '
      + 'is derived from the published data files listed in the methods appendix; nothing is '
      + 'entered by hand except the fields above and the text of sections 9 and 11.',
    ),
  ]);

  return page([contents], 'report-page--cover');
}

// ---------------------------------------------------------------------------
// 1 Executive summary
// ---------------------------------------------------------------------------

function summaryPages(input: ReportInput): Page[] {
  const paragraphs = executiveSummary({
    snapshots: input.snapshots,
    period: input.period,
    changeRows: input.changeRows,
    changeInterval:
      input.changeIntervalsToDraw[input.changeIntervalsToDraw.length - 1] ?? null,
    validation: input.validation,
  });

  return [
    page([
      h(2, sectionHeading('summary')),
      note(
        'Generated from the published data by fixed rules. It states what the measures show '
        + 'and names the benchmark for every figure; it does not interpret beyond that.',
      ),
      ...paragraphs.map((text) => el('p', { class: 'report-paragraph', text })),
    ]),
  ];
}

// ---------------------------------------------------------------------------
// 2 Key indicators
// ---------------------------------------------------------------------------

function indicatorPages(input: ReportInput): Page[] {
  if (input.snapshots.length === 0) {
    return [page([h(2, sectionHeading('indicators')), note('No parameter was reported.')])];
  }

  const cards = input.snapshots.map((snapshot) => {
    const card = indicatorCard(snapshot);
    const index = card.index;

    const rows: Array<[string, string, string]> = [
      [
        'Pre-mining baseline',
        formatIndex(card.baseline, index),
        `Mean of ${card.baselineZones} mined block${card.baselineZones === 1 ? '' : 's'}`,
      ],
      [
        `Latest (${card.year})`,
        formatIndex(card.latest, index),
        `Mean of ${card.latestZones} mined block${card.latestZones === 1 ? '' : 's'}`,
      ],
      [
        'Forest benchmark',
        formatIndex(card.forestBenchmark, index),
        'Reference forests, same year',
      ],
      [
        'vs active mine pit',
        signedDelta(card.pitDifference, index),
        card.pitValue === null
          ? 'No pit value this year'
          : `Pit read ${formatIndex(card.pitValue, index)}`,
      ],
      [
        'Leading block',
        card.leadingZone ?? MISSING,
        card.leadingValue === null ? '' : formatIndex(card.leadingValue, index),
      ],
    ];

    const body = el('tbody');
    for (const [label, value, hint] of rows) {
      body.appendChild(
        el('tr', {}, [
          el('th', { scope: 'row', text: label }),
          td(value, 'numeric'),
          td(hint, 'report-cell-hint'),
        ]),
      );
    }

    const children: Node[] = [
      h(3, indexLabel(index)),
      tableScroll(el('table', { class: 'report-table report-card-table' }, [body])),
      el('p', { class: 'report-note' }, [
        el('b', { text: 'vs own baseline ' }),
        formatRatio(card.baselineRatio),
        el('span', { text: ' · ' }),
        el('b', { text: `${forestRatioLabel(index)} ` }),
        formatRatio(card.forestRatio),
      ]),
    ];
    if (card.yearIsLowQuality) {
      children.push(
        note(
          'At least one zone fell below the valid-pixel threshold in this year, so read these '
          + 'figures alongside the trend rather than on their own.',
        ),
      );
    }

    return el('div', { class: 'report-card' }, children);
  });

  return [
    page([
      h(2, sectionHeading('indicators')),
      note(
        'Cohort figures are unweighted means across zones: each block is one rehabilitation '
        + 'outcome and counts once, regardless of area. South Dune is nine times the area of '
        + 'Bumamani, and an area-weighted figure would be South Dune’s own figure under a '
        + 'label claiming to describe four blocks.',
      ),
      el('div', { class: 'report-card-grid' }, cards),
      note(
        'For LST the forest comparison is the share of the pre-mining-to-forest temperature gap '
        + 'that has been closed, not a quotient: a ratio of Celsius values depends on the '
        + 'scale’s arbitrary zero and would be close to meaningless.',
      ),
    ]),
  ];
}

// ---------------------------------------------------------------------------
// 3 Trajectories
// ---------------------------------------------------------------------------

function trajectoryPages(input: ReportInput): Page[] {
  if (input.snapshots.length === 0) {
    return [page([h(2, sectionHeading('trajectories')), note('No parameter was reported.')])];
  }

  const threshold = input.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;
  let figureNumber = 0;

  return input.snapshots.map((snapshot, i) => {
    const years = yearsIn(input.period, snapshot.years);
    const cohort = cohortSeriesFrom({
      rows: snapshot.rowsUpTo,
      zones: patternZones(snapshot),
      years,
      threshold,
    });

    const children: Node[] = [];
    if (i === 0) {
      children.push(
        h(2, sectionHeading('trajectories')),
        note(
          `All charts cover ${input.period[0]}–${input.period[1]}. Ringed or dotted points `
          + 'mark years below the valid-pixel threshold; such values are shown, never dropped.',
        ),
      );
    }
    children.push(h(3, indexLabel(snapshot.index)));

    children.push(
      figure(
        cohortChart({
          index: snapshot.index,
          points: cohort,
          selectedYear: snapshot.statusYear,
          width: 640,
        }),
        `Fig. ${++figureNumber}.`,
        `Mean ${indexLabel(snapshot.index)} for the rehabilitated dunes, the reference forests `
        + 'and the active mine pit. Each line is the unweighted mean of its group’s zones; '
        + 'the band is the spread across those zones, not a confidence interval, so a wide band '
        + 'means the blocks disagree with each other. The pit is dashed: it is a contrast, not a '
        + 'zone under rehabilitation.',
      ),
    );

    children.push(
      figure(
        statusTimeSeriesChart(snapshot, 640),
        `Fig. ${++figureNumber}.`,
        `Mean ${indexLabel(snapshot.index)} per zone, ${snapshot.firstYear}–`
        + `${snapshot.statusYear}. Reference forests are the shaded min–max band with a `
        + "mean line; each mined zone's pre-mining baseline is its dashed horizontal line.",
      ),
    );

    const bars = baselineRatioBarChart(snapshot, 640);
    if (bars) {
      children.push(
        figure(
          bars,
          `Fig. ${++figureNumber}.`,
          snapshot.index === 'LST'
            ? 'Thermal baseline ratio (zone LST ÷ own pre-mining LST) in '
              + `${snapshot.statusYear}. Values above 1.0 are warmer than pre-mining.`
            : "Recovery against each mined zone's own pre-mining baseline in "
              + `${snapshot.statusYear}. Dashed lines mark the class thresholds `
              + `(${recoveryClassLegend()}); the solid line is the baseline level. `
              + RECOVERY_CLASS_NOTE,
          baselineRatioSummary(snapshot, snapshot.index),
        ),
      );
    }

    children.push(statusTable(snapshot));

    return page(children);
  });
}

// ---------------------------------------------------------------------------
// 4 Change detection
// ---------------------------------------------------------------------------

function changePages(input: ReportInput): Page[] {
  const pages: Page[] = [];
  const intervals = input.changeIntervalsToDraw;
  const changeMeta = input.meta?.change;

  const intro: Node[] = [
    h(2, sectionHeading('change')),
    note(
      changeMeta?.note
        ?? 'Each epoch is the median of the dry-season composites of the three years centred on '
          + 'it, so a single cloudy season cannot move it.',
    ),
  ];

  if (intervals.length === 0 || !changeMeta) {
    intro.push(
      note(
        'No change layers have been generated yet. Run the Earth Engine workflow in full mode '
        + 'to build them; this section will then carry one map page per interval and parameter, '
        + 'followed by the per-zone change table.',
      ),
    );
    return [page(intro)];
  }

  intro.push(
    thresholdNote(
      changeMeta,
      input.snapshots.map((s) => s.index),
    ),
  );
  pages.push(page(intro));

  for (const interval of intervals) {
    for (const snapshot of input.snapshots) {
      const index = snapshot.index;
      const available = changeIntervals(changeMeta, index).some(
        (i) => i.from === interval.from && i.to === interval.to,
      );
      if (!available) continue;

      const surfaceKey = `${index}:${interval.from}_${interval.to}`;
      /**
       * Absent from the map means the fetch is still in flight; present and
       * null means it came back empty. The two need different words: telling a
       * reader a layer "has not been generated" while it is still loading
       * would send them to re-run the engine for nothing.
       */
      const fetched = input.changeSurfaces.has(surfaceKey);
      const surface = input.changeSurfaces.get(surfaceKey) ?? null;
      const windows = surface?.epochWindows ?? changeMeta.epochWindows ?? {};
      const windowText = (epoch: number): string => {
        const years = windows[String(epoch)];
        if (!years?.length) return String(epoch);
        return years.length === 1
          ? String(years[0])
          : `${years[0]}–${years[years.length - 1]}`;
      };

      pages.push(
        mapSheet(
          buildMapPage({
            geo: input.geo,
            meta: input.meta,
            index,
            classes: changeSurfaceClasses(changeMeta, index),
            panels: [
              {
                label: `${interval.from} → ${interval.to}`,
                surface: surface ? { geojson: surface.geojson, classes: surface.classes } : null,
              },
            ],
            zones: snapshot.zones.map((z) => ({
              id: z.zoneId,
              name: z.zoneName,
              type: z.zoneType,
            })),
            allZones: input.allZones,
            zoneColors: input.zoneColors,
            zoneTypes: Object.fromEntries(snapshot.zones.map((z) => [z.zoneId, z.zoneType])),
            mode: 'change',
            yearA: interval.from,
            yearB: interval.to,
            figureNumber: `Change map · ${indexLabel(index)} ${interval.from}–${interval.to}`,
            extraSubtitles: [
              `Epochs: ${windowText(interval.from)} median against ${windowText(interval.to)} median.`,
              changeInverted(changeMeta, index)
                ? 'Warming is the degradation signal, so loss means a warmer surface and is red.'
                : 'Loss is a fall in vegetation and is brown; gain is green.',
              surface
                ? ''
                : fetched
                  ? 'The classified surface for this interval has not been generated, so only '
                    + 'the zone outlines are drawn.'
                  : 'Loading the classified surface for this interval; only the zone outlines '
                    + 'are drawn so far.',
            ].filter((line) => line !== ''),
            titleOverride: input.mapTitleOverride,
          }),
        ),
      );
    }

    pages.push(
      page([
        h(3, `Change by zone, ${interval.from} → ${interval.to}`),
        changeTable(input, interval),
      ]),
    );
  }

  return pages;
}

function thresholdNote(changeMeta: ChangeMeta, indices: IndexName[]): HTMLElement {
  const parts = indices
    .map((index) => {
      const t = changeMeta.thresholds?.[index];
      return t ? `${indexLabel(index)} ±${t.moderate} / ±${t.strong}` : null;
    })
    .filter((s): s is string => s !== null);

  return note(
    parts.length > 0
      ? `Class boundaries (moderate / strong): ${parts.join('; ')}. A value exactly on a boundary `
        + 'falls into the more severe class. A single cloudy year can move a one-year mean by '
        + 'more than the moderate threshold, which is why each epoch is a three-year median '
        + 'rather than a single year.'
      : 'The engine published no class thresholds for the reported parameters.',
  );
}

function changeTable(input: ReportInput, interval: ChangeInterval): HTMLElement {
  const rows = input.changeRows.filter(
    (row) => row.from === interval.from && row.to === interval.to,
  );
  if (rows.length === 0) {
    return note(
      input.loading?.changeStats
        ? `Loading the change statistics for ${interval.from}–${interval.to}.`
        : `No change statistics for ${interval.from}–${interval.to} have been published yet.`,
    );
  }

  const order = new Map(input.allZones.map((z, i) => [z.id, i]));
  const names = new Map(input.allZones.map((z) => [z.id, z.name]));
  const types = new Map(input.allZones.map((z) => [z.id, z.type]));

  const body = el('tbody');
  for (const snapshot of input.snapshots) {
    const index = snapshot.index;
    const forIndex = rows
      .filter((row) => row.index === index)
      .sort((a, b) => (order.get(a.zoneId) ?? 99) - (order.get(b.zoneId) ?? 99));

    for (const row of forIndex) {
      const { loss, stable, gain } = collapseClassPct(row.classPct);
      const type = types.get(row.zoneId);
      const nameCell: Array<Node | string> = [
        swatch(input.zoneColors[row.zoneId] ?? '#5F5F5A'),
        names.get(row.zoneId) ?? row.zoneId,
      ];
      if (type && type !== 'mined') {
        nameCell.push(
          el('span', { class: 'report-cell-hint', text: ` ${ZONE_TYPE_LABEL[type]}` }),
        );
      }
      body.appendChild(
        el('tr', {}, [
          el('td', {}, nameCell),
          td(indexLabel(index)),
          td(signedDelta(row.meanDelta, index), 'numeric'),
          td(formatPercent(loss), 'numeric'),
          td(formatPercent(stable), 'numeric'),
          td(formatPercent(gain), 'numeric'),
          td(formatCount(row.validPixels), 'numeric'),
        ]),
      );
    }
  }

  const anyInverted = input.snapshots.some((s) => changeInverted(input.meta?.change, s.index));

  return el('div', {}, [
    tableScroll(
      el('table', { class: 'report-table' }, [
        thead([
          ['Zone', false],
          ['Parameter', false],
          ['Mean Δ', true],
          ['% worse', true],
          ['% stable', true],
          ['% better', true],
          ['Valid px', true],
        ]),
        body,
      ]),
    ),
    note(
      'Mean Δ is in each parameter’s own units and sign'
      + (anyInverted
        ? ', so for LST a positive value is warming. The percentage columns already account for '
          + 'direction: "% worse" means warmer there. '
        : '. ')
      + 'The percentages are shares of each zone’s valid pixels, not of its full area, so a '
      + 'zone with a coverage gap still sums to 100 %. The five published classes are collapsed '
      + 'to three here; all five are in change_stats.json.',
    ),
  ]);
}

// ---------------------------------------------------------------------------
// 5 Matrices and net change
// ---------------------------------------------------------------------------

function matrixPages(input: ReportInput): Page[] {
  if (input.snapshots.length === 0) {
    return [page([h(2, sectionHeading('matrices')), note('No parameter was reported.')])];
  }
  const threshold = input.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;
  let figureNumber = 0;

  return input.snapshots.map((snapshot, i) => {
    const years = yearsIn(input.period, snapshot.years);
    const zones = patternZones(snapshot);
    const cells = matrixCellsFrom({ rows: snapshot.rowsUpTo, zones, years, threshold });
    const nets = netChangeRowsFrom({ rows: snapshot.rowsUpTo, zones, years, threshold });

    const inverted = lowerIsBetterIndex(snapshot.index);
    const palette = input.meta?.change?.palettes?.[snapshot.index];

    const children: Node[] = [];
    if (i === 0) {
      children.push(
        h(2, sectionHeading('matrices')),
        note(
          'The matrix shows every zone-year in the period as one tile, on the same colour ramp '
          + 'and domain the map uses. Grey tiles have no published value: either nothing was '
          + 'measured, or the engine withheld a mean computed from too few valid pixels. The '
          + 'blank cells are the point of the figure — a matrix drawn only from the rows '
          + 'that exist would show a half-measured zone as though it had been measured '
          + 'throughout.',
        ),
      );
    }
    children.push(h(3, indexLabel(snapshot.index)));

    children.push(
      figure(
        matrixChart({
          index: snapshot.index,
          cells,
          emphasis: null,
          selectedYear: snapshot.statusYear,
          width: 640,
        }),
        `Fig. M${++figureNumber}.`,
        `Mean ${indexLabel(snapshot.index)} per zone and year, `
        + `${input.period[0]}–${input.period[1]}. A dot marks a year below the valid-pixel `
        + 'threshold.',
      ),
    );

    children.push(
      figure(
        netChangeChart({
          index: snapshot.index,
          rows: nets,
          improveColor: palette?.[4] ?? (inverted ? '#2166AC' : '#276419'),
          declineColor: palette?.[0] ?? (inverted ? '#B2182B' : '#8C510A'),
          inverted,
          emphasis: null,
          width: 640,
        }),
        `Fig. M${++figureNumber}.`,
        `Net change in ${indexLabel(snapshot.index)} per zone across the period: the last `
        + 'good-quality year minus the first, with both years printed beside each bar. This is '
        + 'the difference between two endpoints, not a fitted rate; the trend column in section '
        + '3 is where a rate belongs. † marks a zone with no two good-quality years, where '
        + 'flagged years were used instead.',
      ),
    );

    return page(children);
  });
}

// ---------------------------------------------------------------------------
// 6 Accuracy and data quality
// ---------------------------------------------------------------------------

function qualityPages(input: ReportInput): Page[] {
  const pages: Page[] = [];
  const validation = input.validation;
  const quality = validation?.dataQuality;
  const pct = Math.round((input.meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD) * 100);
  const indices = input.snapshots.map((s) => s.index);

  // ---- per-year scenes and valid share ---------------------------------
  const first: Node[] = [
    h(2, sectionHeading('quality')),
    note(
      `A zone-year with under ${pct} % valid pixels after masking is flagged. Flagged values are `
      + 'shown, marked in the tables and figures, and never silently dropped. Below 5 % the mean '
      + 'is withheld entirely: at that point it describes cloud edges rather than the zone.',
    ),
    h(3, 'Scenes and valid-pixel share per year'),
  ];

  if (quality?.rows?.length) {
    const body = el('tbody');
    for (const row of quality.rows) {
      body.appendChild(
        el('tr', { class: row.lowQuality ? 'report-row-flagged' : '' }, [
          td(String(row.year), 'mono'),
          td(String(row.scenes), 'numeric'),
          td(
            row.validPixelPct === null ? MISSING : `${row.validPixelPct.toFixed(1)} %`,
            'numeric',
          ),
          td(row.lowQuality ? 'Flagged' : 'OK'),
          td(row.lowQualityZones.join(', ') || MISSING, 'report-cell-hint'),
        ]),
      );
    }
    first.push(
      tableScroll(
        el('table', { class: 'report-table' }, [
          thead([
            ['Year', false],
            ['Scenes', true],
            ['Valid pixels', true],
            ['Flag', false],
            ['Zones below threshold', false],
          ]),
          body,
        ]),
      ),
    );
    if (quality.note) first.push(note(quality.note));
  } else {
    first.push(
      note(
        validation === null && input.loading?.validation
          ? 'Loading validation.json.'
          : 'validation.json has not been generated, so the per-year table is unavailable. The '
            + 'scene list for the reported year is further on in this section.',
      ),
    );
  }
  pages.push(page(first));

  // ---- coverage ceiling and the sensor cross-check ----------------------
  const second: Node[] = [];
  const ceiling = quality?.coverageCeiling;
  if (ceiling && Object.keys(ceiling).length > 0) {
    const body = el('tbody');
    for (const [zoneId, perIndex] of Object.entries(ceiling)) {
      const gaps = perIndex.structuralGap ?? [];
      body.appendChild(
        el('tr', { class: gaps.length > 0 ? 'report-row-flagged' : '' }, [
          el('td', {}, [
            swatch(input.zoneColors[zoneId] ?? '#5F5F5A'),
            input.allZones.find((z) => z.id === zoneId)?.name ?? zoneId,
          ]),
          ...indices.map((index) => {
            const value = perIndex[index];
            return td(value === undefined ? MISSING : `${value.toFixed(1)} %`, 'numeric');
          }),
          td(gaps.length > 0 ? gaps.join(', ') : MISSING),
        ]),
      );
    }
    second.push(
      h(3, 'Coverage ceiling: the best valid share each zone ever reaches'),
      note(
        'This separates weather from a hole in the source data, which the per-year share alone '
        + 'cannot. A zone whose NDVI reaches 100 % in good years but whose LST never exceeds '
        + 'about a third is not a cloudy zone: the USGS Collection 2 Level-2 thermal band has no '
        + 'data over most of it, in every scene, before any cloud mask is applied. A series '
        + 'flagged here describes the measurable part of the zone, not the whole of it.',
      ),
      tableScroll(
        el('table', { class: 'report-table' }, [
          thead([
            ['Zone', false],
            ...indices.map((index) => [indexLabel(index), true] as [string, boolean]),
            ['Flagged as a structural gap', false],
          ]),
          body,
        ]),
      ),
    );
  }

  second.push(h(3, 'Landsat against Sentinel-2'));
  if (!validation || Object.keys(validation.perIndex ?? {}).length === 0) {
    second.push(
      note(
        validation === null && input.loading?.validation
          ? 'Loading the Sentinel-2 cross-check.'
          : 'The Sentinel-2 cross-check has not been generated. Run the Earth Engine workflow '
            + 'in full mode to produce validation.json.',
      ),
    );
  } else {
    const body = el('tbody');
    for (const index of indices) {
      const perIndex = validation.perIndex[index];
      if (!perIndex) continue;
      const overall = perIndex.overall;
      body.appendChild(
        el('tr', { class: 'report-row-strong' }, [
          td(indexLabel(index)),
          td('All zones'),
          td(String(overall.n), 'numeric'),
          td(overall.r === null ? MISSING : overall.r.toFixed(3), 'numeric'),
          td(overall.rmse === null ? MISSING : overall.rmse.toFixed(3), 'numeric'),
          td(signedDelta(overall.meanBias, index), 'numeric'),
        ]),
      );
      for (const [zoneId, agreement] of Object.entries(perIndex.perZone)) {
        body.appendChild(
          el('tr', {}, [
            td(''),
            el('td', {}, [
              swatch(input.zoneColors[zoneId] ?? '#5F5F5A'),
              input.allZones.find((z) => z.id === zoneId)?.name ?? zoneId,
            ]),
            td(String(agreement.n), 'numeric'),
            td(agreement.r === null ? MISSING : agreement.r.toFixed(3), 'numeric'),
            td(agreement.rmse === null ? MISSING : agreement.rmse.toFixed(3), 'numeric'),
            td(signedDelta(agreement.meanBias, index), 'numeric'),
          ]),
        );
      }
    }
    second.push(
      tableScroll(
        el('table', { class: 'report-table' }, [
          thead([
            ['Parameter', false],
            ['Zone', false],
            ['n years', true],
            ['r', true],
            ['RMSE', true],
            ['Mean bias', true],
          ]),
          body,
        ]),
      ),
      note(
        `${validation.note} ${validation.biasDirection ?? ''} The comparison starts in `
        + `${validation.startYear}, the first full year of ${validation.sensor}. RMSE and bias `
        + 'are reported together on purpose: a large RMSE with near-zero bias is scatter, while '
        + 'a large RMSE that is mostly bias is a systematic offset between the sensors, and the '
        + 'two call for different responses.',
      ),
      note(
        'Read the per-zone rows, not the All-zones row. The pooled correlation is computed '
        + 'across zones whose means are far apart, so it is dominated by the fact that forest '
        + 'is greener than bare dune — something the two sensors would agree on even if '
        + 'neither tracked a single zone through time. The per-zone correlations are the ones '
        + 'that say whether the two instruments follow the same year-to-year movement, and they '
        + 'are the weaker figures.',
      ),
    );
  }

  second.push(
    h(3, 'Classification accuracy'),
    note(
      PMLU_RULE_AVAILABLE
        ? 'A classification accuracy assessment is available and is reported above.'
        : 'Not assessed. A thematic accuracy assessment needs reference points collected '
          + 'independently of the imagery — field plots, or interpreted high-resolution '
          + 'photography — and none have been supplied. The Sentinel-2 comparison above is '
          + 'a cross-sensor agreement check between two continuous measurements of the same '
          + 'quantity; that is a different thing and is not a substitute for it. Deferred to '
          + `Phase 2. ${PMLU_PLACEHOLDER}.`,
    ),
  );
  pages.push(page(second));

  // ---- scenes and per-zone valid pixels for the reported year ----------
  const sceneBody = el('tbody');
  for (const scene of input.scenes) {
    sceneBody.appendChild(
      el('tr', {}, [
        td(scene.id, 'mono'),
        td(scene.date, 'mono'),
        td(scene.sensor),
        td(formatPercent(scene.cloudPct), 'numeric'),
      ]),
    );
  }

  pages.push(
    page([
      h(3, `Scenes used in the reported year (${input.scenes.length})`),
      input.scenes.length === 0
        ? note('No scene list is available for this year.')
        : tableScroll(
            el('table', { class: 'report-table' }, [
              thead([
                ['Scene ID', false],
                ['Date', false],
                ['Sensor', false],
                ['Cloud', true],
              ]),
              sceneBody,
            ]),
          ),
      zoneQualityTable(input),
    ]),
  );

  return pages;
}

function zoneQualityTable(input: ReportInput): HTMLElement {
  const snapshot = input.snapshots[0];
  if (!snapshot) return note('No parameter was reported.');

  const body = el('tbody');
  for (const z of snapshot.zones) {
    body.appendChild(
      el('tr', { class: z.lowQuality ? 'report-row-flagged' : '' }, [
        el('td', {}, [swatch(z.color), z.zoneName]),
        td(formatFraction(z.validFraction), 'numeric'),
        td(formatCount(z.validPixels), 'numeric'),
        td(formatCount(z.totalPixels), 'numeric'),
        td(z.lowQuality ? 'Low' : 'OK'),
      ]),
    );
  }

  return el('div', {}, [
    h(3, `Valid pixels per zone, ${indexLabel(snapshot.index)} ${snapshot.statusYear}`),
    tableScroll(
      el('table', { class: 'report-table' }, [
        thead([
          ['Zone', false],
          ['Valid %', true],
          ['Valid px', true],
          ['Total px', true],
          ['Flag', false],
        ]),
        body,
      ]),
    ),
  ]);
}

// ---------------------------------------------------------------------------
// 7 Statistical tests
// ---------------------------------------------------------------------------

function omnibusRow(label: string, test: OmnibusTest): HTMLElement {
  return el('tr', {}, [
    el('th', { scope: 'row', text: label }),
    td(String(test.k), 'numeric'),
    td(String(test.n), 'numeric'),
    td(test.statistic === null ? MISSING : test.statistic.toFixed(3), 'numeric'),
    td(test.p === null ? MISSING : formatPValue(test.p), 'numeric'),
    td(
      test.effectSize === null
        ? MISSING
        : `${test.effectSize.toFixed(3)} (${test.effectSizeName})`,
      'numeric',
    ),
  ]);
}

function postHocTable(postHoc: PostHoc, zoneNames: Map<string, string>): HTMLElement {
  const body = el('tbody');
  for (const pair of postHoc.pairs) {
    body.appendChild(
      el('tr', {}, [
        td(zoneNames.get(pair.a) ?? pair.a),
        td(zoneNames.get(pair.b) ?? pair.b),
        td(pair.p === null ? MISSING : formatPValue(pair.p), 'numeric'),
      ]),
    );
  }
  return tableScroll(
    el('table', { class: 'report-table' }, [
      thead([
        ['Zone A', false],
        ['Zone B', false],
        [`p${postHoc.adjustment ? ` (${postHoc.adjustment})` : ''}`, true],
      ]),
      body,
    ]),
  );
}

function testPages(input: ReportInput): Page[] {
  const tests = input.tests;
  if (!tests) {
    return [
      page([
        h(2, sectionHeading('tests')),
        note(
          input.loading?.tests
            ? 'Loading tests.json.'
            : 'tests.json has not been generated. Run the Earth Engine workflow in full mode to '
              + 'produce it; this section will then report Kruskal–Wallis with Dunn’s '
              + 'post-hoc comparisons, one-way ANOVA with Tukey HSD for comparison, and the '
              + 'rainfall correlations.',
        ),
      ]),
    ];
  }

  const zoneNames = new Map(input.allZones.map((z) => [z.id, z.name]));
  const pages: Page[] = [];

  const intro: Node[] = [
    h(2, sectionHeading('tests')),
    el('p', { class: 'report-warning' }, [el('strong', { text: 'Caveat. ' }), tests.caveat]),
    note(
      `${tests.scope ?? ''} Tests are reported at alpha = ${tests.alpha}. Both a non-parametric `
      + 'and a parametric test are given for the same comparison: Kruskal–Wallis is the one '
      + 'to read, and ANOVA is included only because the written study reports it, since '
      + 'zone-year means do not reliably satisfy its assumptions.',
    ),
  ];
  if (tests.excluded?.reason) {
    intro.push(
      note(
        `Excluded: ${(tests.excluded.pairs ?? []).map((p) => p.join(' × ')).join(', ')}. `
        + tests.excluded.reason,
      ),
    );
  }
  pages.push(page(intro));

  for (const snapshot of input.snapshots) {
    const perIndex: IndexTests | undefined = tests.perIndex[snapshot.index];
    if (!perIndex) continue;

    const children: Node[] = [
      h(3, `${indexLabel(snapshot.index)}: differences between zones`),
      tableScroll(
        el('table', { class: 'report-table' }, [
          thead([
            ['Test', false],
            ['k zones', true],
            ['n', true],
            ['Statistic', true],
            ['p', true],
            ['Effect size', true],
          ]),
          el('tbody', {}, [
            omnibusRow('Kruskal–Wallis', perIndex.kruskalWallis),
            omnibusRow('One-way ANOVA', perIndex.anova),
          ]),
        ]),
      ),
    ];

    const letters = perIndex.dunn.letters ?? {};
    if (Object.values(letters).some((l) => l !== '')) {
      const body = el('tbody');
      for (const zoneId of perIndex.zones) {
        body.appendChild(
          el('tr', {}, [
            td(zoneNames.get(zoneId) ?? zoneId),
            td(String(perIndex.yearsPerZone[zoneId] ?? MISSING), 'numeric'),
            td(letters[zoneId] || MISSING, 'mono'),
          ]),
        );
      }
      children.push(
        h(4, 'Groupings'),
        tableScroll(
          el('table', { class: 'report-table' }, [
            thead([
              ['Zone', false],
              ['Years', true],
              ['Group', false],
            ]),
            body,
          ]),
        ),
      );
    } else {
      children.push(
        note(
          'No groupings are published for this parameter: the omnibus test did not find an '
          + 'overall difference between zones, so a post-hoc separation would imply a finding '
          + 'the test does not support.',
        ),
      );
    }

    children.push(h(4, 'Dunn’s pairwise comparisons'), postHocTable(perIndex.dunn, zoneNames));
    if (perIndex.dunn.note) children.push(note(perIndex.dunn.note));
    children.push(h(4, 'Tukey HSD, for comparison'), postHocTable(perIndex.tukeyHsd, zoneNames));
    if (perIndex.tukeyHsd.note) children.push(note(perIndex.tukeyHsd.note));
    children.push(
      el('p', { class: 'report-note' }, [el('strong', { text: 'Caveat. ' }), tests.caveat]),
    );

    pages.push(page(children));
  }

  if (tests.correlations.length > 0) {
    pages.push(
      page([
        h(3, 'Correlations'),
        note(
          'Computed on the study-area mean per year, not per zone, and rainfall is the '
          + 'October–March season total.',
        ),
        correlationTable(tests.correlations),
        el('p', { class: 'report-note' }, [el('strong', { text: 'Caveat. ' }), tests.caveat]),
      ]),
    );
  }

  return pages;
}

function correlationTable(rows: CorrelationRow[]): HTMLElement {
  const fixed = (value: number | null | undefined): string =>
    value === null || value === undefined || !Number.isFinite(value)
      ? MISSING
      : value.toFixed(3);
  const p = (value: number | null | undefined): string =>
    value === null || value === undefined ? MISSING : formatPValue(value);

  const body = el('tbody');
  for (const row of rows) {
    body.appendChild(
      el('tr', {}, [
        td(`${row.x} × ${row.y}`),
        td(row.years.length === 2 ? `${row.years[0]}–${row.years[1]}` : MISSING, 'mono'),
        td(String(row.spearman?.n ?? row.pearson?.n ?? MISSING), 'numeric'),
        td(fixed(row.spearman?.rho), 'numeric'),
        td(p(row.spearman?.p), 'numeric'),
        td(fixed(row.pearson?.r), 'numeric'),
        td(p(row.pearson?.p), 'numeric'),
      ]),
    );
  }

  return tableScroll(
    el('table', { class: 'report-table' }, [
      thead([
        ['Pair', false],
        ['Years', false],
        ['n', true],
        ['Spearman ρ', true],
        ['p', true],
        ['Pearson r', true],
        ['p', true],
      ]),
      body,
    ]),
  );
}

// ---------------------------------------------------------------------------
// 8 Rainfall context
// ---------------------------------------------------------------------------

function rainfallPages(input: ReportInput): Page[] {
  const chirps = input.meta?.chirps;
  const rows = input.chirps;
  const children: Node[] = [h(2, sectionHeading('rainfall'))];

  if (rows.length === 0) {
    children.push(note('No rainfall series is available: chirps.json has not been generated.'));
    return [page(children)];
  }

  children.push(
    note(
      `One regional series for the whole study area, never per zone: `
      + `${chirps?.collection ?? 'CHIRPS'} is gridded at about 5 km, which is coarser than every `
      + 'zone here, so a per-zone rainfall figure would be the same number repeated under '
      + 'different labels. Season totals are '
      + `${chirps?.season?.label ?? 'October (previous year) to March'}, against the `
      + `${chirps?.baselineYears?.[0] ?? 1991}–${chirps?.baselineYears?.[1] ?? 2020} `
      + 'climatology for the same season.',
    ),
  );

  if (input.rainfallFigure) {
    children.push(
      figure(
        input.rainfallFigure,
        'Fig. R1.',
        'Season rainfall total and its anomaly against the climatology. Rainfall is context for '
        + 'the vegetation record, not a driver fitted to it: a dry season depresses greenness '
        + 'without the land having degraded, which is why the trajectories in section 3 should '
        + 'be read against this figure.',
      ),
    );
  }

  const body = el('tbody');
  for (const row of [...rows].sort((a, b) => b.year - a.year)) {
    body.appendChild(
      el('tr', { class: row.preliminary ? 'report-row-flagged' : '' }, [
        td(String(row.year), 'mono'),
        td(row.rainfallMm === null ? MISSING : row.rainfallMm.toFixed(0), 'numeric'),
        td(
          row.anomalyPct === null
            ? MISSING
            : `${row.anomalyPct > 0 ? '+' : ''}${row.anomalyPct.toFixed(1)} %`,
          'numeric',
        ),
        td(row.regime ?? MISSING),
        td(row.preliminary ? 'Preliminary' : ''),
      ]),
    );
  }

  children.push(
    tableScroll(
      el('table', { class: 'report-table' }, [
        thead([
          ['Season', false],
          ['Total (mm)', true],
          ['Anomaly', true],
          ['Regime', false],
          ['', false],
        ]),
        body,
      ]),
    ),
  );

  const preliminary = rows.find((row) => row.preliminary);
  if (preliminary) {
    children.push(
      note(
        `The ${preliminary.year} season is preliminary: it comes from the near-real-time product `
        + 'and its value can still be revised. It is shown because withholding the most recent '
        + 'season would leave the reader without the context for the most recent imagery.',
      ),
    );
  }
  if (chirps?.citation) children.push(note(chirps.citation));

  return [page(children)];
}

// ---------------------------------------------------------------------------
// 9 Limitations, 10 Outlook, 11 Conclusion
// ---------------------------------------------------------------------------

function limitationsPages(input: ReportInput): Page[] {
  const lines = proseLines(input.cover.limitations);
  return [
    page([
      h(2, sectionHeading('limitations')),
      lines.length === 0
        ? note('No limitations were recorded. This section should not be left empty.')
        : el('ul', { class: 'report-list' }, lines.map((text) => el('li', { text }))),
    ]),
  ];
}

function outlookPages(input: ReportInput): Page[] {
  const children: Node[] = [
    h(2, sectionHeading('outlook')),
    el('p', { class: 'report-warning' }, [
      el('strong', { text: 'Trend extrapolation, not a process model. ' }),
      'A straight least-squares line through the years since rehabilitation, extended forward '
      + 'with 95 % prediction intervals. It assumes the next decade behaves like the last, which '
      + 'rainfall alone makes unlikely, and it knows nothing about canopy closure, species '
      + 'turnover or the physical limits of the index. Nothing here is a projection of ecological '
      + 'recovery; it is an arithmetic continuation of past values.',
    ]),
  ];
  if (input.outlook) children.push(input.outlook);
  else children.push(note('No zone has enough good-quality years for a trend to be extended.'));
  return [page(children)];
}

function conclusionPages(input: ReportInput): Page[] {
  const lines = proseLines(input.cover.conclusion);
  const children: Node[] = [h(2, sectionHeading('conclusion'))];

  if (lines.length === 0) {
    children.push(
      note(
        'This section is for the author’s own conclusion and has been left blank. It is '
        + 'deliberately not generated: section 1 states what the measures show, and what to '
        + 'conclude from that is a judgement this app should not make on the author’s '
        + 'behalf.',
      ),
    );
  } else {
    for (const text of lines) children.push(el('p', { class: 'report-paragraph', text }));
  }

  children.push(
    el('div', { class: 'report-signoff' }, [
      el('p', {
        class: 'report-signoff-line',
        text: `Prepared by: ${input.cover.preparedBy || MISSING}`,
      }),
      el('p', { class: 'report-signoff-meta' }, [
        input.cover.institution || MISSING,
        el('span', { text: ' · ' }),
        input.cover.date || MISSING,
      ]),
    ]),
  );

  return [page(children)];
}

// ---------------------------------------------------------------------------
// Methods appendix
// ---------------------------------------------------------------------------

function methodsPage(input: ReportInput): Page {
  const meta = input.meta;
  const index = input.snapshots[0]?.index ?? 'NDVI';
  const pct = Math.round((meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD) * 100);

  const children: Node[] = [
    h(2, 'Methods and sources'),
    el('dl', { class: 'report-definitions' }, [
      el('dt', { text: 'Imagery' }),
      el('dd', { text: (meta?.collection ?? []).join(', ') || 'Landsat Collection 2 Level-2' }),
      el('dt', { text: 'Season' }),
      el('dd', {
        text: `${seasonWindowLabel()} of each year, as a ${meta?.composite ?? 'median'} composite.`,
      }),
      el('dt', { text: 'Cloud rule' }),
      el('dd', { text: meta?.cloudRule ?? 'QA_PIXEL masking' }),
      el('dt', { text: 'Harmonisation' }),
      el('dd', {
        text: meta?.harmonisedToOLI
          ? 'Landsat 5/7 reflectance harmonised to OLI (Roy et al., 2016).'
          : 'No cross-sensor harmonisation applied.',
      }),
      el('dt', { text: 'Zones' }),
      el('dd', {
        text:
          `Buffered ${Math.abs(meta?.edgeBufferM ?? 30)} m inward to drop mixed edge pixels; `
          + 'water masked out.',
      }),
      el('dt', { text: 'Parameter formula' }),
      el('dd', { text: INDEX_FORMULA[index] }),
      el('dt', { text: 'Recovery vs forest' }),
      el('dd', { text: 'Zone mean ÷ mean of the reference forests in the same year.' }),
      el('dt', { text: 'Recovery vs baseline' }),
      el('dd', {
        text: meta?.baseline
          ? `Zone mean ÷ that zone's own mean over good-quality years in `
            + `${meta.baseline.years[0]}–${meta.baseline.years[1]}.`
          : "Zone mean ÷ that zone's own pre-mining mean.",
      }),
      el('dt', { text: 'Rehabilitation year' }),
      el('dd', { text: meta?.rehabRule ?? 'Inferred from the imagery.' }),
      el('dt', { text: 'Contrast zones' }),
      el('dd', {
        text:
          'The active mine pit and the tailings storage facility are measured and charted, but '
          + 'excluded from every recovery measure: neither is land under rehabilitation, and '
          + 'counting either would drag the cohort mean down with ground that was never '
          + 'rehabilitated.',
      }),
      el('dt', { text: 'Data quality' }),
      el('dd', {
        text:
          `Flagged below ${pct} % valid pixels; withheld entirely below 5 %, where a mean is `
          + 'computed from so few pixels that it describes cloud edges rather than the zone.',
      }),
      el('dt', { text: 'Trend' }),
      el('dd', {
        text:
          "Sen's slope for the rate and the Mann-Kendall test for significance, both "
          + 'non-parametric; reported only with four or more good-quality years.',
      }),
    ]),
    h(3, 'Data files'),
    el('ul', { class: 'report-list' }, [
      el('li', {
        text: 'meta.json — study design, palettes, inferred rehabilitation years, baselines.',
      }),
      el('li', {
        text: 'stats.json — zonal mean, SD and valid-pixel counts per zone, year and parameter.',
      }),
      el('li', {
        text: 'change_stats.json — per-zone mean delta and class shares per interval.',
      }),
      el('li', { text: 'tests.json — the statistical tests in section 7.' }),
      el('li', {
        text:
          'validation.json — the Sentinel-2 cross-check and the data-quality tables in '
          + 'section 6.',
      }),
      el('li', { text: 'chirps.json — the rainfall series in section 8.' }),
      el('li', { text: 'scenes.json — the scene list per year.' }),
    ]),
    h(3, 'Sources'),
    el('ul', { class: 'report-list' }, [
      el('li', { text: DATA_CREDIT }),
      el('li', {
        text:
          'Zone and boundary layers: Base Titanium operations map (2024), digitised by the '
          + 'author.',
      }),
      el('li', {
        text:
          'Roy, D.P. et al. (2016). Characterization of Landsat-7 to Landsat-8 reflective '
          + 'wavelength and normalized difference vegetation index continuity. Remote Sensing of '
          + 'Environment, 185, 57–70.',
      }),
      el('li', {
        text:
          'Huete, A.R. (1988). A soil-adjusted vegetation index (SAVI). Remote Sensing of '
          + 'Environment, 25(3), 295–309.',
      }),
      el('li', {
        text:
          meta?.chirps?.citation
          ?? 'Climate Hazards Center Infrared Precipitation with Stations version 3, '
            + 'doi:10.15780/G2JQ0P (2025).',
      }),
    ]),
    h(3, 'Citation'),
    note(citationText(input)),
    note('This app is independent and not affiliated with Base Titanium.'),
  ];

  return page(children);
}

function citationText(input: ReportInput): string {
  const year = new Date().getFullYear();
  const version = input.meta?.generatedAt ? ` Data version ${input.meta.generatedAt}.` : '';
  return (
    `${input.cover.preparedBy} (${year}). ${input.cover.title}. `
    + `${input.cover.institution}.${version}`
  );
}

// ---------------------------------------------------------------------------
// Shared: the per-zone table used in section 3
// ---------------------------------------------------------------------------

function statusTable(snapshot: StatusSnapshot): HTMLElement {
  const index = snapshot.index;
  const body = el('tbody');

  for (const z of snapshot.zones) {
    body.appendChild(
      el('tr', { class: z.lowQuality ? 'report-row-flagged' : '' }, [
        el('td', {}, [swatch(z.color), z.zoneName]),
        td(z.phaseLabel),
        td(formatMeanSd(z.mean, z.sd, index), 'numeric'),
        td(formatFraction(z.validFraction), 'numeric'),
        td(formatRatio(z.baselineRatio), 'numeric'),
        td(formatRatio(z.forestRatio), 'numeric'),
        td(signedDelta(z.changeSinceRehab, index), 'numeric'),
        td(formatSlope(z.slope, index), 'numeric'),
        td(z.trend ? formatPValue(z.trend.p) : MISSING, 'numeric'),
        td(z.recoveryClass?.label ?? MISSING),
      ]),
    );
  }

  const notes: Node[] = [
    note(
      'Trend is Sen’s slope from the inferred rehabilitation start to the reported year, '
      + 'with the Mann-Kendall p-value; both are blank where fewer than four good-quality years '
      + 'are available. A contrast zone has no baseline ratio, no rehabilitation phase and no '
      + 'recovery class, because none of the three means anything for ground that is not under '
      + 'rehabilitation.',
    ),
  ];
  if (index === 'NDVI' || index === 'SAVI') {
    notes.unshift(
      el('p', { class: 'report-note' }, [
        el('strong', { text: 'Recovery classes. ' }),
        `${recoveryClassLegend()}. ${RECOVERY_CLASS_NOTE}`,
      ]),
    );
  }

  return el('div', {}, [
    h(4, `Per-zone detail, ${snapshot.statusYear}`),
    tableScroll(
      el('table', { class: 'report-table' }, [
        thead([
          ['Zone', false],
          [`Phase in ${snapshot.statusYear}`, false],
          ['Mean ± SD', true],
          ['Valid', true],
          ['vs baseline', true],
          ['vs forest', true],
          ['Δ since rehab', true],
          ['Trend/yr', true],
          ['MK p', true],
          ['Class', false],
        ]),
        body,
      ]),
    ),
    ...notes,
    zoneSentences(snapshot),
  ]);
}

/** One sentence per mined zone, so the table has a readable counterpart. */
function zoneSentences(snapshot: StatusSnapshot): HTMLElement {
  const wrap = el('div', { class: 'report-sentences' });
  for (const zone of snapshot.zones.filter((z: StatusRow) => z.zoneType === 'mined')) {
    const block = el('p', { class: 'report-sentence' }, [
      el('strong', {}, [swatch(zone.color), zone.zoneName]),
      ' ',
      zoneStatusSentence(zone, snapshot.index, snapshot.statusYear),
    ]);
    const trend = zoneTrendSentence(zone, snapshot.index);
    if (trend) block.append(' ', trend);
    wrap.appendChild(block);
  }
  return wrap;
}
