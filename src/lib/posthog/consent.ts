import { getTrialAuthSession } from '@/lib/posthog/auth-bridge';

/**
 * Separate, voluntary device consent for the tests-only analytics trial and
 * geometry-only masked playback.
 *
 * - Default is OFF before explicit choice.
 * - Browser DNT or Global Privacy Control always wins, even after consent.
 * - Signed-in analytics consent is scoped by a non-reversible account tag so
 *   it never carries over to another member or signed-out user on shared devices.
 * - Replay consent is separate, requires analytics consent, and is bound to
 *   the current session/account so sign-out or switching accounts clears it.
 */

export type AnalyticsConsentChoice = 'unset' | 'granted' | 'declined';

export interface TrialConsentSnapshot {
  privacySignal: boolean;
  analyticsChoice: AnalyticsConsentChoice;
  analyticsAllowed: boolean;
  grantedAt: number | null;
  replayOptedIn: boolean;
  replayAllowed: boolean;
}

const ANALYTICS_KEY = 'thesciclub.trial-consent.v1';
const CONSENT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const OWNER_TAG_RE = /^u_[0-9a-f]{16}$/;

type ConsentOwner = 'anon' | `u_${string}`;

interface StoredConsent {
  choice: AnalyticsConsentChoice;
  at: number;
  owner: ConsentOwner | null;
}

/**
 * Non-reversible 64-bit tag for scoping localStorage consent to one account
 * on shared devices without writing raw user IDs to storage.
 */
function accountOwnerTag(accountId: string): `u_${string}` {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const input = `sciclub.trial.owner:${accountId}`;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  return `u_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

let replayState: { enabled: boolean; accountId: string | null; expiresAt: number } = {
  enabled: false,
  accountId: null,
  expiresAt: 0,
};
let cachedSnapshot: TrialConsentSnapshot | null = null;
const listeners = new Set<() => void>();
let storageListenerAttached = false;

function handleStorageEvent(event: StorageEvent): void {
  if (event.key !== null && event.key !== ANALYTICS_KEY) return;
  syncConsentFromStorage();
}

function ensureStorageListener(): void {
  if (storageListenerAttached || typeof window === 'undefined') return;
  window.addEventListener('storage', handleStorageEvent);
  storageListenerAttached = true;
}

/**
 * Re-read consent from localStorage (used on cross-tab `storage` events and
 * tab visibility return) and notify subscribers if anything changed.
 */
export function syncConsentFromStorage(): void {
  const prev = cachedSnapshot;
  const next = buildSnapshot();
  if (!next.analyticsAllowed) {
    replayState = { enabled: false, accountId: null, expiresAt: 0 };
  }
  const finalNext = buildSnapshot();
  if (
    prev?.privacySignal === finalNext.privacySignal &&
    prev.analyticsChoice === finalNext.analyticsChoice &&
    prev.analyticsAllowed === finalNext.analyticsAllowed &&
    prev.grantedAt === finalNext.grantedAt &&
    prev.replayOptedIn === finalNext.replayOptedIn &&
    prev.replayAllowed === finalNext.replayAllowed
  ) {
    return;
  }
  cachedSnapshot = finalNext;
  for (const listener of listeners) listener();
}

export function privacySignalActive(): boolean {
  if (typeof navigator === 'undefined') return false;
  const gpc = (navigator as Navigator & { globalPrivacyControl?: unknown }).globalPrivacyControl;
  return navigator.doNotTrack === '1' || gpc === true;
}

function readStoredConsent(now = Date.now()): StoredConsent {
  try {
    const raw = localStorage.getItem(ANALYTICS_KEY);
    if (!raw) return { choice: 'unset', at: 0, owner: null };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) {
      return { choice: 'unset', at: 0, owner: null };
    }
    const { choice, at, owner } = parsed as Partial<StoredConsent> & { owner?: unknown };
    if (
      (choice !== 'granted' && choice !== 'declined') ||
      typeof at !== 'number' ||
      !Number.isFinite(at) ||
      now - at > CONSENT_TTL_MS ||
      at > now + 60_000
    ) {
      localStorage.removeItem(ANALYTICS_KEY);
      return { choice: 'unset', at: 0, owner: null };
    }
    let normalizedOwner: ConsentOwner | null = null;
    if (owner === 'anon') {
      normalizedOwner = 'anon';
    } else if (typeof owner === 'string' && OWNER_TAG_RE.test(owner)) {
      normalizedOwner = owner;
    } else if (owner !== undefined && owner !== null) {
      localStorage.removeItem(ANALYTICS_KEY);
      return { choice: 'unset', at: 0, owner: null };
    }
    return { choice, at, owner: normalizedOwner };
  } catch {
    return { choice: 'unset', at: 0, owner: null };
  }
}

function writeStoredChoice(
  choice: AnalyticsConsentChoice,
  owner: ConsentOwner = 'anon',
  at = Date.now(),
): void {
  try {
    if (choice === 'unset') localStorage.removeItem(ANALYTICS_KEY);
    else localStorage.setItem(ANALYTICS_KEY, JSON.stringify({ choice, at, owner }));
  } catch {
    // Storage unavailable: keep fail-closed default.
  }
}

function effectiveStoredChoice(
  stored: StoredConsent,
  activeAccountId: string | null,
): { choice: AnalyticsConsentChoice; at: number } {
  if (stored.choice === 'unset') return { choice: 'unset', at: 0 };
  if (stored.owner?.startsWith('u_')) {
    if (activeAccountId === null || accountOwnerTag(activeAccountId) !== stored.owner) {
      return { choice: 'unset', at: 0 };
    }
    return { choice: stored.choice, at: stored.at };
  }
  // Signed-in accounts require their own separate member grant: an anonymous
  // or legacy grant never transfers across sign-in, while a decline is preserved.
  if (activeAccountId !== null) {
    if (stored.choice === 'declined') {
      return { choice: 'declined', at: stored.at };
    }
    return { choice: 'unset', at: 0 };
  }
  return { choice: stored.choice, at: stored.at };
}

function buildSnapshotForAccount(
  activeAccountId: string | null,
  now = Date.now(),
): TrialConsentSnapshot {
  const privacySignal = privacySignalActive();
  const stored = readStoredConsent(now);
  const effective = effectiveStoredChoice(stored, activeAccountId);
  const analyticsChoice = effective.choice;
  const analyticsAllowed = !privacySignal && analyticsChoice === 'granted';
  const grantedAt = analyticsAllowed ? effective.at : null;
  const replayOptedIn =
    replayState.enabled &&
    now < replayState.expiresAt &&
    (replayState.accountId === null || replayState.accountId === activeAccountId);
  const replayAllowed = analyticsAllowed && replayOptedIn;
  return {
    privacySignal,
    analyticsChoice,
    analyticsAllowed,
    grantedAt,
    replayOptedIn,
    replayAllowed,
  };
}

function buildSnapshot(now = Date.now()): TrialConsentSnapshot {
  const activeAccountId = getTrialAuthSession()?.userId ?? null;
  return buildSnapshotForAccount(activeAccountId, now);
}

/**
 * Evaluate current stored consent against an explicit account ID (e.g. the
 * outgoing identity during an auth transition before storage is rotated).
 */
export function getTrialConsentForAccount(
  accountId: string | null,
  now = Date.now(),
): TrialConsentSnapshot {
  return buildSnapshotForAccount(accountId, now);
}

function emit(): void {
  cachedSnapshot = buildSnapshot();
  for (const listener of listeners) listener();
}

export function getTrialConsent(): TrialConsentSnapshot {
  const next = buildSnapshot();
  if (
    cachedSnapshot?.privacySignal === next.privacySignal &&
    cachedSnapshot.analyticsChoice === next.analyticsChoice &&
    cachedSnapshot.analyticsAllowed === next.analyticsAllowed &&
    cachedSnapshot.grantedAt === next.grantedAt &&
    cachedSnapshot.replayOptedIn === next.replayOptedIn &&
    cachedSnapshot.replayAllowed === next.replayAllowed
  ) {
    return cachedSnapshot;
  }
  cachedSnapshot = next;
  return next;
}

export function subscribeTrialConsent(listener: () => void): () => void {
  ensureStorageListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setAnalyticsConsent(
  choice: AnalyticsConsentChoice,
  accountId?: string | null,
): void {
  const resolvedAccount =
    accountId !== undefined ? accountId : (getTrialAuthSession()?.userId ?? null);
  const owner: ConsentOwner = resolvedAccount ? accountOwnerTag(resolvedAccount) : 'anon';
  writeStoredChoice(choice, owner);
  if (choice !== 'granted') {
    replayState = { enabled: false, accountId: null, expiresAt: 0 };
  }
  emit();
}

export function setReplayConsent(enabled: boolean, accountId: string | null): void {
  const current = buildSnapshot();
  if (!enabled || privacySignalActive() || !current.analyticsAllowed) {
    replayState = { enabled: false, accountId: null, expiresAt: 0 };
  } else {
    replayState = {
      enabled: true,
      accountId,
      expiresAt: Date.now() + 2 * 60 * 60 * 1000,
    };
  }
  emit();
}

/**
 * Enforce shared-device consent isolation across auth boundaries:
 * - On sign-out, clear stored member consent so the next person starts unset.
 * - On sign-in, NEVER transfer an anonymous grant to a signed-in member
 *   (each member makes a separate choice); preserve a decline scoped to the
 *   member, and clear any prior different member's consent.
 * - Always clear replay consent across account boundaries.
 */
export function syncConsentForAccount(nextAccountId: string | null, signedOut = false): void {
  let changed = false;
  if (replayState.enabled && (nextAccountId === null || replayState.accountId !== nextAccountId)) {
    replayState = { enabled: false, accountId: null, expiresAt: 0 };
    changed = true;
  }
  const stored = readStoredConsent();
  if (signedOut && nextAccountId === null) {
    if (stored.choice !== 'unset') {
      writeStoredChoice('unset');
      changed = true;
    }
  } else if (nextAccountId !== null) {
    const nextOwner = accountOwnerTag(nextAccountId);
    if (stored.choice !== 'unset') {
      if (stored.owner === 'anon' || stored.owner === null) {
        if (stored.choice === 'declined') {
          writeStoredChoice('declined', nextOwner, stored.at);
        } else {
          writeStoredChoice('unset');
        }
        changed = true;
      } else if (stored.owner !== nextOwner) {
        writeStoredChoice('unset');
        changed = true;
      }
    }
  }
  if (changed) emit();
  else cachedSnapshot = buildSnapshot();
}

/** Clear replay consent on sign-out or account switch so it never carries over. */
export function clearReplayForAccountBoundary(nextAccountId: string | null): void {
  if (!replayState.enabled) return;
  if (nextAccountId === null || replayState.accountId !== nextAccountId) {
    replayState = { enabled: false, accountId: null, expiresAt: 0 };
    emit();
  }
}

/** For tests. */
export function resetTrialConsent(): void {
  replayState = { enabled: false, accountId: null, expiresAt: 0 };
  cachedSnapshot = null;
  writeStoredChoice('unset');
  listeners.clear();
  if (storageListenerAttached && typeof window !== 'undefined') {
    window.removeEventListener('storage', handleStorageEvent);
    storageListenerAttached = false;
  }
}
