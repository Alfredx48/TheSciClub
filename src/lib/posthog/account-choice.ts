import { LIVE_ANALYTICS, TRIAL_ENABLED } from '@/lib/posthog';
import { TRIAL_DISCLOSURE } from '@/lib/trial-contract';
import { getTrialAuthSession, subscribeTrialAuth } from './auth-bridge';
import type { AnalyticsConsentChoice } from './consent';
import { onGatewayDenied, resolveTrialApiBase } from './transport';

// Only the test Worker has the account preference binding. Never fall back to a
// device grant (including one left by the earlier trial) on this build.
export const ACCOUNT_CHOICE = TRIAL_ENABLED && !LIVE_ANALYTICS;
type Decision = Exclude<AnalyticsConsentChoice, 'unset'>;
interface Preference {
  owner: string | null;
  choice: AnalyticsConsentChoice;
  revision: number;
  at: number;
  status: 'loading' | 'ready' | 'saving' | 'error';
}
const empty: Preference = { owner: null, choice: 'unset', revision: 0, at: 0, status: 'loading' };
let current = empty;
let operation = 0;
let lastDenial = 0;
let observing = false;
const listeners = new Set<() => void>();
const signal = 'club.analytics.changed';

export function accountChoice() {
  return current.owner === getTrialAuthSession()?.userId ? current : empty;
}
function publish(value: Preference) {
  current = value;
  for (const listener of listeners) listener();
}

export function subscribeChoice(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Non-reversible 64-bit tag for scoping localStorage consent to one account
 * on shared devices without writing raw user IDs to storage.
 */
export function accountOwnerTag(accountId: string): `u_${string}` {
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

// Remember only unsent refusals locally. A local value can never grant access.
const withdrawals = new Set<string>();
function pending(owner: string) {
  const key = `club.withdraw.${accountOwnerTag(owner)}`;
  try {
    return withdrawals.has(key) || localStorage.getItem(key) === '1';
  } catch {
    return withdrawals.has(key);
  }
}
function remember(owner: string, decline: boolean) {
  const key = `club.withdraw.${accountOwnerTag(owner)}`;
  if (decline) withdrawals.add(key);
  else withdrawals.delete(key);
  try {
    if (decline) localStorage.setItem(key, '1');
    else localStorage.removeItem(key);
  } catch {
    /* Retry in memory when storage is unavailable. */
  }
}

function refresh() {
  const owner = getTrialAuthSession()?.userId ?? null;
  if (owner !== current.owner) {
    operation++;
    publish({ ...empty, owner });
  } else if (current.status === 'saving') return;
  if (owner) void exchange();
}

// One subscription for the lazy runtime and the agreement step. Auth changes
// come from the club's existing session, never an extra auth lookup.
export function observeChoice() {
  if (!ACCOUNT_CHOICE || observing) return;
  observing = true;
  subscribeTrialAuth(refresh);
  onGatewayDenied((status) => {
    if (current.choice !== 'granted') return;
    operation++;
    publish({ ...empty, owner: current.owner, status: 'error' });
    if (status === 403 && Date.now() - lastDenial > 30000) {
      lastDenial = Date.now();
      refresh();
    }
  });
  window.addEventListener('storage', (e) => {
    if (e.key === signal) refresh();
    if (
      current.owner &&
      e.key === `club.withdraw.${accountOwnerTag(current.owner)}` &&
      e.newValue === '1' &&
      current.status !== 'saving'
    ) {
      operation++;
      publish({ ...empty, owner: current.owner, status: 'error' });
    }
  });
  window.addEventListener('pageshow', (e) => {
    if (e.persisted) refresh();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
  });
  window.addEventListener('online', refresh);
  refresh();
}

export function retryChoice() {
  refresh();
}

export function saveChoice(choice: Decision, expected: Preference) {
  if (expected !== accountChoice() || expected.status !== 'ready') return;
  if (choice === 'declined' && expected.owner) remember(expected.owner, true);
  void exchange(choice);
}

async function exchange(choice?: Decision, retry = true) {
  const session = getTrialAuthSession();
  const base = resolveTrialApiBase();
  if (!ACCOUNT_CHOICE || !session || base === null) return;
  const owner = session.userId;
  const version = ++operation;
  const previous = current;
  if (choice) publish({ ...previous, choice: 'unset', status: 'saving' });
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, 5000);
  try {
    const response = await fetch(`${base}/analytics/consent`, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        'Content-Type': 'application/json',
        'X-Consent-Disclosure': TRIAL_DISCLOSURE,
      },
      body: JSON.stringify(choice ? { choice, revision: previous.revision } : {}),
    });
    if (version !== operation) return;
    if (response.status === 409 && choice) {
      if (choice === 'declined' && !retry) throw new Error();
      await exchange(undefined, retry);
      return;
    }
    if (!response.ok) throw new Error();
    const data: unknown = await response.json();
    if (version !== operation || owner !== getTrialAuthSession()?.userId) return;
    if (
      !data ||
      typeof data !== 'object' ||
      !('choice' in data) ||
      !('revision' in data) ||
      (data.choice !== 'granted' && data.choice !== 'declined' && data.choice !== 'unset') ||
      typeof data.revision !== 'number' ||
      !Number.isSafeInteger(data.revision) ||
      data.revision < 0 ||
      (choice && data.choice !== choice)
    )
      throw new Error();
    if (pending(owner)) {
      if (data.choice !== 'declined') {
        current = { ...empty, owner, revision: data.revision };
        await exchange('declined', false);
        return;
      }
      remember(owner, false);
    }
    const unchanged =
      data.revision === previous.revision &&
      data.choice === previous.choice &&
      previous.status === 'ready';
    // Another device may have withdrawn and granted again while this tab slept.
    // Invalidate the old proof, queues and session recording before the new grant.
    if (!unchanged && previous.choice === 'granted' && data.choice === 'granted') {
      publish({ ...empty, owner });
    }
    if (!unchanged)
      publish({
        owner,
        choice: data.choice,
        revision: data.revision,
        at: Date.now(),
        status: 'ready',
      });
    if (choice) {
      try {
        localStorage.setItem(signal, String(Date.now()));
      } catch {
        /* Server still enforces withdrawal. */
      }
    }
  } catch {
    if (version === operation) {
      publish({ ...empty, owner, status: 'error' });
      if (choice === 'declined' && retry) {
        setTimeout(() => {
          if (operation === version && owner === getTrialAuthSession()?.userId)
            void exchange(undefined, false);
        }, 2000);
      }
    }
  } finally {
    clearTimeout(timer);
  }
}
