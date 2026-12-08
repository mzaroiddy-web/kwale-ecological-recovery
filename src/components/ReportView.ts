/**
 * Renders a finished report into a print-ready document.
 *
 * Screen and print are the same DOM: the print stylesheet hides the app shell
 * and the toolbar and lets this flow onto pages, so what is previewed is what
 * is printed. Figures stay SVG, so they stay sharp at any page size.
 */

import { DATA_CREDIT, LOW_QUALITY_THRESHOLD, STUDY, seasonWindowLabel } from '../config/app';
import { INDEX_FORMULA } from '../config/palette';
import type { ZoneType } from '../config/zones';
import { RECOVERY_CLASS_NOTE, recoveryClassLegend, type ReportSectionId } from '../config/report';
import { baselineRatioBarChart, baselineRatioSummary, statusTimeSeriesChart } from '../charts/reportFigures';
import type { GeoBundle } from '../services/geoData';
import type { IndexName, MetaResponse, Scene, SurfaceClass } from '../services/IndexService';
import { buildMapPage } from './ReportMapPage';
import { createMapFigure, createMapLegend } from '../report/mapFigure';
import { scopeSentence, zoneStatusSentence, zoneTrendSentence } from '../report/narrative';
import { formatPValue } from '../report/stats';
import type { StatusSnapshot } from '../report/snapshot';
import type { ChangeReport } from '../report/change';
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

export interface ReportContext {
  meta: MetaResponse | null;
  geo: GeoBundle | null;
  /** Author's replacement for the generated map title, when they typed one. */
  mapTitleOverride?: string;
  /** Classified index surface for the status year, if one was loaded. */
  surface?: { geojson: unknown; classes: SurfaceClass[] } | null;
  /** Surface from the baseline period, for the inset comparison. */
  baselineSurface?: { geojson: unknown; classes: SurfaceClass[] } | null;
  baselineSurfaceYear?: number | null;
  scenes: Scene[];
  zoneColors: Record<string, string>;
  sections: Set<ReportSectionId>;
  /** Every selectable zone, so the title can say "all zones". */
  allZones?: Array<{ id: string; name: string; type: ZoneType }>;
  /** The two surfaces a change report compares. */
  changeSurfaces?: Array<{ geojson: unknown; classes: SurfaceClass[] } | null>;
}

function h(level: 2 | 3, text: string, cls = ''): HTMLElement {
  return el(level === 2 ? 'h2' : 'h3', { class: cls, text });
}

function td(text: string, cls = ''): HTMLElement {
  return el('td', { class: cls, text });
}

function signedDelta(value: number | null, index: IndexName): string {
  if (value === null || !Number.isFinite(value)) return MISSING;
  const formatted = formatIndex(value, index);
  return value > 0 ? `+${formatted}` : formatted;
}

// ---------------------------------------------------------------------------
// Status report
// ---------------------------------------------------------------------------

export function renderStatusReport(
  snapshot: StatusSnapshot,
  context: ReportContext,
): HTMLElement {
  const doc = el('article', { class: 'report-doc' });
  const { meta, sections } = context;
  const threshold = meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD;
  const pct = Math.round(threshold * 100);

  // ---- cover -------------------------------------------------------------
  const cover = el('header', { class: 'report-cover' }, [
    el('p', { class: 'report-kicker', text: 'Kwale Ecological Recovery — Status Report' }),
    el('h1', {
      class: 'report-title',
      text: `Recovery status of mined dunes, Kwale: ${seasonWindowLabel()} ${snapshot.statusYear}`,
    }),
    el('p', {
      class: 'report-scope',
      text: scopeSentence(seasonWindowLabel(), snapshot.statusYear, snapshot.firstYear),
    }),
    el('dl', { class: 'report-meta' }, [
      el('dt', { text: 'Author' }),
      el('dd', { text: `${STUDY.author}${STUDY.confirmed ? '' : ' (to confirm)'}` }),
      el('dt', { text: 'Institution' }),
      el('dd', { text: `${STUDY.institution}${STUDY.confirmed ? '' : ' (to confirm)'}` }),
      el('dt', { text: 'Parameter' }),
      el('dd', { text: snapshot.index === 'LST' ? 'LST (°C)' : snapshot.index }),
      el('dt', { text: 'Generated' }),
      el('dd', { text: new Date().toISOString().slice(0, 10) }),
      el('dt', { text: 'Data version' }),
      el('dd', { class: 'mono', text: meta?.generatedAt ?? 'unknown' }),
    ]),
  ]);
  doc.appendChild(cover);

  if (snapshot.statusYearIsLowQuality) {
    doc.appendChild(
      el('p', { class: 'report-warning' }, [
        el('strong', { text: 'Low data quality. ' }),
        `At least one zone had under ${pct} % valid pixels in ${snapshot.statusYear}. ` +
          (snapshot.nearestGoodYear !== null
            ? `The nearest year with full coverage is ${snapshot.nearestGoodYear}. `
            : '') +
          'Read the status alongside the trend rather than on its own.',
      ]),
    );
  }

  // ---- 2. status summary -------------------------------------------------
  if (sections.has('summary')) {
    const summary = el('section', { class: 'report-section' }, [h(2, 'Status summary')]);
    for (const zone of snapshot.zones.filter((z) => z.zoneType === 'mined')) {
      const block = el('p', { class: 'report-sentence' }, [
        el('strong', {}, [swatch(zone.color), zone.zoneName]),
        ' ',
        zoneStatusSentence(zone, snapshot.index, snapshot.statusYear),
      ]);
      const trend = zoneTrendSentence(zone, snapshot.index);
      if (trend) block.append(' ', trend);
      summary.appendChild(block);
    }
    for (const zone of snapshot.zones.filter((z) => z.zoneType === 'reference')) {
      summary.appendChild(
        el('p', { class: 'report-sentence report-sentence-muted' }, [
          zoneStatusSentence(zone, snapshot.index, snapshot.statusYear),
        ]),
      );
    }
    doc.appendChild(summary);
  }

  // ---- 3. status table ---------------------------------------------------
  if (sections.has('table')) {
    doc.appendChild(statusTable(snapshot));
  }

  // ---- 4. figures --------------------------------------------------------
  if (sections.has('figures')) {
    doc.appendChild(
      buildMapPage({
        geo: context.geo,
        meta: context.meta,
        index: snapshot.index,
        classes: context.surface?.classes ?? [],
        panels: [{ label: String(snapshot.statusYear), surface: context.surface ?? null }],
        zones: snapshot.zones.map((z) => ({ id: z.zoneId, name: z.zoneName, type: z.zoneType })),
        allZones: context.allZones ?? [],
        zoneColors: context.zoneColors,
        zoneTypes: Object.fromEntries(snapshot.zones.map((z) => [z.zoneId, z.zoneType])),
        mode: 'status',
        year: snapshot.statusYear,
        lowQualityValidPercent: lowestValidPercent(snapshot, threshold),
        figureNumber: 'Fig. 1.',
        titleOverride: context.mapTitleOverride,
      }),
    );
    doc.appendChild(statusFigures(snapshot, context, 2));
  }

  // ---- 5. data quality ---------------------------------------------------
  if (sections.has('quality')) {
    doc.appendChild(qualitySection(snapshot, context));
  }

  // ---- 6. methods --------------------------------------------------------
  if (sections.has('methods')) {
    doc.appendChild(methodsSection(meta, snapshot.index, true));
  }

  return doc;
}

function statusTable(snapshot: StatusSnapshot): HTMLElement {
  const index = snapshot.index;
  const body = el('tbody');

  for (const z of snapshot.zones) {
    const tr = el('tr', {});
    tr.append(
      el('td', {}, [swatch(z.color), z.zoneName]),
      td(z.phaseLabel),
      td(formatMeanSd(z.mean, z.sd, index), 'numeric'),
      td(formatFraction(z.validFraction), 'numeric'),
      td(z.scenesUsed === null ? MISSING : String(z.scenesUsed), 'numeric'),
      td(formatRatio(z.baselineRatio), 'numeric'),
      td(formatRatio(z.forestRatio), 'numeric'),
      td(signedDelta(z.changeSincePrevious, index), 'numeric'),
      td(signedDelta(z.changeSinceRehab, index), 'numeric'),
      td(formatSlope(z.slope, index), 'numeric'),
      td(z.trend ? formatPValue(z.trend.p) : MISSING, 'numeric'),
      td(z.recoveryClass?.label ?? MISSING),
    );
    body.appendChild(tr);
  }

  const table = el('table', { class: 'report-table' }, [
    el('thead', {}, [
      el('tr', {}, [
        el('th', { scope: 'col', text: 'Zone' }),
        el('th', { scope: 'col', text: `Phase in ${snapshot.statusYear}` }),
        el('th', { scope: 'col', class: 'numeric', text: 'Mean ± SD' }),
        el('th', { scope: 'col', class: 'numeric', text: 'Valid' }),
        el('th', { scope: 'col', class: 'numeric', text: 'Scenes' }),
        el('th', { scope: 'col', class: 'numeric', text: 'vs baseline' }),
        el('th', { scope: 'col', class: 'numeric', text: 'vs forest' }),
        el('th', { scope: 'col', class: 'numeric', text: 'Δ prev. yr' }),
        el('th', { scope: 'col', class: 'numeric', text: 'Δ since rehab' }),
        el('th', { scope: 'col', class: 'numeric', text: 'Trend/yr' }),
        el('th', { scope: 'col', class: 'numeric', text: 'MK p' }),
        el('th', { scope: 'col', text: 'Class' }),
      ]),
    ]),
    body,
  ]);

  const notes: Node[] = [
    el('p', {
      class: 'report-note',
      text:
        'Δ prev. yr is the change since the previous good-quality year. Trend is Sen’s ' +
        'slope from the inferred rehabilitation start to this year, with the Mann-Kendall ' +
        'p-value; both are blank where fewer than four good-quality years are available.',
    }),
  ];

  if (index === 'NDVI' || index === 'SAVI') {
    notes.unshift(
      el('p', { class: 'report-note' }, [
        el('strong', { text: 'Recovery classes. ' }),
        `${recoveryClassLegend()}. ${RECOVERY_CLASS_NOTE}`,
      ]),
    );
  }

  return el('section', { class: 'report-section' }, [
    h(2, 'Status table'),
    el('div', { class: 'report-table-scroll' }, [table]),
    ...notes,
  ]);
}

/** The thinnest zone's valid share, for the low-quality subtitle line. */
function lowestValidPercent(snapshot: StatusSnapshot, threshold: number): number | null {
  const fractions = snapshot.zones
    .map((z) => z.validFraction)
    .filter((f): f is number => f !== null);
  if (fractions.length === 0) return null;
  const lowest = Math.min(...fractions);
  return lowest < threshold ? lowest * 100 : null;
}

function statusFigures(
  snapshot: StatusSnapshot,
  context: ReportContext,
  startNumber = 1,
): HTMLElement {
  const section = el('section', { class: 'report-section' }, [h(2, 'Figures')]);
  const { geo, surface, baselineSurface, zoneColors } = context;
  const figNo = (offset: number) => `Fig. ${startNumber + offset}.`;

  // ---- status-year map with baseline inset -------------------------------
  const fig1 = el('figure', { class: 'report-figure' });
  const mapWrap = el('div', { class: 'report-map-wrap' });

  if (geo) {
    const main = createMapFigure({
      width: 520,
      height: 420,
      surface: surface?.geojson,
      classes: surface?.classes,
      zones: geo.zones,
      zoneColors,
      studyArea: geo.studyArea,
      water: geo.water,
      furniture: true,
      title: `${snapshot.index} ${snapshot.statusYear}`,
    });
    mapWrap.appendChild(main);

    if (baselineSurface) {
      const inset = el('div', { class: 'report-map-inset' }, [
        el('span', {
          class: 'label',
          text: `Baseline ${context.baselineSurfaceYear ?? ''}`.trim(),
        }),
        createMapFigure({
          width: 180,
          height: 150,
          surface: baselineSurface.geojson,
          classes: baselineSurface.classes,
          zones: geo.zones,
          zoneColors,
          studyArea: geo.studyArea,
          furniture: false,
          title: 'Baseline period',
        }),
      ]);
      mapWrap.appendChild(inset);
    }
  }

  fig1.appendChild(mapWrap);
  if (surface?.classes?.length) {
    fig1.appendChild(createMapLegend(surface.classes, snapshot.index));
  }
  fig1.appendChild(
    el('figcaption', { class: 'report-caption' }, [
      el('b', { text: `${figNo(0)} ` }),
      `${snapshot.index} in ${snapshot.statusYear}, classified into the palette classes, with ` +
        'zone outlines. ' +
        (baselineSurface
          ? `Inset: the same area in ${context.baselineSurfaceYear}, within the pre-mining baseline period. `
          : '') +
        'Drawn from the same vector layers the map uses; no basemap is reproduced.',
    ]),
  );
  section.appendChild(fig1);

  // ---- series to the status year -----------------------------------------
  const fig2 = el('figure', { class: 'report-figure' });
  const plotHost = el('div', { class: 'report-plot' });
  plotHost.appendChild(statusTimeSeriesChart(snapshot, 640));
  fig2.append(
    plotHost,
    el('figcaption', { class: 'report-caption' }, [
      el('b', { text: `${figNo(1)} ` }),
      `Mean ${snapshot.index} per zone, ${snapshot.firstYear}–${snapshot.statusYear}. ` +
        'Later years are not drawn. Reference forests are the shaded min–max band with a ' +
        "mean line; each mined zone's pre-mining baseline is its dashed horizontal line. " +
        `The vertical rule marks the status year (${snapshot.statusYear}).`,
    ]),
  );
  section.appendChild(fig2);

  // ---- baseline ratio bars -----------------------------------------------
  const bars = baselineRatioBarChart(snapshot, 640);
  if (bars) {
    const fig3 = el('figure', { class: 'report-figure' });
    const barHost = el('div', { class: 'report-plot' });
    barHost.appendChild(bars);
    fig3.append(
      barHost,
      el('figcaption', { class: 'report-caption' }, [
        el('b', { text: `${figNo(2)} ` }),
        snapshot.index === 'LST'
          ? `Thermal baseline ratio (zone LST ÷ own pre-mining LST) in ${snapshot.statusYear}. Values above 1.0 are warmer than pre-mining; 1.0 marks pre-mining surface temperature.`
          : `Recovery against each mined zone's own pre-mining baseline in ${snapshot.statusYear}. ` +
            `Dashed lines mark the class thresholds (${recoveryClassLegend()}); the solid line is ` +
            'the baseline level. ' + RECOVERY_CLASS_NOTE,
      ]),
      el('p', { class: 'sr-only', text: baselineRatioSummary(snapshot, snapshot.index) }),
    );
    section.appendChild(fig3);
  }

  return section;
}

function qualitySection(snapshot: StatusSnapshot, context: ReportContext): HTMLElement {
  const section = el('section', { class: 'report-section' }, [
    h(2, `Data quality, ${snapshot.statusYear}`),
  ]);

  const zoneBody = el('tbody');
  for (const z of snapshot.zones) {
    const tr = el('tr', {});
    tr.append(
      el('td', {}, [swatch(z.color), z.zoneName]),
      td(formatFraction(z.validFraction), 'numeric'),
      td(formatCount(z.validPixels), 'numeric'),
      td(formatCount(z.totalPixels), 'numeric'),
      td(z.lowQuality ? 'Low' : 'OK'),
    );
    zoneBody.appendChild(tr);
  }

  section.appendChild(
    el('div', { class: 'report-table-scroll' }, [
      el('table', { class: 'report-table' }, [
        el('thead', {}, [
          el('tr', {}, [
            el('th', { scope: 'col', text: 'Zone' }),
            el('th', { scope: 'col', class: 'numeric', text: 'Valid %' }),
            el('th', { scope: 'col', class: 'numeric', text: 'Valid px' }),
            el('th', { scope: 'col', class: 'numeric', text: 'Total px' }),
            el('th', { scope: 'col', text: 'Flag' }),
          ]),
        ]),
        zoneBody,
      ]),
    ]),
  );

  const sceneBody = el('tbody');
  for (const scene of context.scenes) {
    const tr = el('tr', {});
    tr.append(
      td(scene.id, 'mono'),
      td(scene.date, 'mono'),
      td(scene.sensor),
      td(formatPercent(scene.cloudPct), 'numeric'),
    );
    sceneBody.appendChild(tr);
  }

  section.appendChild(h(3, `Scenes used (${context.scenes.length})`));
  if (context.scenes.length === 0) {
    section.appendChild(
      el('p', { class: 'report-note', text: 'No scene list is available for this year.' }),
    );
  } else {
    section.appendChild(
      el('div', { class: 'report-table-scroll' }, [
        el('table', { class: 'report-table' }, [
          el('thead', {}, [
            el('tr', {}, [
              el('th', { scope: 'col', text: 'Scene ID' }),
              el('th', { scope: 'col', text: 'Date' }),
              el('th', { scope: 'col', text: 'Sensor' }),
              el('th', { scope: 'col', class: 'numeric', text: 'Cloud' }),
            ]),
          ]),
          sceneBody,
        ]),
      ]),
    );
  }

  return section;
}

function methodsSection(
  meta: MetaResponse | null,
  index: IndexName,
  isStatus: boolean,
): HTMLElement {
  const section = el('section', { class: 'report-section' }, [h(2, 'Methods')]);
  const pct = Math.round((meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD) * 100);

  section.appendChild(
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
        text: `Buffered ${Math.abs(meta?.edgeBufferM ?? 30)} m inward to drop mixed edge pixels; water masked out.`,
      }),
      el('dt', { text: 'Parameter formula' }),
      el('dd', { text: INDEX_FORMULA[index] }),
      el('dt', { text: 'Recovery vs forest' }),
      el('dd', { text: 'Zone mean ÷ mean of the reference forests in the same year.' }),
      el('dt', { text: 'Recovery vs baseline' }),
      el('dd', {
        text: meta?.baseline
          ? `Zone mean ÷ that zone's own mean over good-quality years in ${meta.baseline.years[0]}–${meta.baseline.years[1]}.`
          : "Zone mean ÷ that zone's own pre-mining mean.",
      }),
      el('dt', { text: 'Rehabilitation year' }),
      el('dd', { text: meta?.rehabRule ?? 'Inferred from the imagery.' }),
      el('dt', { text: 'Trend' }),
      el('dd', {
        text:
          "Sen's slope for the rate and the Mann-Kendall test for significance, both " +
          'non-parametric; reported only with four or more good-quality years.',
      }),
    ]),
  );

  const limitations = [
    'Rehabilitation years marked as inferred are estimated from the imagery, not taken from company records.',
    `A zone-year with under ${pct} % valid pixels is flagged; such values are shown, not dropped, and should be read with caution.`,
    'NDVI saturates at high cover, so differences between dense canopies are compressed.',
    'The reference forests are closed-canopy and the dune blocks were not, so recovery against the forests understates recovery relative to what the dunes were before mining.',
    'Zone boundaries were digitised from a Base Titanium operations map (2024) and carry digitising error.',
  ];
  if (isStatus) {
    limitations.push(
      'A single year can reflect that season’s rainfall; read status alongside the trend and CHIRPS anomalies.',
    );
  }

  section.append(
    h(3, 'Limitations'),
    el(
      'ul',
      { class: 'report-list' },
      limitations.map((text) => el('li', { text })),
    ),
    h(3, 'Sources'),
    el('ul', { class: 'report-list' }, [
      el('li', { text: DATA_CREDIT }),
      el('li', { text: 'Zone and boundary layers: Base Titanium operations map (2024), digitised by the author.' }),
      el('li', {
        text: 'Roy, D.P. et al. (2016). Characterization of Landsat-7 to Landsat-8 reflective wavelength and normalized difference vegetation index continuity. Remote Sensing of Environment, 185, 57–70.',
      }),
      el('li', {
        text: 'Huete, A.R. (1988). A soil-adjusted vegetation index (SAVI). Remote Sensing of Environment, 25(3), 295–309.',
      }),
      el('li', {
        text: 'Funk, C. et al. (2015). The climate hazards infrared precipitation with stations (CHIRPS) — a new environmental record for monitoring extremes. Scientific Data, 2, 150066.',
      }),
    ]),
    h(3, 'Citation'),
    el('p', { class: 'report-note', text: citationText(meta) }),
    el('p', {
      class: 'report-note',
      text: 'This app is independent and not affiliated with Base Titanium.',
    }),
  );

  return section;
}

function citationText(meta: MetaResponse | null): string {
  const year = new Date().getFullYear();
  const version = meta?.generatedAt ? ` Data version ${meta.generatedAt}.` : '';
  const confirm = STUDY.confirmed ? '' : ' [Author and institution to confirm.]';
  return (
    `${STUDY.author} (${year}). Kwale Ecological Recovery: NDVI, SAVI, Land Surface Temperature ` +
    `and CHIRPS monitoring of rehabilitated mineral sands dunes, Kwale County, Kenya. ` +
    `${STUDY.institution}.${version}${confirm}`
  );
}

// ---------------------------------------------------------------------------
// Change report
// ---------------------------------------------------------------------------

export function renderChangeReport(report: ChangeReport, context: ReportContext): HTMLElement {
  const doc = el('article', { class: 'report-doc' });
  const { meta, sections } = context;
  const pct = Math.round((meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD) * 100);
  const index = report.index;

  doc.appendChild(
    el('header', { class: 'report-cover' }, [
      el('p', { class: 'report-kicker', text: 'Kwale Ecological Recovery — Change Report' }),
      el('h1', {
        class: 'report-title',
        text: `Change in mined dune ${index === 'LST' ? 'surface temperature' : 'vegetation'}, Kwale: ${report.fromYear} to ${report.toYear}`,
      }),
      el('p', {
        class: 'report-scope',
        text:
          `Compares the ${seasonWindowLabel()} dry season of ${report.fromYear} with ` +
          `${report.toYear}. Both years are composites of all clear Landsat scenes in that window.`,
      }),
      el('dl', { class: 'report-meta' }, [
        el('dt', { text: 'Author' }),
        el('dd', { text: `${STUDY.author}${STUDY.confirmed ? '' : ' (to confirm)'}` }),
        el('dt', { text: 'Institution' }),
        el('dd', { text: `${STUDY.institution}${STUDY.confirmed ? '' : ' (to confirm)'}` }),
        el('dt', { text: 'Parameter' }),
        el('dd', { text: index === 'LST' ? 'LST (°C)' : index }),
        el('dt', { text: 'Generated' }),
        el('dd', { text: new Date().toISOString().slice(0, 10) }),
        el('dt', { text: 'Data version' }),
        el('dd', { class: 'mono', text: meta?.generatedAt ?? 'unknown' }),
      ]),
    ]),
  );

  if (report.anyLowQuality) {
    doc.appendChild(
      el('p', { class: 'report-warning' }, [
        el('strong', { text: 'Low data quality. ' }),
        `At least one zone had under ${pct} % valid pixels in one of the two years. A change ` +
          'measured against a thin year may reflect coverage rather than surface change.',
      ]),
    );
  }

  if (sections.has('summary')) {
    const summary = el('section', { class: 'report-section' }, [h(2, 'Summary')]);
    for (const r of report.rows.filter((x) => x.zoneType === 'mined')) {
      if (r.change === null) {
        summary.appendChild(
          el('p', {
            class: 'report-sentence',
            text: `${r.zoneName} cannot be compared: one of the two years has no valid data.`,
          }),
        );
        continue;
      }
      const direction = r.change > 0 ? 'rose' : r.change < 0 ? 'fell' : 'did not change';
      summary.appendChild(
        el('p', { class: 'report-sentence' }, [
          el('strong', {}, [swatch(r.color), r.zoneName]),
          ` ${direction} from ${formatIndex(r.fromMean, index)} in ${report.fromYear} to ` +
            `${formatIndex(r.toMean, index)} in ${report.toYear} ` +
            `(${signedDelta(r.change, index)}${index === 'LST' ? '' : ` ${index}`})` +
            (r.forestRatioChange !== null
              ? `, and from ${formatRatio(r.fromForestRatio)} to ${formatRatio(r.toForestRatio)} of the reference-forest level.`
              : '.'),
        ]),
      );
    }
    doc.appendChild(summary);
  }

  if (sections.has('figures')) {
    doc.appendChild(
      buildMapPage({
        geo: context.geo,
        meta: context.meta,
        index,
        classes: context.surface?.classes ?? context.changeSurfaces?.[0]?.classes ?? [],
        panels: [
          { label: String(report.fromYear), surface: context.changeSurfaces?.[0] ?? null },
          { label: String(report.toYear), surface: context.changeSurfaces?.[1] ?? null },
        ],
        zones: report.rows.map((r) => ({ id: r.zoneId, name: r.zoneName, type: r.zoneType })),
        allZones: context.allZones ?? [],
        zoneColors: context.zoneColors,
        zoneTypes: Object.fromEntries(report.rows.map((r) => [r.zoneId, r.zoneType])),
        mode: 'two-year',
        yearA: report.fromYear,
        yearB: report.toYear,
        figureNumber: 'Fig. 1.',
        titleOverride: context.mapTitleOverride,
      }),
    );
  }

  if (sections.has('table')) {
    const body = el('tbody');
    for (const r of report.rows) {
      const tr = el('tr', {});
      tr.append(
        el('td', {}, [swatch(r.color), r.zoneName]),
        td(r.zoneType === 'mined' ? 'Mined' : 'Reference'),
        td(formatIndex(r.fromMean, index), 'numeric'),
        td(formatIndex(r.toMean, index), 'numeric'),
        td(signedDelta(r.change, index), 'numeric'),
        td(r.relativeChange === null ? MISSING : formatPercent(r.relativeChange * 100), 'numeric'),
        td(formatRatio(r.fromForestRatio), 'numeric'),
        td(formatRatio(r.toForestRatio), 'numeric'),
        td(r.fromLowQuality || r.toLowQuality ? 'Low' : 'OK'),
      );
      body.appendChild(tr);
    }

    doc.appendChild(
      el('section', { class: 'report-section' }, [
        h(2, 'Change table'),
        el('div', { class: 'report-table-scroll' }, [
          el('table', { class: 'report-table' }, [
            el('thead', {}, [
              el('tr', {}, [
                el('th', { scope: 'col', text: 'Zone' }),
                el('th', { scope: 'col', text: 'Type' }),
                el('th', { scope: 'col', class: 'numeric', text: String(report.fromYear) }),
                el('th', { scope: 'col', class: 'numeric', text: String(report.toYear) }),
                el('th', { scope: 'col', class: 'numeric', text: 'Change' }),
                el('th', { scope: 'col', class: 'numeric', text: 'Relative' }),
                el('th', { scope: 'col', class: 'numeric', text: `vs forest ${report.fromYear}` }),
                el('th', { scope: 'col', class: 'numeric', text: `vs forest ${report.toYear}` }),
                el('th', { scope: 'col', text: 'Quality' }),
              ]),
            ]),
            body,
          ]),
        ]),
        el('p', {
          class: 'report-note',
          text:
            'The forest ratio removes the part of a change that both the mined zones and the ' +
            'reference forests share, such as a wetter or drier season.',
        }),
      ]),
    );
  }

  if (sections.has('methods')) {
    doc.appendChild(methodsSection(meta, index, false));
  }

  return doc;
}
