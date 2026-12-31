import { useLayoutEffect, useSyncExternalStore } from 'react';
import type { TrialAction, TrialErrorCode, TrialSurvey, TrialTools } from '@/lib/trial-contract';

/**
 * Public entry point for the optional website analytics.
 *
 * Builds with neither or both analytics switches compile every export to a
 * synchronous no-op and drop the lazy runtime from the bundle completely.
 */
export const LIVE_ANALYTICS = import.meta.env.VITE_LIVE_ANALYTICS === '1';
export const TRIAL_ENABLED = (import.meta.env.VITE_POSTHOG_TRIAL === '1') !== LIVE_ANALYTICS;

export const DEFAULT_TRIAL_TOOLS: TrialTools = Object.freeze({
  flag: false,
  variant: null,
  survey: false,
});

export interface TrialRuntime {
  trackAction(action: TrialAction): void;
  trialExposed(): void;
  trialSurvey(answer: TrialSurvey): void;
  trackErrorCode(code: TrialErrorCode, frame?: string): void;
  getTools(): TrialTools;
  subscribeTools(listener: () => void): () => void;
  isCollecting(): boolean;
  subscribeCollecting(listener: () => void): () => void;
  setReplayPaused(token: symbol, active: boolean): void;
}

let runtime: TrialRuntime | null = null;
let unsubscribeRuntime: (() => void) | null = null;
let unsubscribeCollecting: (() => void) | null = null;
const toolListeners = new Set<() => void>();
const collectingListeners = new Set<() => void>();
const pausedTokens = new Set<symbol>();

function notifyTools(): void {
  for (const listener of toolListeners) listener();
}

function notifyCollecting(): void {
  for (const listener of collectingListeners) listener();
}

function subscribeTools(listener: () => void): () => void {
  toolListeners.add(listener);
  return () => {
    toolListeners.delete(listener);
  };
}

function subscribeCollecting(listener: () => void): () => void {
  collectingListeners.add(listener);
  return () => {
    collectingListeners.delete(listener);
  };
}

function getToolsSnapshot(): TrialTools {
  return runtime ? runtime.getTools() : DEFAULT_TRIAL_TOOLS;
}

function getCollectingSnapshot(): boolean {
  return runtime ? runtime.isCollecting() : false;
}

/** Internal: wired by the lazy trial runtime once loaded on tests builds. */
export function registerTrialRuntime(next: TrialRuntime | null): void {
  unsubscribeRuntime?.();
  unsubscribeRuntime = null;
  unsubscribeCollecting?.();
  unsubscribeCollecting = null;
  runtime = next;
  if (next) {
    unsubscribeRuntime = next.subscribeTools(notifyTools);
    unsubscribeCollecting = next.subscribeCollecting(notifyCollecting);
    for (const token of pausedTokens) next.setReplayPaused(token, true);
  }
  notifyTools();
  notifyCollecting();
}

/** Record a fixed categorical product action. Never throws or blocks. */
export function trackAction(action: TrialAction): void {
  if (!TRIAL_ENABLED || !runtime) return;
  try {
    runtime.trackAction(action);
  } catch {
    // Analytics must never interrupt user actions.
  }
}

/** Record one visible A/B exposure for the active assignment. */
export function trialExposed(): void {
  if (!TRIAL_ENABLED || !runtime) return;
  try {
    runtime.trialExposed();
  } catch {
    // Fail silently.
  }
}

/** Record a fixed-choice survey lifecycle event. */
export function trialSurvey(answer: TrialSurvey): void {
  if (!TRIAL_ENABLED || !runtime) return;
  try {
    runtime.trialSurvey(answer);
  } catch {
    // Fail silently.
  }
}

/** Record an allowlisted error code and optional normalized bundle frame. */
export function trackErrorCode(code: TrialErrorCode, frame?: string): void {
  if (!TRIAL_ENABLED || !runtime) return;
  try {
    runtime.trackErrorCode(code, frame);
  } catch {
    // Fail silently.
  }
}

/** Reactive trial tool switches. Always defaults to false / null. */
export function useTrialTools(): TrialTools {
  const tools = useSyncExternalStore(
    TRIAL_ENABLED ? subscribeTools : noopSubscribe,
    TRIAL_ENABLED ? getToolsSnapshot : getDefaultTools,
    getDefaultTools,
  );
  return TRIAL_ENABLED ? tools : DEFAULT_TRIAL_TOOLS;
}

/**
 * Reactive check for whether the trial runtime is ready and currently accepting
 * actions (consented, not kill-switched, not failed). Always false in production.
 */
export function useTrialCollecting(): boolean {
  const collecting = useSyncExternalStore(
    TRIAL_ENABLED ? subscribeCollecting : noopSubscribe,
    TRIAL_ENABLED ? getCollectingSnapshot : getDefaultCollecting,
    getDefaultCollecting,
  );
  return TRIAL_ENABLED ? collecting : false;
}

/** Pause masked replay synchronously before paint while a sensitive overlay is open. */
export function usePauseTrialReplay(active: boolean): void {
  useLayoutEffect(() => {
    if (!TRIAL_ENABLED || !active) return;
    const token = Symbol('trial-replay-pause');
    pausedTokens.add(token);
    runtime?.setReplayPaused(token, true);
    return () => {
      pausedTokens.delete(token);
      runtime?.setReplayPaused(token, false);
    };
  }, [active]);
}

function noopSubscribe(): () => void {
  return () => undefined;
}

function getDefaultTools(): TrialTools {
  return DEFAULT_TRIAL_TOOLS;
}

function getDefaultCollecting(): boolean {
  return false;
}
