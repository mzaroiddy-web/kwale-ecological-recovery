/**
 * Browser checks that the unit suite cannot make.
 *
 * vitest runs in node with no DOM, so nothing in src/**\/*.test.ts can answer
 * "does the collapsed legend cover the scale bar", "are the basemap's tiles
 * actually requested", or "is the attribution control empty". Each of those
 * has been false in this app at some point while every unit test passed, so
 * they are checked here against a real rendered page instead.
 *
 * Usage:
 *   npm run build && npm run preview
 *   node scripts/verify-ui.mjs [url]
 *
 * Exits non-zero if any check fails, and writes screenshots next to the repo
 * in .ui-shots/ for eyeballing.
 */
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';

const TARGET = process.argv[2] ?? 'http://localhost:4173/kwale-ecological-recovery/';
const SHOTS = '.ui-shots';

const failures = [];
const notes = [];
const check = (name, ok, detail = '') => {
  (ok ? notes : failures).push(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` -- ${detail}` : ''}`);
};

mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

const hosts = new Set();
page.on('request', (r) => {
  try {
    hosts.add(new URL(r.url()).host);
  } catch {
    /* data: and blob: urls */
  }
});
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

await page.goto(TARGET, { waitUntil: 'load', timeout: 90_000 });
for (const label of ['Start exploring', 'Skip', 'Close']) {
  const button = page.getByRole('button', { name: label });
  if (await button.count()) {
    try {
      await button.first().click({ timeout: 1200 });
    } catch {
      /* the dialog may already be gone */
    }
  }
}
await page.waitForTimeout(8000);

/** Rectangles of the legend against the two controls it must never cover. */
const overlap = () =>
  page.evaluate(() => {
    const rect = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const r = node.getBoundingClientRect();
      // A zero-area box covers nothing, whatever its coordinates say.
      return r.width > 0 && r.height > 0 ? r : null;
    };
    const hits = (a, b) =>
      !!a && !!b && !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
    const panel = rect('.legend-panel');
    const tab = rect('.legend-tab');
    const scale = rect('.maplibregl-ctrl-scale');
    const attribution = rect('.maplibregl-ctrl-attrib');
    const visible = (selector) => {
      const node = document.querySelector(selector);
      return node ? getComputedStyle(node).visibility === 'visible' : false;
    };
    return {
      coversScale: hits(panel, scale) || hits(tab, scale),
      coversAttribution: hits(panel, attribution) || hits(tab, attribution),
      hasScale: !!scale,
      hasAttribution: !!attribution,
      panelVisible: visible('.legend-panel'),
      expanded: document.querySelector('.legend-tab')?.getAttribute('aria-expanded'),
      controls: document.querySelector('.legend-tab')?.getAttribute('aria-controls'),
      attributionText: document.querySelector('.maplibregl-ctrl-attrib-inner')?.textContent ?? '',
    };
  });

// ---- collapsed ------------------------------------------------------------
const collapsed = await overlap();
await page.screenshot({ path: `${SHOTS}/legend-collapsed.png` });

check('scale bar is rendered at all', collapsed.hasScale);
check('attribution is rendered at all', collapsed.hasAttribution);
check('collapsed legend does not cover the scale bar', !collapsed.coversScale);
check('collapsed legend does not cover the attribution', !collapsed.coversAttribution);
check('collapsed panel is not painted', !collapsed.panelVisible);
check('tab reports itself collapsed', collapsed.expanded === 'false');
check('tab points at the panel it controls', collapsed.controls === 'legend-panel');
check(
  'attribution names the basemap provider',
  /OpenFreeMap/i.test(collapsed.attributionText) && /OpenStreetMap/i.test(collapsed.attributionText),
  collapsed.attributionText.slice(0, 80),
);
check(
  'attribution names the data source',
  /Landsat/i.test(collapsed.attributionText) && /CHIRPS/i.test(collapsed.attributionText),
);

// ---- the L shortcut and the expanded panel --------------------------------
await page.locator('.map-region canvas').first().click({ position: { x: 360, y: 400 } });
await page.keyboard.press('l');
await page.waitForTimeout(700);
const opened = await overlap();
const focused = await page.evaluate(() => document.activeElement?.id ?? '');
await page.screenshot({ path: `${SHOTS}/legend-open.png` });

check('L opens the panel', opened.expanded === 'true');
check('opened panel is painted', opened.panelVisible);
check('focus moves into the panel', focused === 'surface-visible', `focus was "${focused}"`);
check('open legend still clears the scale bar', !opened.coversScale);
check('open legend still clears the attribution', !opened.coversAttribution);

await page.locator('.legend-tab').click();
await page.waitForTimeout(700);
check('the tab closes it again', (await overlap()).expanded === 'false');

// ---- mobile bottom sheet ---------------------------------------------------
await page.setViewportSize({ width: 390, height: 780 });
await page.waitForTimeout(1500);
const mobile = await overlap();
await page.screenshot({ path: `${SHOTS}/legend-mobile.png` });
check('collapsed sheet does not cover the scale bar', !mobile.coversScale);
check('collapsed sheet does not cover the attribution', !mobile.coversAttribution);

// ---- basemaps --------------------------------------------------------------
await page.setViewportSize({ width: 1440, height: 900 });
await page.waitForTimeout(1200);
check(
  'the light basemap fetches OpenFreeMap tiles',
  [...hosts].some((h) => h.includes('openfreemap')),
  [...hosts].join(', '),
);
check(
  'the light basemap fetches no Esri tiles',
  ![...hosts].some((h) => h.includes('arcgisonline')),
);

await page.locator('.basemap-toggle button', { hasText: 'Imagery' }).click();
await page.waitForTimeout(4500);
const imageryAttribution = await page.evaluate(
  () => document.querySelector('.maplibregl-ctrl-attrib-inner')?.textContent ?? '',
);
await page.screenshot({ path: `${SHOTS}/basemap-imagery.png` });
check(
  'imagery fetches Esri tiles',
  [...hosts].some((h) => h.includes('arcgisonline')),
);
check('imagery credits Esri', /Esri/i.test(imageryAttribution));
check('imagery drops the OpenFreeMap credit', !/OpenFreeMap/i.test(imageryAttribution));

// ---- years come from the data ---------------------------------------------
await page.locator('.basemap-toggle button', { hasText: 'Light' }).click();
await page.waitForTimeout(1500);
const years = await page.evaluate(async () => {
  const meta = await fetch(new URL('data/meta.json', document.baseURI).href).then((r) => r.json());
  const text = (s) => document.querySelector(s)?.textContent ?? '';
  return {
    first: meta.years[0],
    last: meta.years[meta.years.length - 1],
    presets: [...document.querySelectorAll('.period-presets button')].map((b) => b.textContent),
    to: document.querySelector('#period-to')?.value,
    subtitle: text('.header-subtitle'),
    caption: text('.figure-caption'),
  };
});
const span = `${years.first}–${years.last}`;
check('the full-record preset shows the delivered range', years.presets[0]?.includes(span), years.presets.join(' | '));
check('the period box ends at the newest season', String(years.to) === String(years.last));
check('the subtitle shows the delivered range', years.subtitle.includes(span));
check('the Fig. 1 caption shows the delivered range', years.caption.includes(span));

// ---- the control rail is actually reachable --------------------------------
/*
 * The collapsed legend dock is a 300px box parked at a negative x, which puts
 * it straight over the rail. It had no pointer-events rule, so it ate every
 * click there and SAVI, LST and CHIRPS were simply dead. Nothing in the unit
 * suite can see that: it is a question about hit-testing in a laid-out page.
 * So: ask the document what it would actually hand the click to, and then
 * click for real.
 */
const rail = await page.evaluate(() => {
  const group = document.querySelector('[aria-label="Ecological parameter"]');
  if (!group) return null;
  const buttons = [...group.querySelectorAll('button')];
  return {
    clipped: group.scrollWidth > group.clientWidth + 1,
    width: `${group.scrollWidth} into ${group.clientWidth}`,
    obscured: buttons
      .filter((b) => {
        const r = b.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) !== b;
      })
      .map((b) => b.dataset.index),
  };
});
check('the parameter toggle is rendered', rail !== null);
check('no parameter button is covered by another element', rail?.obscured.length === 0, `covered: ${rail?.obscured.join(', ')}`);
check('the parameter toggle does not clip its buttons', rail?.clipped === false, rail?.width);

for (const index of ['SAVI', 'LST', 'NDVI']) {
  const button = page.locator(`[aria-label="Ecological parameter"] button[data-index="${index}"]`);
  let state = '';
  try {
    await button.click({ timeout: 3000 });
    await page.waitForTimeout(900);
    state = (await button.getAttribute('aria-checked')) ?? '';
  } catch (error) {
    state = `click refused: ${String(error).slice(0, 90)}`;
  }
  check(`${index} responds to a real click`, state === 'true', state);
}

// ---- CHIRPS is off the map and on its own dashboard ------------------------
const parameters = await page.evaluate(() =>
  [...document.querySelectorAll('[aria-label="Ecological parameter"] button')].map(
    (b) => b.dataset.index,
  ),
);
check(
  'the map toggle offers the three mappable indices only',
  JSON.stringify(parameters) === JSON.stringify(['NDVI', 'SAVI', 'LST']),
  parameters.join(', '),
);

// ---- the dashboards --------------------------------------------------------
const DASHBOARDS = ['ndvi', 'savi', 'lst', 'chirps', 'change'];
const links = await page.evaluate(() =>
  [...document.querySelectorAll('.header-dash-link')].map((a) => a.dataset.dashLink),
);
check(
  'every dashboard is reachable from the header',
  DASHBOARDS.every((id) => links.includes(id)),
  links.join(', '),
);

for (const id of DASHBOARDS) {
  await page.goto(`${TARGET}#/dashboards/${id}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(2200);
  const view = await page.evaluate(() => {
    const panel = document.getElementById('dashboardView');
    const kpis = [...document.querySelectorAll('#dashboardView .kpi')];
    return {
      shown: Boolean(panel) && !panel.classList.contains('view-hidden'),
      mapHidden: document.querySelector('.map-region')?.classList.contains('view-hidden'),
      kpis: kpis.length,
      values: kpis.map((k) => k.querySelector('.kpi-value')?.textContent ?? ''),
      charts: document.querySelectorAll('#dashboardView .dash-figure svg').length,
      insight: document.querySelector('.dash-insight')?.textContent ?? '',
    };
  });
  check(`${id}: the dashboard replaces the map`, view.shown && view.mapHidden === true);
  check(`${id}: it carries a full KPI row`, view.kpis === 4, `${view.kpis} tiles`);
  check(
    `${id}: no KPI reads NaN or undefined`,
    view.values.every((v) => !/NaN|undefined|Infinity/.test(v)),
    view.values.join(' | '),
  );
  check(`${id}: it draws at least one chart`, view.charts >= 1, `${view.charts} charts`);
  check(`${id}: it says in words what the numbers mean`, view.insight.length > 120);
}

// The change dashboard's whole point: the intervals are a toggle, and the
// reading is rebuilt under each one rather than restating the period.
await page.goto(`${TARGET}#/dashboards/change`, { waitUntil: 'networkidle' });
await page.waitForTimeout(2400);
const intervals = await page.evaluate(() =>
  [...document.querySelectorAll('#dashboardView [data-interval]')].map((b) => b.dataset.interval),
);
check('the change dashboard offers more than one interval', intervals.length > 1, intervals.join(', '));
check(
  'the change dashboard lets the reader pick the parameter',
  (await page.locator('[data-change-index]').count()) === 3,
);

const readingFor = async (interval) => {
  await page.locator(`[data-interval="${interval}"]`).click();
  await page.waitForTimeout(2000);
  return page.evaluate(() => ({
    caption: document.querySelector('#dashboardView .figure-caption')?.textContent ?? '',
    insight: document.querySelector('.dash-insight')?.textContent ?? '',
  }));
};
const first = await readingFor(intervals[0]);
const last = await readingFor(intervals[intervals.length - 1]);
const [fromA] = intervals[0].split('-');
const [fromB] = intervals[intervals.length - 1].split('-');
check('the chart follows the interval, not the period', first.caption.includes(fromA) && last.caption.includes(fromB), `${first.caption} / ${last.caption}`);
check('the written reading is rebuilt per interval', first.insight !== last.insight);

// ---- and the way back ------------------------------------------------------
await page.locator('[data-dash="back"]').click();
await page.waitForTimeout(1800);
const home = await page.evaluate(() => {
  const canvas = document.querySelector('.map-region canvas');
  return {
    hash: location.hash,
    mapShown: !document.querySelector('.map-region')?.classList.contains('view-hidden'),
    canvas: canvas ? canvas.clientWidth * canvas.clientHeight : 0,
  };
});
check('"Back to the map" returns to the map', home.mapShown, home.hash);
// MapLibre sizes to a container that was display:none, so this is the check
// that it was told to resize on the way back rather than coming back 0x0.
check('the map is resized on the way back, not left at 0x0', home.canvas > 100000, String(home.canvas));

check('no uncaught page errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' / '));

await browser.close();

for (const line of [...notes, ...failures]) console.log(line);
console.log(`\n${notes.length} passed, ${failures.length} failed. Screenshots in ${SHOTS}/`);
process.exit(failures.length === 0 ? 0 : 1);
