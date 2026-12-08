/**
 * Section 2's indicator cards: one per parameter.
 *
 * Each card answers five questions with one number each -- where the dunes
 * started, where they are, what intact forest reads in the same year, how far
 * they sit from ground still being mined, and which block is furthest along.
 *
 * Every number here is a mean across zones, unweighted, for the reason given
 * in cohortSeries: South Dune is nine times Bumamani, and an area-weighted
 * "rehabilitated dunes" figure would be South Dune's own figure wearing a
 * label that claims to describe four blocks.
 *
 * Pure functions over a status snapshot. No DOM, no store.
 */

import type { IndexName } from '../services/IndexService';
import type { StatusRow, StatusSnapshot } from './snapshot';

export interface IndicatorCard {
  index: IndexName;
  /** The year every "latest" figure below is measured in. */
  year: number;
  /** True where the year it had to fall back to is flagged low quality. */
  yearIsLowQuality: boolean;

  /** Mean of the mined blocks' own pre-mining baselines. */
  baseline: number | null;
  baselineZones: number;
  /** Mean of the mined blocks in `year`. */
  latest: number | null;
  latestZones: number;
  /** Mean of the reference forests in `year`. */
  forestBenchmark: number | null;
  /**
   * Mined cohort minus the active pit, in the index's own units and sign.
   * Null when no pit zone reported that year.
   */
  pitDifference: number | null;
  pitValue: number | null;

  /** The mined block furthest along on this parameter, and its value. */
  leadingZone: string | null;
  leadingValue: number | null;
  /** The mined block furthest behind, for the summary's second clause. */
  laggingZone: string | null;
  laggingValue: number | null;

  /** latest / forestBenchmark, or the gap-closure equivalent for LST. */
  forestRatio: number | null;
  /** latest / baseline. */
  baselineRatio: number | null;
}

/** For LST a lower value is the better one. */
export function lowerIsBetterIndex(index: IndexName): boolean {
  return index === 'LST';
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function valuesOf(rows: StatusRow[], pick: (row: StatusRow) => number | null): number[] {
  return rows
    .map(pick)
    .filter((v): v is number => v !== null && Number.isFinite(v));
}

/**
 * The best and worst mined block on this parameter.
 *
 * "Best" is the highest value for vegetation and the lowest for temperature.
 * Deliberately ranked on the raw value rather than on the baseline ratio: the
 * card is reporting the state of the ground, and a block that started from a
 * lower baseline can show a flattering ratio while still being the sparsest
 * block on site.
 */
function extremes(
  rows: StatusRow[],
  index: IndexName,
): { leading: StatusRow | null; lagging: StatusRow | null } {
  const usable = rows.filter(
    (row) => row.mean !== null && Number.isFinite(row.mean),
  );
  if (usable.length === 0) return { leading: null, lagging: null };

  const sorted = [...usable].sort((a, b) =>
    lowerIsBetterIndex(index)
      ? (a.mean as number) - (b.mean as number)
      : (b.mean as number) - (a.mean as number),
  );
  return { leading: sorted[0], lagging: sorted[sorted.length - 1] };
}

export function indicatorCard(snapshot: StatusSnapshot): IndicatorCard {
  const { index, statusYear, zones } = snapshot;
  const mined = zones.filter((z) => z.zoneType === 'mined');
  const reference = zones.filter((z) => z.zoneType === 'reference');
  const pit = zones.filter((z) => z.zoneType === 'active_mine');

  const baselines = valuesOf(mined, (row) => row.baselineMean);
  const latestValues = valuesOf(mined, (row) => row.mean);
  const forestValues = valuesOf(reference, (row) => row.mean);
  const pitValues = valuesOf(pit, (row) => row.mean);

  const baseline = mean(baselines);
  const latest = mean(latestValues);
  const forestBenchmark = mean(forestValues);
  const pitValue = mean(pitValues);

  const { leading, lagging } = extremes(mined, index);

  /**
   * For vegetation the forest ratio is a plain quotient. For temperature a
   * quotient of Celsius values is close to meaningless -- 32 / 30 is 1.07
   * whatever the units' zero point is -- so the thermal figure is the share of
   * the baseline-to-forest gap that has been closed. 1.0 means the zone now
   * reads as cool as the forest; 0 means it is still at its pre-mining
   * temperature.
   */
  let forestRatio: number | null = null;
  if (latest !== null && forestBenchmark !== null) {
    if (!lowerIsBetterIndex(index)) {
      forestRatio = forestBenchmark > 0 ? latest / forestBenchmark : null;
    } else if (baseline !== null && Math.abs(baseline - forestBenchmark) > 1e-9) {
      forestRatio = (baseline - latest) / (baseline - forestBenchmark);
    }
  }

  return {
    index,
    year: statusYear,
    yearIsLowQuality: snapshot.statusYearIsLowQuality,
    baseline,
    baselineZones: baselines.length,
    latest,
    latestZones: latestValues.length,
    forestBenchmark,
    pitValue,
    pitDifference: latest !== null && pitValue !== null ? latest - pitValue : null,
    leadingZone: leading?.zoneName ?? null,
    leadingValue: leading?.mean ?? null,
    laggingZone: lagging?.zoneName ?? null,
    laggingValue: lagging?.mean ?? null,
    forestRatio,
    baselineRatio:
      latest !== null && baseline !== null && baseline > 0 ? latest / baseline : null,
  };
}

/** What the forest ratio means for this index, printed under the card. */
export function forestRatioLabel(index: IndexName): string {
  return lowerIsBetterIndex(index)
    ? 'Share of the pre-mining-to-forest temperature gap closed'
    : 'Mined mean ÷ forest mean';
}
