/**
 * All onboarding copy lives here, so the wording can be edited without
 * touching any component.
 *
 * IMPORTANT: bump ONBOARDING_VERSION whenever this content changes. The
 * version is part of the localStorage key, so raising it shows the welcome
 * window again to people who had already dismissed the old one.
 */

import { STUDY } from '../config/app';

/** Part of the localStorage key: kwale.onboarding.v<N>. */
export const ONBOARDING_VERSION = 3;

export const STORAGE_KEY = `kwale.onboarding.v${ONBOARDING_VERSION}`;

export interface WelcomePage {
  title: string;
  /** Rendered as paragraphs. */
  paragraphs?: string[];
  /** Rendered as a list, below the paragraphs. */
  bullets?: string[];
}

/**
 * What the welcome copy needs from the loaded data.
 *
 * The pages are built per call rather than declared once, because every year
 * in them is a fact about the delivered record: a literal "2000 to today" or
 * "(2000-2012)" is a caption that goes stale silently the first time the
 * engine publishes a season the sentence does not know about.
 */
export interface WelcomeContext {
  /** meta.years, ascending; empty before the engine's file has loaded. */
  years: readonly number[];
  /** meta.baseline.years, the pre-mining window, when the engine has one. */
  baselineYears: readonly number[] | null;
  /** The window the written study covers. */
  thesisPeriod: readonly [number, number];
}

function span(range: readonly number[] | null | undefined): string | null {
  if (!range?.length) return null;
  const first = range[0];
  const last = range[range.length - 1];
  return first === last ? String(first) : `${first}–${last}`;
}

export function welcomePages(ctx: WelcomeContext): WelcomePage[] {
  const record = span(ctx.years);
  // "to today" only while the newest season really is the current one.
  const recordPhrase = record ? `from ${record}` : 'since 2000';
  const baseline = span(ctx.baselineYears);
  const thesis = span(ctx.thesisPeriod);

  return [
  {
    title: 'Kwale Ecological Recovery',
    paragraphs: [
      'This app tracks vegetation and thermal recovery on the mineral sands dunes mined by ' +
        'Base Titanium in Kwale County, Kenya. It compares the mined areas with two nearby ' +
        `natural forests, using Landsat satellite imagery and CHIRPS rainfall records ${recordPhrase}.`,
      `It supports a ${STUDY.institution} research study on post-mining ecological recovery, ` +
        `by ${STUDY.author}.`,
    ],
  },
  {
    title: "What you're looking at",
    bullets: [
      'NDVI and SAVI: satellite measures of vegetation greenness, from about 0 (bare sand) ' +
        'to about 0.9 (dense forest). SAVI corrects for bright sandy soil, which suits the dunes.',
      'LST (°C) and CHIRPS: Landsat Land Surface Temperature tracks surface cooling as canopy ' +
        'returns, while CHIRPS gives the October–March season rainfall against its 1991–2020 ' +
        'normal, as wet or dry context for the region as a whole.',
      'Each year shows the dry season (January–March), when rain has the least effect, as a ' +
        'median of all clear Landsat images (30 m pixels).',
      'Zones: 4 rehabilitated mined blocks (Central Dune, South Dune, Bumamani, North Dune), ' +
        '2 reference forests (Gongoni Forest Reserve and Buda (Mafisini) Forest), and 2 ' +
        'contrasts that are charted but never counted as recovering: the active mine pit and ' +
        'the tailings storage facility.',
    ],
  },
  {
    title: 'Two ways to look at the map',
    bullets: [
      'Index: one year at a time, on the colour ramp in the legend. The legend starts '
        + 'tucked away: open it with the Legend tab on the left edge of the map, or by '
        + 'pressing L.',
      `Change: the difference between two multi-year epochs, e.g. ${thesis ?? '2013–2026'}. `
        + 'Each end is the median of the three dry seasons centred on that year, so a single '
        + 'cloudy season cannot move it. Loss is brown, gain is green; for temperature, '
        + 'warming is the loss and is coloured red.',
      'The Period filter narrows every chart to a window of years. It opens on the whole '
        + `record, with ${thesis ?? 'the study window'} offered as a preset: that is the window `
        + 'the written study covers.',
      'Dashboards, in the header, give each parameter a page of its own: the headline '
        + 'numbers, the charts and a written reading of what they do and do not show. '
        + 'Rainfall lives there rather than on the map, because CHIRPS is one series for '
        + 'the whole study area and has no per-zone geometry to draw.',
    ],
  },
  {
    title: 'How to read it',
    bullets: [
      "Recovery vs forest: a mined zone's value divided by the forests' value in the same year. " +
        '1.0 means forest-level greenness (or forest-level temperature for LST).',
      'Recovery vs own baseline: compared with the same zone before mining' +
        `${baseline ? ` (${baseline})` : ''}. The ` +
        'dunes were not forest before mining, so this is often the fairer test.',
      "Rehabilitation years marked 'inferred' are estimated from the imagery, not from company " +
        'records.',
      'Years with less than 70% clear pixels are flagged as low data quality. Treat them with ' +
        'caution.',
      'The data refreshes automatically each month. Zone boundaries were digitised from a ' +
        'Base Titanium operations map (2024). This app is independent and not affiliated with ' +
        'Base Titanium.',
    ],
  },
  ];
}

export const WELCOME_LABELS = {
  back: 'Back',
  next: 'Next',
  skip: 'Skip',
  dontShow: "Don't show this again",
  takeTour: 'Take the tour',
  startExploring: 'Start exploring',
  close: 'Close',
  dialogLabel: 'Welcome to Kwale Ecological Recovery',
  pageLabel: (current: number, total: number) => `Page ${current} of ${total}`,
} as const;

export interface TourStep {
  id: string;
  /** CSS selector for the element to highlight. */
  anchor: string;
  title: string;
  body: string;
  /**
   * Skip silently when the anchor is missing or not visible, rather than
   * failing. The data-quality flag only exists on a flagged year.
   */
  optional?: boolean;
}

export const TOUR_STEPS: TourStep[] = [
  {
    id: 'index',
    anchor: '[data-tour="index"]',
    title: 'Parameter',
    body: 'Switch between NDVI, SAVI, Land Surface Temperature (LST °C), and CHIRPS rainfall anomalies.',
  },
  {
    id: 'year',
    anchor: '[data-tour="year"]',
    title: 'Year',
    body: 'Pick a year. Use the arrows or the slider; the map, rainfall context and charts follow.',
  },
  {
    id: 'quality',
    anchor: '[data-tour="quality"]',
    title: 'Data quality',
    body: 'This appears when a year had too few clear pixels.',
    optional: true,
  },
  {
    id: 'map-mode',
    anchor: '[data-tour="map-mode"]',
    title: 'Index or Change',
    body:
      'Switch the map between one year’s index values and the change between two epochs. '
      + 'In Change mode, pick the interval below and read the class legend on the map.',
  },
  {
    id: 'compare',
    anchor: '[data-tour="compare"]',
    title: 'Compare',
    body: 'Tick this to see two years side by side; the maps move together.',
  },
  {
    id: 'zones',
    anchor: '[data-tour="zones"]',
    title: 'Zones',
    body:
      'Click a zone to zoom to it and highlight it in the charts. Mined zones show their ' +
      'estimated rehabilitation year.',
  },
  {
    id: 'map',
    anchor: '[data-tour="map"]',
    title: 'Map',
    body:
      'Colours follow the active parameter (green = denser vegetation; red = hotter bare sand). ' +
      'Use Light / Imagery to change the basemap, and click a zone for its values.',
  },
  {
    id: 'tabs',
    anchor: '[data-tour="tabs"]',
    title: 'Trends, Recovery, Data',
    body:
      'Trends shows trajectories over time; Patterns compares the dunes with the forests and ' +
      'the open pit and shows every zone-year as a tile; Recovery shows forest and baseline ' +
      'ratios; Data lets you download the full table as CSV.',
  },
  {
    id: 'forecast',
    anchor: '[data-tour="forecast"]',
    title: 'Forecast',
    body:
      'A straight least-squares trend through the years since rehabilitation began, extended ' +
        'to 2035 with 95% prediction intervals. Trend extrapolation, not a process model.',
    optional: true,
  },
  {
    id: 'report',
    anchor: '[data-tour="report"]',
    title: 'Report',
    body:
      'Build a printable status or before/after change report with vector maps and a .zip data package.',
    optional: true,
  },
  {
    id: 'methods',
    anchor: '[data-tour="methods"]',
    title: 'Methods',
    body:
      'Full details of the sensors, cloud masking and formulas are here. Reopen this guide ' +
      'anytime with the Guide button.',
  },
];

export const TOUR_LABELS = {
  back: 'Back',
  next: 'Next',
  end: 'End tour',
  done: 'Done',
  dialogLabel: 'Guided tour',
  stepLabel: (current: number, total: number) => `${current} of ${total}`,
} as const;

/** Header button that reopens the welcome window. */
export const GUIDE_BUTTON_LABEL = 'Guide';
