/**
 * Zone registry.
 *
 * All eight analysis zones are declared here and all eight boundaries have been
 * delivered. `available: false` would list a zone as "boundary pending", greyed
 * out, never drawn and never charted; the machinery is kept because further
 * blocks may be added later.
 *
 * To add a zone: append its feature to public/data/zones.geojson using the same
 * `zone_id`, then add it here with `available: true`. The engine reads the same
 * file, so the statistics follow automatically.
 *
 * `zone_id` values are stable: they key the engine's zonal statistics and the
 * front end's lookups, and would key an Earth Engine table asset if one were
 * uploaded later.
 */

/**
 * Mined blocks are the subject of the study: only these carry recovery ratios,
 * an inferred rehabilitation year and membership of the "mined cohort" mean.
 *
 * `active_mine` and `tsf` are shown as contrasts. They are analysed and charted
 * like any other zone, but they are deliberately excluded from every recovery
 * measure: an active pit has not begun recovering, and a tailings facility is
 * engineered infrastructure rather than rehabilitated land. Treating either as
 * a mined block would drag the cohort mean down and invent a rehabilitation
 * year for ground that has never been rehabilitated.
 */
export type ZoneType = 'mined' | 'reference' | 'active_mine' | 'tsf';

export interface ZoneConfig {
  /** Stable identifier, shared with zones.geojson, the engine and the API. */
  id: string;
  name: string;
  type: ZoneType;
  /** Okabe-Ito colour; warm hues for mined blocks, green/blue for reference forest. */
  color: string;
  /** Boundary present in zones.geojson? */
  available: boolean;
  /**
   * Rehabilitation year, where it is documented. Null means unknown: the engine
   * infers one from the imagery instead (meta.rehabYearInferred) and the UI
   * labels it "≈ YEAR (inferred)".
   */
  rehabYear: number | null;
  /** Nominal area, used only before a polygon exists. */
  nominalAreaHa: number | null;
}

export const ZONES: ZoneConfig[] = [
  {
    id: 'central_dune',
    name: 'Central Dune',
    type: 'mined',
    color: '#D55E00', // vermillion
    available: true,
    rehabYear: null,
    nominalAreaHa: 171.9,
  },
  {
    id: 'south_dune',
    name: 'South Dune',
    type: 'mined',
    color: '#E69F00', // orange
    available: true,
    rehabYear: null,
    nominalAreaHa: 339.9,
  },
  {
    id: 'mine',
    name: 'Active mine pit (MINE)',
    type: 'active_mine',
    // Okabe-Ito black: reads as "not vegetation", and keeps the pit from being
    // mistaken for one of the warm-hued rehabilitated blocks.
    color: '#000000',
    available: true,
    rehabYear: null,
    // Both polygons labelled MINE in the Base Titanium study area, unioned.
    nominalAreaHa: 96.7,
  },
  {
    id: 'tsf',
    name: 'Tailings storage facility',
    type: 'tsf',
    // Deliberately outside the Okabe-Ito categorical set: a neutral grey marks
    // the TSF as infrastructure shown for contrast, not a recovery zone.
    color: '#6E6E6E',
    available: true,
    rehabYear: null,
    nominalAreaHa: 224.3,
  },
  {
    id: 'bumamani',
    name: 'Bumamani',
    type: 'mined',
    color: '#CC79A7', // reddish purple
    available: true,
    rehabYear: null,
    nominalAreaHa: 36.6,
  },
  {
    id: 'north_dune',
    name: 'North Dune',
    type: 'mined',
    color: '#F0E442', // yellow
    available: true,
    rehabYear: null,
    nominalAreaHa: 49.9,
  },
  {
    id: 'gongoni_forest',
    name: 'Gongoni Forest Reserve',
    type: 'reference',
    color: '#009E73', // bluish green
    available: true,
    rehabYear: null,
    nominalAreaHa: 771.5,
  },
  {
    id: 'buda_forest',
    name: 'Buda (Mafisini) Forest',
    type: 'reference',
    color: '#0072B2', // blue
    available: true,
    rehabYear: null,
    nominalAreaHa: 745.7,
  },
];

const BY_ID = new Map(ZONES.map((z) => [z.id, z]));

export function zoneConfig(id: string): ZoneConfig | undefined {
  return BY_ID.get(id);
}

export function zoneColor(id: string): string {
  return BY_ID.get(id)?.color ?? '#5F5F5A';
}

export function zoneName(id: string): string {
  return BY_ID.get(id)?.name ?? id;
}

export function availableZones(): ZoneConfig[] {
  return ZONES.filter((z) => z.available);
}

export function availableZoneIds(): string[] {
  return availableZones().map((z) => z.id);
}

export function referenceZoneIds(): string[] {
  return availableZones().filter((z) => z.type === 'reference').map((z) => z.id);
}

export function minedZoneIds(): string[] {
  return availableZones().filter((z) => z.type === 'mined').map((z) => z.id);
}

/**
 * Zones shown for contrast rather than measured for recovery: the active pit
 * and the tailings facility. Kept as one helper so that every recovery
 * calculation can exclude the same set.
 */
export function contrastZoneIds(): string[] {
  return availableZones()
    .filter((z) => z.type === 'active_mine' || z.type === 'tsf')
    .map((z) => z.id);
}

/** Does this zone carry recovery ratios, a rehab year and cohort membership? */
export function isRecoveryZone(type: ZoneType): boolean {
  return type === 'mined';
}

export const ZONE_TYPE_LABEL: Record<ZoneType, string> = {
  mined: 'Mined',
  reference: 'Reference',
  active_mine: 'Active mine',
  tsf: 'Tailings facility',
};
