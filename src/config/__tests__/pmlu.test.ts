import { describe, expect, it } from 'vitest';
import { PMLU_PLACEHOLDER, PMLU_RULE, PMLU_RULE_AVAILABLE, PMLU_TARGETS, pmluTargetFor } from '../pmlu';
import { ZONES } from '../zones';

describe('PMLU stub', () => {
  it('declares no compliance rule yet', () => {
    // The guard that matters: nothing downstream may report a pass or fail
    // until the author supplies the rule.
    expect(PMLU_RULE).toBeNull();
    expect(PMLU_RULE_AVAILABLE).toBe(false);
    expect(PMLU_PLACEHOLDER).toBe('Awaiting PMLU compliance rule from author');
  });

  it('carries a target land use for every available zone', () => {
    for (const zone of ZONES.filter((z) => z.available)) {
      expect(pmluTargetFor(zone.id), `no PMLU target for ${zone.id}`).toBeDefined();
    }
  });

  it('names no target for the active pit or the reference forests', () => {
    expect(pmluTargetFor('mine')!.target).toBe('not_applicable');
    expect(pmluTargetFor('gongoni_forest')!.target).toBe('not_applicable');
    expect(pmluTargetFor('buda_forest')!.target).toBe('not_applicable');
  });

  it('cites a source for every target', () => {
    for (const t of PMLU_TARGETS) expect(t.source.length).toBeGreaterThan(0);
  });
});
