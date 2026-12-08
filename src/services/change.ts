/**
 * Helpers for the epoch-to-epoch change layers.
 *
 * The engine decides what a change class means and writes that decision into
 * meta.change: the class codes, their labels, the thresholds they are cut at
 * and the colour ramp. Nothing here re-states any of it. These functions only
 * reshape what the engine published into what the map, the legend and the
 * table need, so the app can never disagree with the data about whether a
 * pixel got better or worse.
 */

import type {
  ChangeInterval,
  ChangeMeta,
  IndexName,
  SurfaceClass,
} from './IndexService';

/** The key a change layer is stored and listed under, e.g. "NDVI:2015_2020". */
export function changeKey(index: IndexName, from: number, to: number): string {
  return `${index}:${from}_${to}`;
}

/** Did the last engine run actually write this layer? */
export function changeLayerAvailable(
  meta: ChangeMeta | undefined,
  index: IndexName,
  from: number,
  to: number,
): boolean {
  if (!meta) return false;
  // An empty list means the engine did not record what it wrote, which is not
  // the same as having written nothing: fall back to trying the fetch.
  if (!meta.available?.length) return true;
  return meta.available.includes(changeKey(index, from, to));
}

/**
 * Intervals offered for an index, newest last.
 *
 * Driven by what is on disk rather than by meta.intervals, because an
 * incremental run can declare an interval it has not built yet and a selector
 * that offers a missing layer is just a dead end for the reader.
 */
export function changeIntervals(
  meta: ChangeMeta | undefined,
  index: IndexName,
): ChangeInterval[] {
  if (!meta) return [];
  const declared = [...(meta.intervals ?? [])];
  const usable = declared.filter((i) => changeLayerAvailable(meta, index, i.from, i.to));
  return usable.sort((a, b) => a.from - b.from || a.to - b.to);
}

/** True where a rise in the index is degradation, so the sign is flipped. */
export function changeInverted(
  meta: ChangeMeta | undefined,
  index: IndexName,
): boolean {
  return Boolean(meta?.inverted?.[index]);
}

/**
 * The five classes as the map paints them: class code to colour, with the
 * delta range each class covers in the index's own units and sign.
 *
 * The bounds are the index's real signed delta, not the flipped "better is
 * positive" value the engine classes on. For LST that means strong loss is
 * +3 C and above: a reader looking at the legend should see degrees as the
 * data has them, with the label saying which direction is bad.
 */
export function changeSurfaceClasses(
  meta: ChangeMeta | undefined,
  index: IndexName,
): SurfaceClass[] {
  if (!meta) return [];
  const palette = meta.palettes?.[index] ?? [];
  const threshold = meta.thresholds?.[index];
  const classes = meta.classes ?? [];
  if (classes.length === 0 || palette.length === 0) return [];

  const moderate = threshold?.moderate ?? 0;
  const strong = threshold?.strong ?? 0;
  const flip = changeInverted(meta, index) ? -1 : 1;

  // Bounds in "better is positive" space, by class code, then un-flipped.
  const bounds: Record<number, [number, number]> = {
    0: [Number.NEGATIVE_INFINITY, -strong],
    1: [-strong, -moderate],
    2: [-moderate, moderate],
    3: [moderate, strong],
    4: [strong, Number.POSITIVE_INFINITY],
  };

  return classes.map((cls) => {
    const [lo, hi] = bounds[cls.c] ?? [Number.NaN, Number.NaN];
    const a = lo * flip;
    const b = hi * flip;
    return {
      c: cls.c,
      min: Math.min(a, b),
      max: Math.max(a, b),
      color: palette[cls.c] ?? '#F5F5F5',
    } satisfies SurfaceClass;
  });
}

/**
 * Classes in the order the legend draws them: worst on the left, best on the
 * right, whichever way the index runs.
 */
export function changeLegendOrder(meta: ChangeMeta | undefined): number[] {
  return (meta?.classes ?? []).map((c) => c.c).sort((a, b) => a - b);
}

/** Class code to label, from the engine's own wording. */
export function changeClassLabels(
  meta: ChangeMeta | undefined,
): Record<number, string> {
  const out: Record<number, string> = {};
  for (const cls of meta?.classes ?? []) out[cls.c] = cls.label;
  return out;
}

/** Class key ("strong_loss") to label, for the table's column headings. */
export function changeKeyLabels(
  meta: ChangeMeta | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const cls of meta?.classes ?? []) out[cls.key] = cls.label;
  return out;
}

/**
 * The share of a zone that got worse, stayed the same, or got better.
 *
 * Collapses the five published classes into three, because a reader comparing
 * eight zones at a glance cannot hold five columns of percentages in mind.
 * The five are still in meta and in the downloadable data; nothing is lost,
 * and the collapse is driven by the class keys rather than by their codes.
 */
export function collapseClassPct(
  classPct: Record<string, number | null> | undefined,
): { loss: number | null; stable: number | null; gain: number | null } {
  const sum = (keys: string[]): number | null => {
    let total: number | null = null;
    for (const key of keys) {
      const value = classPct?.[key];
      if (value === null || value === undefined || !Number.isFinite(value)) continue;
      total = (total ?? 0) + value;
    }
    return total;
  };
  return {
    loss: sum(['strong_loss', 'loss']),
    stable: sum(['stable']),
    gain: sum(['gain', 'strong_gain']),
  };
}
