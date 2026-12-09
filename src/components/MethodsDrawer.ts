/**
 * Methods drawer: the study's method statement, kept beside the figures so a
 * reader can check how a number was produced.
 *
 * Content comes from meta.json and scenes.json rather than hard-coded text, so
 * the drawer always describes what the engine actually did.
 */

import { CHIRPS_CITATION, LAYER_SOURCES, LOW_QUALITY_THRESHOLD, MONTH_ABBR, seasonWindowLabel } from '../config/app';
import { INDEX_DOMAIN, INDEX_FORMULA } from '../config/palette';
import type { AppController } from '../state/controller';
import { formatIndex, formatPercent } from '../utils/format';
import { el, replace } from '../ui/dom';

export function MethodsDrawer(controller: AppController): HTMLElement[] {
  const backdrop = el('div', { class: 'methods-backdrop' });
  backdrop.hidden = true;
  backdrop.addEventListener('click', () => controller.setMethodsOpen(false));

  const close = el('button', { type: 'button', text: 'Close' });
  close.addEventListener('click', () => controller.setMethodsOpen(false));

  const content = el('div', { class: 'methods-content' });

  const drawer = el(
    'aside',
    {
      class: 'methods-drawer',
      id: 'methods-drawer',
      role: 'dialog',
      'aria-modal': 'false',
      'aria-label': 'Methods',
      tabindex: '-1',
    },
    [
      el('div', { class: 'methods-head' }, [
        el('h2', { text: 'Methods' }),
        close,
      ]),
      content,
    ],
  );
  drawer.hidden = true;

  drawer.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') controller.setMethodsOpen(false);
  });

  const render = () => {
    const state = controller.state;
    const meta = state.meta;
    const pct = Math.round((meta?.lowQualityThreshold ?? LOW_QUALITY_THRESHOLD) * 100);
    const [b0, b1] = state.chirpsBaselineYears;

    const sections: Node[] = [];

    sections.push(
      section('Data source', [
        definitions([
          ['Optical & thermal', meta ? meta.collection.join(', ') : 'awaiting meta.json'],
          [
            'Rainfall',
            meta?.chirps
              ? `${meta.chirps.collection}${meta.chirps.version ? ` (v${meta.chirps.version})` : ''}`
              : 'UCSB-CHC/CHIRPS/V3/PENTAD (v3.0)',
          ],
          ['Rainfall citation', meta?.chirps?.citation ?? CHIRPS_CITATION],
          ['Resolution', 'Landsat 30 m (surface reflectance & LST); CHIRPS ~5.5 km'],
          [
            'Basemap',
            'OpenFreeMap "positron" vector style (OpenMapTiles, OpenStreetMap data); ' +
              'Esri World Imagery for the imagery backdrop. Context only: no measurement ' +
              'in this app is taken from either.',
          ],
          ['Processing', 'Google Earth Engine, server-side; this front end only reads results'],
          ['Provenance', state.isSample ? 'SAMPLE DATA — synthetic values from the mock service' : state.sourceLabel],
        ]),
      ]),
    );

    sections.push(
      section('Season window', [
        el('p', {
          text: meta
            ? `${MONTH_ABBR[meta.season.startMonth - 1]}–${MONTH_ABBR[meta.season.endMonth - 1]} of each year, ` +
              `${state.years[0]}–${state.years[state.years.length - 1]}. ` +
              'The dry-season window limits phenological variation between years, so a change in NDVI, SAVI, or LST is more likely to reflect a change in cover than in rainfall timing.'
            : `${seasonWindowLabel()} of each year, ${state.years[0]}–${state.years[state.years.length - 1]}.`,
        }),
      ]),
    );

    sections.push(
      section('Cloud rule', [
        el('p', { text: meta?.cloudRule ?? 'awaiting meta.json' }),
      ]),
    );

    sections.push(
      section('Compositing', [
        el('p', {
          text:
            `Per-pixel ${meta?.composite ?? 'median'} across all scenes that pass the cloud rule in the ` +
            'season window. The median resists residual cloud and haze better than a mean. ' +
            'Water bodies in water.geojson are masked and excluded from every statistic.',
        }),
      ]),
    );

    sections.push(
      section('Parameters & formulas', [
        el('div', { class: 'formula', text: INDEX_FORMULA.NDVI }),
        el('div', { class: 'formula', text: INDEX_FORMULA.SAVI }),
        el('div', { class: 'formula', text: INDEX_FORMULA.LST }),
        el('div', { class: 'formula', text: INDEX_FORMULA.CHIRPS }),
        el('p', {
          class: 'hint',
          text:
            'SAVI uses soil-adjustment factor L = 0.5 for partially bare dunes. LST converts Landsat ' +
            'Collection 2 Level-2 thermal bands (ST_B6 / ST_B10) to °C. CHIRPS measures the ' +
            'October (previous year) to March season rainfall total for the study area as a whole, ' +
            `against the mean of that same window over ${b0}–${b1}. It is one regional series: CHIRPS ` +
            'cells are wider than most zones, so a per-zone value would carry no extra information. ' +
            'Map display domains are clamped: ' +
            `NDVI ${formatIndex(INDEX_DOMAIN.NDVI[0])} to ${formatIndex(INDEX_DOMAIN.NDVI[1])}, ` +
            `SAVI ${formatIndex(INDEX_DOMAIN.SAVI[0])} to ${formatIndex(INDEX_DOMAIN.SAVI[1])}, ` +
            `LST ${formatIndex(INDEX_DOMAIN.LST[0], 'LST')} to ${formatIndex(INDEX_DOMAIN.LST[1], 'LST')}.`,
        }),
      ]),
    );

    sections.push(
      section('Recovery measures', [
        el('div', {
          class: 'formula',
          text: 'forest ratio = mined zone mean ÷ mean of reference forest means, same year',
        }),
        el('div', {
          class: 'formula',
          text: 'baseline ratio = mined zone mean ÷ that zone’s own pre-mining mean',
        }),
        el('p', {
          class: 'hint',
          text:
            'A forest ratio of 1.0 means the mined zone matches the reference forests that year ' +
            '(removing shared inter-annual rainfall and sensor variation). For LST, disturbed bare sand ' +
            'sits above 1.0 and cools toward 1.0 as canopy returns.',
        }),
        el('p', {
          class: 'hint',
          text: meta?.baseline
            ? `The pre-mining baseline window is ${meta.baseline.years[0]}–${meta.baseline.years[1]}, ` +
              'averaged over good-quality years only. ' + meta.baseline.note
            : 'The engine has not published baseline means yet.',
        }),
      ]),
    );

    sections.push(
      section('Rehabilitation year', [
        el('p', {
          class: 'hint',
          text:
            meta?.rehabRule ??
            'Inferred from the imagery when zones.geojson records no rehabilitation year.',
        }),
        el('p', {
          class: 'hint',
          text:
            'A zone with no detected year is shown as "not yet detected" rather than given a ' +
            'date: it is still being stripped, or has not yet held its gain long enough.',
        }),
      ]),
    );

    sections.push(
      section('Trend estimation', [
        el('p', {
          class: 'hint',
          text:
            "Sen's slope (the median of all pairwise slopes) is reported per mined zone from its " +
            'rehabilitation year onwards. It is non-parametric and robust to the occasional ' +
            'cloud-affected year. Years with no valid data are omitted rather than interpolated.',
        }),
      ]),
    );

    sections.push(
      section('Data quality', [
        el('p', {
          class: 'hint',
          text:
            `A zone-year is flagged "low data quality" when fewer than ${pct} % of its pixels are valid ` +
            'after masking. Flagged values are shown, ringed in the figures and marked in the table, ' +
            'never silently dropped.',
        }),
      ]),
    );

    sections.push(
      section('Index layer', [
        el('p', {
          class: 'hint',
          text:
            meta?.vectors?.note ??
            'The index is served as classified vector polygons rather than raster tiles.',
        }),
        meta?.vectors
          ? el('p', {
              class: 'hint',
              text:
                `Shading is drawn without outlines and is non-interactive, so zone clicks still ` +
                `open the info card. Zone detail is cut at ${meta.vectors.analysisScaleM} m and the ` +
                `surrounding study area at ${meta.vectors.contextScaleM} m; polygons smaller than ` +
                'two pixels are dropped and the rest simplified at half the cut scale. These are ' +
                'display choices only and do not affect any statistic.',
            })
          : null,
      ].filter((n) => n !== null) as Node[]),
    );

    sections.push(
      section('Change detection', (() => {
        const change = meta?.change;
        if (!change) {
          return [
            el('p', {
              class: 'hint',
              text:
                'No change layers have been generated yet. Run the engine in full mode to build '
                + 'them.',
            }),
          ];
        }
        const thresholdText = Object.entries(change.thresholds ?? {})
          .map(([index, t]) =>
            t ? `${index} ±${t.moderate} / ±${t.strong}` : null,
          )
          .filter(Boolean)
          .join('; ');
        const invertedIndices = Object.entries(change.inverted ?? {})
          .filter(([, flipped]) => flipped)
          .map(([index]) => index);
        return [
          el('p', { class: 'hint', text: change.note ?? '' }),
          el('p', {
            class: 'hint',
            text:
              `Epochs: ${(change.epochs ?? []).join(', ')}, each the median of the `
              + `${(change.epochHalfWidth ?? 1) * 2 + 1} dry seasons centred on it and clipped `
              + 'to the years on record. A single cloudy season can move a one-year mean by '
              + 'more than the moderate threshold, which is why an epoch is a multi-year '
              + 'median rather than a single year.',
          }),
          thresholdText
            ? el('p', {
                class: 'hint',
                text:
                  `Class boundaries (moderate / strong): ${thresholdText}. A value exactly on a `
                  + 'boundary falls into the more severe class.',
              })
            : null,
          invertedIndices.length > 0
            ? el('p', {
                class: 'hint',
                text:
                  `For ${invertedIndices.join(' and ')} the sign is flipped before classing, `
                  + 'because warming is the degradation signal: "loss" there means a warmer '
                  + 'surface, and it is coloured red.',
              })
            : null,
          el('p', {
            class: 'hint',
            text:
              'The percentages in the change table are shares of each zone’s valid pixels, '
              + 'not of its full area, so a zone with a coverage gap still sums to 100 %.',
          }),
        ].filter((n) => n !== null) as Node[];
      })()),
    );

    sections.push(
      section('Boundary sources', [
        definitions([
          ['Study area', LAYER_SOURCES.studyArea],
          ['Mining lease', LAYER_SOURCES.miningLease],
          ['Analysis zones', LAYER_SOURCES.zones],
          ['Water bodies', LAYER_SOURCES.water],
          ['Tailings facility', LAYER_SOURCES.tsf],
        ]),
        el('p', {
          class: 'hint',
          text:
            'The active mine pit and the tailings storage facility are analysed and charted as ' +
            'contrasts, but they are excluded from every recovery measure: a pit still being ' +
            'worked has not begun recovering, and a tailings facility is engineered ' +
            'infrastructure rather than rehabilitated land. Neither is counted into the mined ' +
            'cohort mean or given a rehabilitation year.',
        }),
      ]),
    );

    sections.push(section('Scenes used', [sceneList(controller)]));

    replace(content, sections);
  };

  const renderIfOpen = () => {
    if (controller.state.methodsOpen) render();
  };

  controller.store.watch(
    (s) => s.methodsOpen,
    (open) => {
      drawer.hidden = !open;
      backdrop.hidden = !open;
      if (open) {
        render();
        drawer.focus();
      }
    },
  );

  controller.store.watch((s) => s.meta, renderIfOpen);
  controller.store.watch((s) => s.scenes, renderIfOpen);
  controller.store.watch((s) => s.scenesStatus, renderIfOpen);

  return [backdrop, drawer];
}

function section(title: string, children: Node[]): HTMLElement {
  return el('section', { class: 'methods-section' }, [el('h3', { text: title }), ...children]);
}

function definitions(pairs: Array<[string, string]>): HTMLElement {
  const list = el('dl', { class: 'definition-list' });
  for (const [term, value] of pairs) {
    list.append(el('dt', { text: term }), el('dd', { text: value }));
  }
  return list;
}

/** Per-year scene ids and dates, exactly as reported by the engine. */
function sceneList(controller: AppController): HTMLElement {
  const state = controller.state;
  const host = el('div', { class: 'scene-years' });

  if (state.scenesStatus === 'loading' && Object.keys(state.scenes).length === 0) {
    host.appendChild(el('p', { class: 'hint', text: 'Loading scene lists…' }));
    return host;
  }
  if (state.scenesStatus === 'error') {
    host.appendChild(
      el('p', { class: 'hint', text: `Scene lists unavailable: ${state.scenesError ?? 'request failed'}` }),
    );
    return host;
  }

  for (const year of state.years) {
    const scenes = state.scenes[year];
    if (!scenes) continue;

    const details = el('details', { class: 'scene-year', open: year === state.year || null });
    details.appendChild(
      el('summary', {
        text: `${year} — ${scenes.length} scene${scenes.length === 1 ? '' : 's'}`,
      }),
    );

    if (scenes.length === 0) {
      details.appendChild(
        el('p', { class: 'hint', text: 'No scene passed the cloud rule this season.' }),
      );
    } else {
      const list = el('ul', { class: 'scene-list' });
      for (const scene of scenes) {
        list.appendChild(
          el('li', {}, [
            el('span', { class: 'scene-id', text: scene.id }),
            el('span', { text: `${scene.date} · ${scene.sensor} · cloud ${formatPercent(scene.cloudPct)}` }),
          ]),
        );
      }
      details.appendChild(list);
    }

    host.appendChild(details);
  }

  if (host.children.length === 0) {
    host.appendChild(el('p', { class: 'hint', text: 'No scene lists have been requested yet.' }));
  }

  return host;
}
