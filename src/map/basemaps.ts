/**
 * Basemaps.
 *
 * A list rather than two hard-coded layers, so another backdrop (EOX Sentinel-2
 * cloudless, for one) is an entry here and nothing else. Every entry must be
 * key-free: the site is served from GitHub Pages with no backend, so there is
 * nowhere to hide a token, and a basemap that needed one would either break for
 * visitors or leak the key in the bundle.
 *
 * Two kinds, because they are genuinely different things to load. A raster
 * basemap is one XYZ tile URL. A vector basemap is a whole MapLibre style
 * document -- its own sources, layers, glyphs and sprite -- which has to be
 * fetched and merged underneath this app's layers. MapView knows how to do
 * both; nothing else needs to care which is which.
 */
import { DATA_CREDIT } from '../config/app';
import type { BasemapId } from '../state/appState';

interface BasemapCommon {
  id: BasemapId;
  label: string;
  attribution: string;
}

export interface RasterBasemap extends BasemapCommon {
  kind: 'raster';
  url: string;
  maxZoom: number;
}

export interface VectorBasemap extends BasemapCommon {
  kind: 'vector';
  /** A MapLibre style JSON document. */
  styleUrl: string;
}

export type BasemapDefinition = RasterBasemap | VectorBasemap;

export const BASEMAPS: BasemapDefinition[] = [
  {
    id: 'light',
    kind: 'vector',
    label: 'Light',
    styleUrl: 'https://tiles.openfreemap.org/styles/positron',
    attribution:
      '<a href="https://openfreemap.org/">OpenFreeMap</a> &copy; ' +
      '<a href="https://www.openmaptiles.org/">OpenMapTiles</a> Data from ' +
      '<a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  },
  {
    id: 'imagery',
    kind: 'raster',
    label: 'Imagery',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 19,
    attribution:
      'Imagery &copy; <a href="https://www.esri.com/">Esri</a> World Imagery ' +
      '(Maxar, Earthstar Geographics, and the GIS User Community)',
  },
];

export function basemapDefinition(id: BasemapId): BasemapDefinition {
  return BASEMAPS.find((b) => b.id === id) ?? BASEMAPS[0];
}

export function basemapAttribution(id: BasemapId): string {
  const def = basemapDefinition(id);
  return `${def.attribution} &middot; ${DATA_CREDIT}`;
}

export function rasterBasemaps(): RasterBasemap[] {
  return BASEMAPS.filter((b): b is RasterBasemap => b.kind === 'raster');
}

export function vectorBasemaps(): VectorBasemap[] {
  return BASEMAPS.filter((b): b is VectorBasemap => b.kind === 'vector');
}
