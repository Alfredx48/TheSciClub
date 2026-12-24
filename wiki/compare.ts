import { useSyncExternalStore } from 'react';

/**
 * Equipment picked to compare side by side (2026-12-23), from any list of handcycles or products.
 * Kept for the visit in the browser's session storage, so it survives moving between pages.
 * A handcycle is `handcycle=<slug>`, any other product `item=<slug>`, as their pages' addresses.
 */
export type Picked = `handcycle=${string}` | `item=${string}`;

/** More columns than this do not fit beside each other, even on a computer. */
export const MOST = 4;
const KEY = 'wiki-compare';

const read = (): readonly Picked[] => {
  try {
    const kept: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(kept)
      ? kept.filter((one): one is Picked => /^(handcycle|item)=/.test(String(one))).slice(0, MOST)
      : [];
  } catch {
    return [];
  }
};

let picked: readonly Picked[] = typeof window === 'undefined' ? [] : read();
const listeners = new Set<() => void>();

function set(next: readonly Picked[]) {
  picked = next;
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Private browsing may refuse it: the list still lasts while the page is open.
  }
  for (const listener of listeners) listener();
}

/** Picks it, or puts it back. Nothing past the most that fit. */
export function toggle(one: Picked) {
  if (picked.includes(one)) set(picked.filter((other) => other !== one));
  else if (picked.length < MOST) set([...picked, one]);
}

export const clear = () => {
  set([]);
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const NONE: readonly Picked[] = [];

export const usePicked = (): readonly Picked[] =>
  useSyncExternalStore(
    subscribe,
    () => picked,
    () => NONE,
  );
