import { useSyncExternalStore } from 'react';

/**
 * Whether the database has said this copy of the app asks for a table,
 * column or function it no longer has (describe-error.ts). The owner,
 * 2026-12-09: "We should throw at least a pop up with the link to the website
 * and to update the app … In case we make db changes that are not backwards
 * compatible." Raised once a page load; Not now puts it away until the next.
 */

type State = 'none' | 'shown' | 'dismissed';
let state: State = 'none';
const listeners = new Set<() => void>();

function tell(next: State): void {
  state = next;
  for (const listener of listeners) listener();
}

export function noteOutOfStep(): void {
  if (state === 'none') tell('shown');
}

export function dismissOutOfStep(): void {
  tell('dismissed');
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while the pop-up should show. */
export function useOutOfStep(): boolean {
  return useSyncExternalStore(subscribe, () => state === 'shown');
}

/** True from the first time it shows, put away or not. */
export function useOutOfStepRaised(): boolean {
  return useSyncExternalStore(subscribe, () => state !== 'none');
}

/** For tests. */
export function resetOutOfStep(): void {
  state = 'none';
  listeners.clear();
}
