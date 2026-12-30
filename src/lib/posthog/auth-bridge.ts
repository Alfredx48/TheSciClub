import { TRIAL_ENABLED } from '@/lib/posthog';

/**
 * In-memory bridge from existing AccountProvider and page-speed hooks to the
 * lazy trial runtime. Never stores tokens, never calls getSession(), and adds
 * zero Supabase requests.
 */
export interface TrialAuthSession {
  userId: string;
  accessToken: string;
}

let currentSession: TrialAuthSession | null = null;
const authListeners = new Set<() => void>();
const readyListeners = new Set<(pathname: string, ms: number) => void>();

export function notifyTrialAuth(session: TrialAuthSession | null): void {
  if (!TRIAL_ENABLED && authListeners.size === 0) return;
  if (
    currentSession?.userId === session?.userId &&
    currentSession?.accessToken === session?.accessToken
  ) {
    return;
  }
  currentSession = session ? { userId: session.userId, accessToken: session.accessToken } : null;
  for (const listener of authListeners) listener();
}

export function getTrialAuthSession(): TrialAuthSession | null {
  return currentSession;
}

export function subscribeTrialAuth(listener: () => void): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

export function notifyTrialScreenReady(pathname: string, ms: number): void {
  if (!TRIAL_ENABLED && readyListeners.size === 0) return;
  for (const listener of readyListeners) listener(pathname, ms);
}

export function subscribeTrialScreenReady(
  listener: (pathname: string, ms: number) => void,
): () => void {
  readyListeners.add(listener);
  return () => {
    readyListeners.delete(listener);
  };
}

/** For tests. */
export function resetTrialAuthBridge(): void {
  currentSession = null;
  authListeners.clear();
  readyListeners.clear();
}
