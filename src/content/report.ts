/**
 * Map title and subtitle templates.
 *
 * Kept as data and pure functions so the wording can be edited in one place
 * and the rules can be unit-tested against the worked examples.
 */

import type { ZoneType } from '../config/zones';

export type MapTimeMode = 'single' | 'two-year' | 'status' | 'change';

export interface TitleZone {
  id: string;
  name: string;
  type: ZoneType;
}

export interface MapTitleInput {
  zones: TitleZone[];
  /** Every zone available, used to decide "all zones are selected". */
  allZones: TitleZone[];
  indices: string[];
  mode: MapTimeMode;
  year?: number;
  yearA?: number;
  yearB?: number;
  seasonLabel?: string;
  /** Adds the low-quality subtitle line. */
  lowQualityValidPercent?: number | null;
}

export const TITLE_TEMPLATES = {
  /** Single-year and two-year maps. */
  standard: '{index}, {location}: {time}',
  /** Status report maps. */
  status: 'Recovery status, {location}: {index}, {year}',
  /** Epoch-to-epoch change maps. */
  change: 'Change in {index}, {location}: {time}',
  region: 'Kwale County, Kenya',
  wholeArea: 'Kwale mineral sands mining area',
  minedAndReference: 'Mined dunes and reference forests',
  minedMany: 'Mined dunes ({n})',
  referenceMany: 'Reference forests ({n})',
  lowQuality: 'Low data quality year: {valid}% clear pixels.',
} as const;

/** The location clause, by the rules in the brief. */
export function locationPart(zones: TitleZone[], allZones: TitleZone[]): string {
  if (zones.length === 0) return TITLE_TEMPLATES.wholeArea;

  // Every available zone selected reads as the whole area, not a list.
  if (allZones.length > 0 && zones.length === allZones.length) {
    return TITLE_TEMPLATES.wholeArea;
  }

  if (zones.length === 1) return zones[0].name;

  const mined = zones.filter((z) => z.type === 'mined');
  const reference = zones.filter((z) => z.type === 'reference');

  if (mined.length > 0 && reference.length > 0) return TITLE_TEMPLATES.minedAndReference;
  if (mined.length > 0) return TITLE_TEMPLATES.minedMany.replace('{n}', String(mined.length));
  // Not in the brief, but reference-only is selectable, so it needs a phrase.
  return TITLE_TEMPLATES.referenceMany.replace('{n}', String(reference.length));
}

export function indexPart(indices: string[]): string {
  const unique = [...new Set(indices)];
  if (unique.length === 0) return 'NDVI';
  if (unique.length === 1) return unique[0];
  return `${unique.slice(0, -1).join(', ')} and ${unique[unique.length - 1]}`;
}

export function timePart(input: MapTitleInput): string {
  const season = input.seasonLabel ?? 'Jan–Mar';
  // An arrow rather than "and": a change map is directional, and "2013 and
  // 2026" reads as two maps side by side, which is the other mode.
  if (input.mode === 'change') return `${input.yearA} → ${input.yearB}`;
  if (input.mode === 'two-year') return `${input.yearA} and ${input.yearB}`;
  if (input.mode === 'status') return `Recovery status, ${input.year}`;
  return `dry season (${season}) ${input.year}`;
}

export function buildMapTitle(input: MapTitleInput): string {
  const location = locationPart(input.zones, input.allZones);
  const index = indexPart(input.indices);

  if (input.mode === 'status') {
    return TITLE_TEMPLATES.status
      .replace('{location}', location)
      .replace('{index}', index)
      .replace('{year}', String(input.year ?? ''));
  }

  if (input.mode === 'change') {
    return TITLE_TEMPLATES.change
      .replace('{index}', index)
      .replace('{location}', location)
      .replace('{time}', timePart(input));
  }

  return TITLE_TEMPLATES.standard
    .replace('{index}', index)
    .replace('{location}', location)
    .replace('{time}', timePart(input));
}

/**
 * Subtitle lines. The region is always appended; a several-zone selection
 * lists its members, and a thin year gets an explicit warning line.
 */
export function buildMapSubtitle(input: MapTitleInput): string[] {
  const lines: string[] = [];
  const location = locationPart(input.zones, input.allZones);

  const listsMembers =
    input.zones.length > 1 &&
    (location === TITLE_TEMPLATES.minedAndReference ||
      location.startsWith('Mined dunes (') ||
      location.startsWith('Reference forests ('));

  if (listsMembers) {
    lines.push(`${input.zones.map((z) => z.name).join(', ')}. ${TITLE_TEMPLATES.region}`);
  } else {
    lines.push(TITLE_TEMPLATES.region);
  }

  if (
    input.lowQualityValidPercent !== null &&
    input.lowQualityValidPercent !== undefined &&
    Number.isFinite(input.lowQualityValidPercent)
  ) {
    lines.push(
      TITLE_TEMPLATES.lowQuality.replace(
        '{valid}',
        input.lowQualityValidPercent.toFixed(1),
      ),
    );
  }

  return lines;
}

/** Credits printed in the map's bottom panel. */
export const MAP_PANEL_TEXT = {
  dataSource: 'Landsat Collection 2 Level-2, USGS; processed in Google Earth Engine',
  projection: 'WGS 84 / Pseudo-Mercator, EPSG:3857',
  zoneSource: 'digitised from Base Titanium operations map, 2024',
  locatorSource: 'Locator: geoBoundaries gbOpen ADM0/ADM1, CC BY 4.0',
} as const;
