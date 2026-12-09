/**
 * The legend panel's remembered state and its keyboard shortcut.
 */
import { describe, expect, it } from 'vitest';
import {
  LEGEND_STORAGE_KEY,
  isLegendToggleKey,
  readLegendOpen,
  writeLegendOpen,
  type StorageLike,
} from '../legendState';

function memoryStorage(seed: Record<string, string> = {}): StorageLike & { map: Map<string, string> } {
  const map = new Map(Object.entries(seed));
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

/** A browser with site data blocked: every access throws. */
const hostileStorage: StorageLike = {
  getItem() {
    throw new Error('SecurityError');
  },
  setItem() {
    throw new Error('QuotaExceededError');
  },
};

describe('readLegendOpen', () => {
  it('defaults to collapsed, so a first visit shows the whole map', () => {
    expect(readLegendOpen(memoryStorage())).toBe(false);
  });

  it('reads back what was written', () => {
    const storage = memoryStorage();
    writeLegendOpen(true, storage);
    expect(readLegendOpen(storage)).toBe(true);
    writeLegendOpen(false, storage);
    expect(readLegendOpen(storage)).toBe(false);
  });

  it('treats any other stored value as collapsed', () => {
    expect(readLegendOpen(memoryStorage({ [LEGEND_STORAGE_KEY]: 'yes' }))).toBe(false);
  });

  it('survives storage that throws, rather than taking the panel down', () => {
    expect(() => writeLegendOpen(true, hostileStorage)).not.toThrow();
    expect(readLegendOpen(hostileStorage)).toBe(false);
  });

  it('survives having no storage at all', () => {
    expect(() => writeLegendOpen(true, null)).not.toThrow();
    expect(readLegendOpen(null)).toBe(false);
  });
});

describe('isLegendToggleKey', () => {
  it('fires on a bare L, either case', () => {
    expect(isLegendToggleKey({ key: 'l' })).toBe(true);
    expect(isLegendToggleKey({ key: 'L' })).toBe(true);
  });

  it('ignores every other key', () => {
    for (const key of ['k', 'Escape', 'Enter', 'ArrowLeft', '1']) {
      expect(isLegendToggleKey({ key })).toBe(false);
    }
  });

  it('leaves modifier combinations to the browser', () => {
    expect(isLegendToggleKey({ key: 'l', ctrlKey: true })).toBe(false);
    expect(isLegendToggleKey({ key: 'l', metaKey: true })).toBe(false);
    expect(isLegendToggleKey({ key: 'l', altKey: true })).toBe(false);
  });

  it('does not steal the letter from a field being typed into', () => {
    // The year and period boxes are number inputs a visitor types into.
    for (const tagName of ['INPUT', 'TEXTAREA', 'SELECT']) {
      expect(isLegendToggleKey({ key: 'l', target: { tagName } })).toBe(false);
    }
    expect(isLegendToggleKey({ key: 'l', target: { isContentEditable: true } })).toBe(false);
  });

  it('still fires from the map or the page body', () => {
    expect(isLegendToggleKey({ key: 'l', target: { tagName: 'CANVAS' } })).toBe(true);
    expect(isLegendToggleKey({ key: 'l', target: { tagName: 'BODY' } })).toBe(true);
  });
});
