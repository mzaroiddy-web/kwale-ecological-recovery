/**
 * Loads the WGS84 GeoJSON files shipped in /public/data.
 *
 * These are static assets served by Vite, not API calls: the boundaries are
 * fixed study inputs, while the index statistics come from the API.
 */

import type { Feature, FeatureCollection, Geometry } from 'geojson';
import { DATA_FILES } from '../config/app';
import { ZONE_TYPE_LABEL, type ZoneType } from '../config/zones';
import { IndexServiceError } from './IndexService';
import type { ZoneFeatureInfo } from '../state/appState';

export interface ZoneProperties {
  zone_id: string;
  name: string;
  type: ZoneType;
  rehab_year: number | null;
  area_ha: number | null;
}

/** The zone types the registry knows; anything else in the file is not one. */
const KNOWN_ZONE_TYPES = new Set<string>(Object.keys(ZONE_TYPE_LABEL));

/**
 * The zone type as written in zones.geojson.
 *
 * An unrecognised value falls back to `mined`, which is the one answer that
 * cannot quietly inflate a recovery figure: a zone wrongly treated as mined
 * shows up as a block that is not recovering, where a zone wrongly treated as
 * reference would raise the benchmark every mined block is measured against.
 */
function readZoneType(value: unknown): ZoneType {
  return typeof value === 'string' && KNOWN_ZONE_TYPES.has(value)
    ? (value as ZoneType)
    : 'mined';
}

export type ZoneFeature = Feature<Geometry, ZoneProperties>;
export type ZoneCollection = FeatureCollection<Geometry, ZoneProperties>;
export type PlainCollection = FeatureCollection<Geometry, Record<string, unknown>>;

export interface GeoBundle {
  studyArea: PlainCollection;
  miningLease: PlainCollection;
  zones: ZoneCollection;
  water: PlainCollection;
  /** Tailings storage facility: drawn for context, never analysed. */
  tsf: PlainCollection | null;
  /** Kenya and Kwale outlines, used only by the report's locator inset. */
  locator: PlainCollection | null;
}

function assetUrl(path: string): string {
  const base = import.meta.env?.BASE_URL ?? '/';
  return `${base.replace(/\/+$/, '')}/${path}`;
}

async function loadCollection<T>(path: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(assetUrl(path));
  } catch (err) {
    throw new IndexServiceError(
      'GEOJSON_FETCH_FAILED',
      `Could not load ${path}: ${err instanceof Error ? err.message : 'network error'}`,
    );
  }
  if (!response.ok) {
    throw new IndexServiceError(
      'GEOJSON_NOT_FOUND',
      `Could not load ${path}: HTTP ${response.status}`,
      response.status,
    );
  }
  return (await response.json()) as T;
}

export async function loadGeoBundle(): Promise<GeoBundle> {
  const [studyArea, miningLease, zones, water, tsf, locator] = await Promise.all([
    loadCollection<PlainCollection>(DATA_FILES.studyArea),
    loadCollection<PlainCollection>(DATA_FILES.miningLease),
    loadCollection<ZoneCollection>(DATA_FILES.zones),
    loadCollection<PlainCollection>(DATA_FILES.water),
    // Display-only: a missing TSF file must not stop the map from drawing.
    loadCollection<PlainCollection>(DATA_FILES.tsf).catch(() => null),
    loadCollection<PlainCollection>(DATA_FILES.locator).catch(() => null),
  ]);
  return { studyArea, miningLease, zones, water, tsf, locator };
}

/** Zone attributes from the GeoJSON, in the shape the store keeps. */
export function zoneInfoFromCollection(zones: ZoneCollection): ZoneFeatureInfo[] {
  return (zones.features ?? [])
    .filter((feature) => Boolean(feature.properties?.zone_id))
    .map((feature) => {
      const props = feature.properties;
      return {
        zoneId: props.zone_id,
        name: props.name ?? props.zone_id,
        type: readZoneType(props.type),
        rehabYear:
          props.rehab_year === null || props.rehab_year === undefined
            ? null
            : Number(props.rehab_year),
        areaHa:
          props.area_ha === null || props.area_ha === undefined ? null : Number(props.area_ha),
      } satisfies ZoneFeatureInfo;
    });
}
