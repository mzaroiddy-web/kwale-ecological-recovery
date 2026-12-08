/**
 * Index colour ramps and value domains.
 * The engine (engine/update_indices.py) uses these same breaks and palettes
 * so vector surfaces, charts and legends stay aligned.
 */

import type { IndexName } from '../services/IndexService';

/** Sequential ramp, bare soil (brown) to dense vegetation (green). */
export const INDEX_PALETTE: string[] = [
  '#8C510A',
  '#D8B365',
  '#F6E8C3',
  '#C7E9C0',
  '#74C476',
  '#238B45',
  '#00441B',
];

/** Thermal ramp, cooler vegetated surface (blue) to hot bare sand (red). */
export const LST_PALETTE: string[] = [
  '#2B83BA',
  '#67A9CF',
  '#ABDDA4',
  '#FEE08B',
  '#FDAE61',
  '#F46D43',
  '#D73027',
];

/** Diverging rainfall anomaly ramp, drought (brown) to wet (blue). */
export const CHIRPS_PALETTE: string[] = [
  '#8C510A',
  '#D8B365',
  '#F6E8C3',
  '#F5F5F5',
  '#C7EAE5',
  '#5AB4AC',
  '#01665E',
];

/** Palette per index. */
export const INDEX_PALETTES: Record<IndexName, string[]> = {
  NDVI: INDEX_PALETTE,
  SAVI: INDEX_PALETTE,
  LST: LST_PALETTE,
  CHIRPS: CHIRPS_PALETTE,
};

/** Display domain per index. Values outside are clamped. */
export const INDEX_DOMAIN: Record<IndexName, [number, number]> = {
  NDVI: [-0.1, 0.9],
  SAVI: [-0.1, 1.0],
  // Fixed 20-50 C: the same domain the engine classes into (VIS in
  // engine/update_indices.py) and the one the forecast and report use, so a
  // colour means the same temperature everywhere in the app.
  LST: [20.0, 50.0],
  CHIRPS: [-40, 40],
};

/** Formulas, shown in the methods drawer. */
export const INDEX_FORMULA: Record<IndexName, string> = {
  NDVI: 'NDVI = (NIR − Red) / (NIR + Red)',
  SAVI: 'SAVI = 1.5 · (NIR − Red) / (NIR + Red + 0.5)',
  LST: 'LST (°C) = 0.00341802 · ST_B + 149.0 − 273.15',
  CHIRPS: 'Anomaly (%) = ((Rain_Oct–Mar − Clim_Oct–Mar) / Clim_Oct–Mar) × 100',
};

/** Palette array for a given index. */
export function paletteFor(index: IndexName = 'NDVI'): string[] {
  return INDEX_PALETTES[index] ?? INDEX_PALETTE;
}

/** CSS linear-gradient for the legend bar. */
export function paletteGradient(index: IndexName = 'NDVI'): string {
  const pal = paletteFor(index);
  const stops = pal.map(
    (c, i) => `${c} ${((i / (pal.length - 1)) * 100).toFixed(2)}%`,
  );
  return `linear-gradient(to right, ${stops.join(', ')})`;
}

/** Clamp a value into the index domain. */
export function clampToDomain(value: number, index: IndexName): number {
  const [min, max] = INDEX_DOMAIN[index];
  return Math.min(max, Math.max(min, value));
}

/** Colour for a value, by linear interpolation across the discrete ramp. */
export function colorForValue(value: number, index: IndexName): string {
  const [min, max] = INDEX_DOMAIN[index];
  const pal = paletteFor(index);
  const t = (clampToDomain(value, index) - min) / (max - min);
  const i = Math.min(
    pal.length - 1,
    Math.floor(t * (pal.length - 1) + 0.5),
  );
  return pal[i];
}

/** Evenly spaced tick values across the domain. */
export function legendTicks(index: IndexName, count = 5): number[] {
  const [min, max] = INDEX_DOMAIN[index];
  return Array.from({ length: count }, (_, i) => min + ((max - min) * i) / (count - 1));
}
