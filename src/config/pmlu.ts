/**
 * Post-Mining Land Use (PMLU) compliance - configuration stub.
 *
 * Nothing here is computed yet, and nothing imports it into a figure. The
 * compliance rule itself has not been supplied by the author, and PMLU
 * compliance is a legal determination against an approved closure plan: it asks
 * whether a block has been returned to its agreed end land use, which is a
 * question about commitments and sign-off, not one NDVI can answer. Inventing a
 * threshold here would manufacture a pass/fail that looks official and is not.
 *
 * So this file records the target land use per zone -- the part that is known
 * from the mine's own documentation -- and leaves the rule explicitly absent.
 * The report prints the placeholder below in place of a result.
 *
 * To activate: fill in `PMLU_RULE`, then compute against it in the engine and
 * surface it in the report's compliance section. Until then
 * `PMLU_RULE_AVAILABLE` stays false and every consumer must show the placeholder.
 */

/** End land use each zone is being rehabilitated towards. */
export type PmluTargetLandUse =
  | 'indigenous_forest'
  | 'agriculture'
  | 'grassland'
  | 'water_body'
  | 'industrial'
  | 'not_applicable';

export interface PmluZoneTarget {
  zoneId: string;
  target: PmluTargetLandUse;
  /** Where the target comes from, so a reader can check it. */
  source: string;
}

/**
 * Target land use per zone. Marked `provisional` in the source string wherever
 * it has been inferred rather than read from an approved closure plan.
 */
export const PMLU_TARGETS: PmluZoneTarget[] = [
  { zoneId: 'central_dune', target: 'indigenous_forest', source: 'provisional: awaiting closure plan' },
  { zoneId: 'south_dune', target: 'indigenous_forest', source: 'provisional: awaiting closure plan' },
  { zoneId: 'bumamani', target: 'indigenous_forest', source: 'provisional: awaiting closure plan' },
  { zoneId: 'north_dune', target: 'indigenous_forest', source: 'provisional: awaiting closure plan' },
  // Still being worked, so no end land use applies yet.
  { zoneId: 'mine', target: 'not_applicable', source: 'active mining area' },
  // A tailings facility is engineered containment; its end state is set by the
  // closure plan, not by vegetation recovery.
  { zoneId: 'tsf', target: 'industrial', source: 'provisional: awaiting closure plan' },
  { zoneId: 'gongoni_forest', target: 'not_applicable', source: 'natural reference forest, never mined' },
  { zoneId: 'buda_forest', target: 'not_applicable', source: 'natural reference forest, never mined' },
];

/**
 * The compliance rule. Null until the author supplies it.
 *
 * When filled in, this should state the whole test in one place: which index,
 * which threshold, measured against which benchmark, sustained over how many
 * years, and what counts as a pass.
 */
export const PMLU_RULE: null = null;

export const PMLU_RULE_AVAILABLE = PMLU_RULE !== null;

/** Printed wherever a compliance result would otherwise appear. */
export const PMLU_PLACEHOLDER = 'Awaiting PMLU compliance rule from author';

export function pmluTargetFor(zoneId: string): PmluZoneTarget | undefined {
  return PMLU_TARGETS.find((t) => t.zoneId === zoneId);
}
