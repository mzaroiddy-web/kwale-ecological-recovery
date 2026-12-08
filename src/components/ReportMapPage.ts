/**
 * Builds the report's map page element from app data.
 *
 * Sits between the report view (which knows what is being reported) and
 * mapPage.ts (which knows how to draw a map), so neither has to know about
 * the other's shapes.
 */

import { STUDY, seasonWindowLabel } from '../config/app';
import type { ZoneType } from '../config/zones';
import { buildMapSubtitle, buildMapTitle, type MapTimeMode, type TitleZone } from '../content/report';
import type { GeoBundle } from '../services/geoData';
import type { IndexName, MetaResponse, SurfaceClass } from '../services/IndexService';
import { boundsOf } from './mapBounds';
import { createMapPage, extentForSelection, type MapPanelInput } from '../report/mapPage';
import type { LngLatBounds } from '../report/cartography';
import { el } from '../ui/dom';

export interface MapPageRequest {
  geo: GeoBundle | null;
  meta: MetaResponse | null;
  index: string;
  classes: SurfaceClass[];
  /** One panel for a single-year map, two for a comparison. */
  panels: MapPanelInput[];
  zones: TitleZone[];
  allZones: TitleZone[];
  zoneColors: Record<string, string>;
  zoneTypes: Record<string, ZoneType>;
  mode: MapTimeMode;
  year?: number;
  yearA?: number;
  yearB?: number;
  lowQualityValidPercent?: number | null;
  figureNumber: string;
  /** Replaces the generated title when the author typed one. */
  titleOverride?: string;
  /** Extra subtitle lines, e.g. which years each epoch averaged. */
  extraSubtitles?: string[];
  /** "Page 7 of 14", printed in the map's own credit panel. */
  pageLabel?: string;
}

/**
 * Only the selected zones, as a FeatureCollection.
 *
 * The map must show what the reader picked: a zone switched off in the builder
 * should not appear on the page, or the title and the drawing disagree.
 */
function selectedZoneFeatures(geo: GeoBundle | null, zoneIds: Set<string>): unknown {
  const features = (geo?.zones?.features ?? []).filter((feature) =>
    zoneIds.has(String(feature.properties?.zone_id ?? '')),
  );
  return { type: 'FeatureCollection', features };
}

/** Bounds of the selected zones only, so the extent follows the selection. */
function selectedZoneBounds(geo: GeoBundle | null, zoneIds: Set<string>): LngLatBounds[] {
  if (!geo?.zones?.features) return [];
  const list: LngLatBounds[] = [];
  for (const feature of geo.zones.features) {
    const id = String(feature.properties?.zone_id ?? '');
    if (!zoneIds.has(id)) continue;
    const bounds = boundsOf({ type: 'FeatureCollection', features: [feature] });
    if (bounds) list.push(bounds);
  }
  return list;
}

export function buildMapPage(request: MapPageRequest): HTMLElement {
  const { geo, meta } = request;

  const selectedIds = new Set(request.zones.map((z) => z.id));
  const allSelected =
    request.allZones.length > 0 && selectedIds.size === request.allZones.length;

  const bounds =
    extentForSelection(
      selectedZoneBounds(geo, selectedIds),
      boundsOf(geo?.studyArea),
      allSelected,
    ) ?? { west: 39.38, south: -4.5, east: 39.52, north: -4.31 };

  const title =
    request.titleOverride?.trim() ||
    buildMapTitle({
      zones: request.zones,
      allZones: request.allZones,
      indices: [request.index],
      mode: request.mode,
      year: request.year,
      yearA: request.yearA,
      yearB: request.yearB,
      seasonLabel: seasonWindowLabel(),
    });

  const subtitles = [...(request.extraSubtitles ?? []), ...buildMapSubtitle({
    zones: request.zones,
    allZones: request.allZones,
    indices: [request.index],
    mode: request.mode,
    year: request.year,
    yearA: request.yearA,
    yearB: request.yearB,
    lowQualityValidPercent: request.lowQualityValidPercent ?? null,
  })];

  const classes =
    request.classes.length > 0
      ? request.classes
      : (meta?.vectors?.classes?.[request.index as IndexName] ?? []);

  const svg = createMapPage({
    bounds,
    panels: request.panels,
    index: request.index,
    classes,
    title,
    subtitles,
    figureNumber: request.figureNumber,
    zones: selectedZoneFeatures(geo, selectedIds),
    zoneColors: request.zoneColors,
    zoneTypes: request.zoneTypes,
    lease: geo?.miningLease,
    tsf: geo?.tsf,
    water: geo?.water,
    locator: geo?.locator,
    author: `${STUDY.author}${STUDY.confirmed ? '' : ' (to confirm)'}`,
    generatedAt: new Date().toISOString().slice(0, 10),
    dataVersion: meta?.generatedAt ?? 'unknown',
    compositePeriod: `${seasonWindowLabel()} median, Landsat 30 m`,
    pageLabel: request.pageLabel,
  });

  // Its own full sheet, A4 portrait, via the named page in report.css.
  const page = el('section', { class: 'report-map-page', 'aria-label': title });
  page.appendChild(svg);
  return page;
}
