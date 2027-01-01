import { useSyncExternalStore } from 'react';

// This browser's viewer preference only. Access is checked separately by the
// app and Worker. Never change the member's analytics or recording choices.
const key = 'sci-club:heatmap-viewer';
const listeners = new Set<() => void>();
let enabled: boolean | undefined;

function current() {
  if (enabled === undefined) {
    try {
      enabled = localStorage.getItem(key) === '1';
    } catch {
      enabled = false;
    }
  }
  return enabled;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  function sync(event: StorageEvent) {
    if (event.key !== key && event.key !== null) return;
    enabled = event.newValue === '1';
    listener();
  }
  window.addEventListener('storage', sync);
  return () => {
    window.removeEventListener('storage', sync);
    listeners.delete(listener);
  };
}

export function useHeatmapMode() {
  return useSyncExternalStore(subscribe, current, () => false);
}

export function setHeatmapMode(next: boolean, scope: 'tab' | 'browser' = 'browser') {
  enabled = next;
  if (scope === 'browser')
    try {
      if (next) localStorage.setItem(key, '1');
      else localStorage.removeItem(key);
    } catch {
      // Still works in this tab when browser storage is unavailable.
    }
  for (const listener of listeners) listener();
}
