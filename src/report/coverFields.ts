/**
 * The report's author-editable text: the cover fields, and the two prose
 * sections the author is expected to write in their own words.
 *
 * Remembered per browser so that a reader who prints a second report does not
 * retype their name. Every storage access is guarded: localStorage throws in a
 * private window, with site data blocked, and in some embedded webviews. When
 * it is unavailable the fields still work for the session and simply do not
 * persist, which is the right degradation -- the alternative is a report
 * builder that cannot open.
 *
 * Nothing numeric is stored here. Everything in this module is text the author
 * typed, so a stale or corrupt value can only ever produce the wrong name on a
 * cover, never a wrong figure in a table.
 */

import { STUDY } from '../config/app';
import type { StorageLike } from '../onboarding/storage';

/**
 * Part of the key, so a change to the field set does not inherit values that
 * no longer mean the same thing.
 */
export const COVER_VERSION = 1;
export const COVER_STORAGE_KEY = `kwale.report.cover.v${COVER_VERSION}`;

export interface CoverFields {
  /** Printed on the cover and as the sign-off on the last page. */
  preparedBy: string;
  institution: string;
  title: string;
  /** ISO date, YYYY-MM-DD. */
  date: string;
  /** The period the report covers, as free text, e.g. "2013-2026". */
  period: string;
  /** Section 9, prefilled with the standard limitations. */
  limitations: string;
  /** Section 11, written by the author. */
  conclusion: string;
}

export type CoverFieldId = keyof CoverFields;

/** The fields shown as single-line inputs on the cover, in display order. */
export const COVER_FIELDS: Array<{
  id: CoverFieldId;
  label: string;
  type: 'text' | 'date';
}> = [
  { id: 'title', label: 'Report title', type: 'text' },
  { id: 'preparedBy', label: 'Prepared by', type: 'text' },
  { id: 'institution', label: 'Institution / organisation', type: 'text' },
  { id: 'date', label: 'Date', type: 'date' },
  { id: 'period', label: 'Period covered', type: 'text' },
];

/**
 * The limitations every report carries, prefilled so the author edits rather
 * than starts from nothing.
 *
 * These are deliberately the honest ones, including the two that weaken the
 * study's own headline: that NDVI saturates, and that measuring the dunes
 * against closed-canopy forest understates their recovery.
 */
export function defaultLimitations(lowQualityPct: number): string {
  return [
    `A zone-year with under ${lowQualityPct} % valid pixels is flagged. Such values are shown, never dropped, and should be read with caution.`,
    'Rehabilitation years marked as inferred are estimated from the imagery, not taken from company records.',
    'NDVI saturates at high cover, so differences between dense canopies are compressed. SAVI is reported alongside it because it is less affected over bright sandy soil.',
    'The reference forests are closed-canopy and the dune blocks were not, so recovery measured against the forests understates recovery relative to what the dunes were before mining. The baseline ratio is the fairer test.',
    'Zone boundaries were digitised from a Base Titanium operations map (2024) and carry digitising error.',
    'Statistical tests treat years as replicates. Consecutive years of the same zone are not independent, so the p-values are optimistic.',
    'Land surface temperature for Central Dune and North Dune is measured over well under half of each zone in every year: the USGS Collection 2 Level-2 thermal band has no data over the rest. Those two thermal series describe part of the zone, not all of it.',
    'Recommendations: continue monitoring annually; where a block has stalled, check whether species mix or soil amelioration explains it before concluding the rehabilitation has failed.',
  ].join('\n');
}

export function defaultCoverFields(options: {
  period?: string;
  lowQualityPct?: number;
} = {}): CoverFields {
  return {
    preparedBy: STUDY.author,
    institution: STUDY.institution,
    title: 'Spatiotemporal analysis of ecological recovery on rehabilitated mineral sands dunes, Kwale County, Kenya',
    date: new Date().toISOString().slice(0, 10),
    period: options.period ?? '',
    limitations: defaultLimitations(options.lowQualityPct ?? 70),
    conclusion: '',
  };
}

function defaultStorage(): StorageLike | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

/** Only string fields are accepted back out of storage. */
function readStrings(raw: string): Partial<CoverFields> {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null) return {};
  const out: Partial<CoverFields> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof value === 'string') out[key as CoverFieldId] = value;
  }
  return out;
}

/**
 * The saved fields merged over the defaults, so a field added later gets its
 * default rather than coming back empty.
 */
export function loadCoverFields(
  defaults: CoverFields,
  storage: StorageLike | null = defaultStorage(),
): CoverFields {
  if (!storage) return { ...defaults };
  try {
    const raw = storage.getItem(COVER_STORAGE_KEY);
    if (!raw) return { ...defaults };
    return { ...defaults, ...readStrings(raw) };
  } catch {
    // Unreadable or not JSON: the defaults are always a usable report.
    return { ...defaults };
  }
}

export function saveCoverFields(
  fields: CoverFields,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(COVER_STORAGE_KEY, JSON.stringify(fields));
  } catch {
    // Full, blocked or in private browsing: the fields still work this session.
  }
}

export function clearCoverFields(
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(COVER_STORAGE_KEY);
  } catch {
    // Nothing to do; the caller only asked to forget.
  }
}

/** Prose split into the lines a list should print. */
export function proseLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}
