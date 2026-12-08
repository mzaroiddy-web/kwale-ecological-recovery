/**
 * The cover fields are the one part of the report a reader types themselves,
 * so the tests are about not losing their work and not falling over when the
 * browser refuses to store it.
 */
import { describe, expect, it } from 'vitest';
import {
  COVER_STORAGE_KEY,
  clearCoverFields,
  defaultCoverFields,
  defaultLimitations,
  loadCoverFields,
  proseLines,
  saveCoverFields,
  type CoverFields,
} from '../coverFields';
import type { StorageLike } from '../../onboarding/storage';

function memoryStorage(seed: Record<string, string> = {}): StorageLike {
  const map = new Map(Object.entries(seed));
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

/** A storage that throws on every access, as a blocked browser does. */
const hostileStorage: StorageLike = {
  getItem() {
    throw new Error('blocked');
  },
  setItem() {
    throw new Error('blocked');
  },
  removeItem() {
    throw new Error('blocked');
  },
};

const defaults = defaultCoverFields({ period: '2013–2026' });

describe('defaultCoverFields', () => {
  it('prefills the author, institution and today', () => {
    expect(defaults.preparedBy).not.toBe('');
    expect(defaults.institution).not.toBe('');
    expect(defaults.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(defaults.period).toBe('2013–2026');
  });

  it('leaves the conclusion for the author to write', () => {
    expect(defaults.conclusion).toBe('');
  });

  it('prefills limitations with the quality threshold actually in use', () => {
    expect(defaultLimitations(70)).toContain('70 %');
    expect(defaultLimitations(60)).toContain('60 %');
  });

  it('keeps the limitations that weaken the study’s own headline', () => {
    // A prefill that only listed flattering caveats would be worse than none.
    const text = defaults.limitations;
    expect(text).toContain('saturates');
    expect(text).toContain('understates recovery');
    expect(text).toContain('treat years as replicates');
  });
});

describe('loadCoverFields', () => {
  it('returns the defaults when nothing is stored', () => {
    expect(loadCoverFields(defaults, memoryStorage())).toEqual(defaults);
  });

  it('round-trips what was saved', () => {
    const storage = memoryStorage();
    const edited: CoverFields = { ...defaults, preparedBy: 'A. Reader' };
    saveCoverFields(edited, storage);
    expect(loadCoverFields(defaults, storage).preparedBy).toBe('A. Reader');
  });

  it('fills a field added after the value was stored', () => {
    // Merged over the defaults, so an older saved payload does not come back
    // with an empty title just because that key did not exist then.
    const storage = memoryStorage({
      [COVER_STORAGE_KEY]: JSON.stringify({ preparedBy: 'A. Reader' }),
    });
    const got = loadCoverFields(defaults, storage);
    expect(got.preparedBy).toBe('A. Reader');
    expect(got.title).toBe(defaults.title);
  });

  it('ignores non-string values rather than trusting them', () => {
    const storage = memoryStorage({
      [COVER_STORAGE_KEY]: JSON.stringify({ preparedBy: 42, title: 'Kept' }),
    });
    const got = loadCoverFields(defaults, storage);
    expect(got.preparedBy).toBe(defaults.preparedBy);
    expect(got.title).toBe('Kept');
  });

  it('falls back to the defaults on unparseable storage', () => {
    const storage = memoryStorage({ [COVER_STORAGE_KEY]: 'not json' });
    expect(loadCoverFields(defaults, storage)).toEqual(defaults);
  });

  it('survives a browser that throws on every access', () => {
    expect(() => loadCoverFields(defaults, hostileStorage)).not.toThrow();
    expect(loadCoverFields(defaults, hostileStorage)).toEqual(defaults);
    expect(() => saveCoverFields(defaults, hostileStorage)).not.toThrow();
    expect(() => clearCoverFields(hostileStorage)).not.toThrow();
  });

  it('works with no storage at all', () => {
    expect(loadCoverFields(defaults, null)).toEqual(defaults);
    expect(() => saveCoverFields(defaults, null)).not.toThrow();
  });
});

describe('clearCoverFields', () => {
  it('forgets what was saved', () => {
    const storage = memoryStorage();
    saveCoverFields({ ...defaults, preparedBy: 'A. Reader' }, storage);
    clearCoverFields(storage);
    expect(loadCoverFields(defaults, storage)).toEqual(defaults);
  });
});

describe('proseLines', () => {
  it('splits on newlines and drops blank lines', () => {
    expect(proseLines('one\n\n  two  \nthree\n')).toEqual(['one', 'two', 'three']);
  });

  it('is empty for empty text', () => {
    expect(proseLines('')).toEqual([]);
    expect(proseLines('   \n  ')).toEqual([]);
  });
});
