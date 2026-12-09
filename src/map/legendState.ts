/**
 * Whether the legend panel is open, remembered per browser.
 *
 * Collapsed is the default, and a first-time visitor gets the whole map. Once
 * someone opens the panel that choice is theirs and should survive a reload,
 * which is the only reason this is persisted at all.
 *
 * Every access is guarded: localStorage throws in a private window, with site
 * data blocked, and in some embedded webviews. A browser that cannot store the
 * preference still gets a working panel, it just forgets between loads.
 */

export const LEGEND_STORAGE_KEY = 'kwale.legend.open';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
  } catch {
    return null;
  }
}

export function readLegendOpen(storage: StorageLike | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(LEGEND_STORAGE_KEY) === 'open';
  } catch {
    return false;
  }
}

export function writeLegendOpen(
  open: boolean,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(LEGEND_STORAGE_KEY, open ? 'open' : 'closed');
  } catch {
    // Storage is full or blocked. The panel still works for this page load.
  }
}

/**
 * Should this keystroke toggle the legend?
 *
 * "L" is a bare letter, so it has to stay out of the way of typing: the year
 * and period boxes are number inputs a visitor types into, and a shortcut that
 * fired there would be a panel opening mid-edit. Modifier combinations belong
 * to the browser and the operating system, never to this app.
 */
export function isLegendToggleKey(event: {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: unknown;
}): boolean {
  if (event.key !== 'l' && event.key !== 'L') return false;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;

  const target = event.target as
    | { tagName?: string; isContentEditable?: boolean }
    | null
    | undefined;
  if (!target) return true;
  if (target.isContentEditable) return false;
  const tag = (target.tagName ?? '').toUpperCase();
  return tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT';
}
