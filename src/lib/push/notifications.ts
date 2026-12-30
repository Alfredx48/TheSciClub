import { Capacitor } from '@capacitor/core';
import { useCallback, useEffect, useState } from 'react';
import { describeError, describeThrown } from '@/lib/describe-error';
import { appVersion, RELEASE, thisDevice } from '@/lib/installed-app';
import { trackAction } from '@/lib/posthog';
import { onForgetSharedReads } from '@/lib/shared-reads';
import { sessionIdOf } from '@/lib/sign-in-record';
import { isAndroidApp, isNative, isStandalone } from '@/lib/standalone';
import { getSupabase } from '@/lib/supabase';

/**
 * Turning notifications on and off for this device (HANDOFF.md, "Next up: notifications on an
 * iPhone"). Screen tests stub this module: `pushManager` and the rpc are both the network.
 *
 * The website row shows only when `VITE_VAPID_PUBLIC_KEY` is set: no switch for notifications
 * nobody sends (CONTEXT.md).
 *
 * Five states. iOS has no `PushManager` in a Safari tab, so "cannot" splits into *install* (a tab)
 * and *unsupported* (installed, iOS before 16.4). Then *off*, *on*, and *refused* (the system will
 * not ask again, so the row points to Settings).
 *
 * iOS ignores a permission request not directly from a tap, and any await first can lose the
 * gesture: `turnOn` calls `Notification.requestPermission()` before anything else. Do not move it.
 *
 * Store apps use APNs or FCM instead (app-push.ts).
 */

export type NotificationState = 'install' | 'unsupported' | 'off' | 'on' | 'refused';

export interface DeviceFacts {
  /** A service worker, `PushManager` and `Notification` all exist here. */
  canPush: boolean;
  /** Running as the installed app rather than in a browser tab. */
  standalone: boolean;
  permission: NotificationPermission;
  /** This browser holds a subscription and the club has it on file as the viewer's. */
  subscribed: boolean;
}

/** Pure: which of the five the row is in. Tested as a table. */
export function notificationState(facts: DeviceFacts): NotificationState {
  if (!facts.canPush) return facts.standalone ? 'unsupported' : 'install';
  if (facts.permission === 'denied') return 'refused';
  if (facts.permission === 'granted' && facts.subscribed) return 'on';
  return 'off';
}

/** The public half of the VAPID pair, or null while the feature is switched off. */
export function vapidPublicKey(): string | null {
  const key = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
  return key && key.trim() !== '' ? key.trim() : null;
}

/** base64url → bytes, which is how `applicationServerKey` is safest handed over. */
export function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function sameBytes(a: ArrayBuffer | null, b: Uint8Array): boolean {
  if (a?.byteLength !== b.byteLength) return false;
  const view = new Uint8Array(a);
  return view.every((byte, i) => byte === b[i]);
}

/** The store app uses native notifications. */
export function isAppPush(): boolean {
  return (
    (isNative() && Capacitor.getPlatform() === 'ios') ||
    (isAndroidApp() && import.meta.env.VITE_ANDROID_PUSH === 'true')
  );
}

/** The club can notify here: the iPhone app, or a website with the VAPID key. */
export function notificationsOffered(): boolean {
  return isAppPush() || (!isNative() && vapidPublicKey() !== null);
}

const loadApp = () => import('@/lib/push/app-push');

/**
 * The app icon's number (iPhone app, iOS 16.4+ Home Screen, installed Chrome). A push sets it
 * while closed; src/lib/icon-badge.ts while open. 0 clears it. Never fails.
 */
export function showOnAppIcon(count: number): Promise<void> {
  if (isAppPush() && !isAndroidApp()) {
    return loadApp()
      .then((app) => app.setIconBadge(count))
      .catch(() => undefined);
  }
  // TypeScript's DOM library declares these everywhere; the platform has them
  // only where there is an icon to put a number on.
  if (isNative() || !('setAppBadge' in navigator)) return Promise.resolve();
  const pending = count > 0 ? navigator.setAppBadge(count) : navigator.clearAppBadge();
  return pending.catch(() => undefined);
}

function canPush(): boolean {
  if (isNative()) return false;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/**
 * Asking on opening from the Home Screen (the owner, 2026-10-05): Safari sign-up cannot ask, and
 * iOS never says when a web app is installed. Asks while the permission is still `default` and
 * this phone has not said "Not now" in five days (the owner, 2026-10-21). Storage blocked means
 * never ask: asking every launch is worse.
 */
const ASKED_KEY = 'thesciclub.notificationsAsked';
export const ASK_AGAIN_AFTER_DAYS = 5;

export function notificationsAskedRecently(now: number = Date.now()): boolean {
  let stored: string | null;
  try {
    stored = localStorage.getItem(ASKED_KEY);
  } catch {
    return true;
  }
  if (stored === null) return false;
  const at = Date.parse(stored);
  return Number.isFinite(at) && now - at < ASK_AGAIN_AFTER_DAYS * 86_400_000;
}

export function markNotificationsAsked(): void {
  try {
    localStorage.setItem(ASKED_KEY, new Date().toISOString());
  } catch {
    // Nothing to do: notificationsAskedRecently says yes when it cannot read.
  }
}

export interface OpeningFacts {
  /** The club can send: `VITE_VAPID_PUBLIC_KEY` is set. */
  enabled: boolean;
  standalone: boolean;
  /** The system's permission, or null where there are no notifications at all. */
  permission: NotificationPermission | null;
  /** This phone answered "Not now" in the last five days. */
  askedRecently: boolean;
}

/**
 * A member has just sent something: a message, a reply or a topic (the owner,
 * 2026-11-15: ask for notifications "after the first time a user makes a
 * comment or sends a chat"). AskAfterSending listens.
 */
export const SENT_EVENT = 'club:sent';

/** Why the club asks: something sent, or Going on an event (the owner, 2026-11-15). */
export type AskReason = 'sent' | 'going';

export function noteSent(reason: AskReason = 'sent'): void {
  window.dispatchEvent(new CustomEvent<AskReason>(SENT_EVENT, { detail: reason }));
}

/** Pure: whether the club may ask for notifications now. Tested as a table. */
export function mayAskForNotifications(facts: OpeningFacts): boolean {
  return (
    facts.enabled && facts.standalone && facts.permission === 'default' && !facts.askedRecently
  );
}

export function openingFacts(): OpeningFacts {
  return {
    enabled: vapidPublicKey() !== null,
    standalone: isStandalone(),
    permission: canPush() ? Notification.permission : null,
    askedRecently: notificationsAskedRecently(),
  };
}

/**
 * openingFacts for the iPhone app, whose permission iOS answers asynchronously.
 * Asks from the first launch, once signed in (the owner, 2026-11-09).
 */
export async function appOpeningFacts(): Promise<OpeningFacts> {
  const askedRecently = notificationsAskedRecently();
  const { appPermission } = await loadApp();
  return { enabled: true, standalone: true, permission: await appPermission(), askedRecently };
}

// A device preference belongs to an account, not everyone using this phone.
// Keep it through logout; browser permission alone is not consent for a new account.
const PREFERENCE_KEY = 'thesciclub.deviceNotifications.';

function rememberedPreference(userId: string): string | null {
  try {
    return localStorage.getItem(PREFERENCE_KEY + userId);
  } catch {
    return null;
  }
}

function rememberPreference(userId: string, enabled: boolean): void {
  try {
    localStorage.setItem(PREFERENCE_KEY + userId, enabled ? 'on' : 'off');
  } catch {
    // Restoring without a saved preference would opt in the wrong account.
  }
}

// Background launch restoration repairs a lost subscription at most once a day
// unless the member signs in fresh or the system notification permission changes.
const RESTORED_KEY = 'thesciclub.deviceNotificationsRestored.';
export const RESTORE_INTERVAL_MS = 24 * 60 * 60 * 1000;

interface RestoredStamp {
  at: number;
  permission: NotificationPermission;
  sessionId: string | null;
  state: NotificationState;
}

function readRestoredStamp(userId: string): RestoredStamp | null {
  try {
    const raw = localStorage.getItem(RESTORED_KEY + userId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RestoredStamp>;
    if (
      typeof parsed.at !== 'number' ||
      typeof parsed.permission !== 'string' ||
      typeof parsed.state !== 'string'
    ) {
      return null;
    }
    return {
      at: parsed.at,
      permission: parsed.permission,
      sessionId: typeof parsed.sessionId === 'string' ? parsed.sessionId : null,
      state: parsed.state,
    };
  } catch {
    return null;
  }
}

function rememberRestored(userId: string, stamp: RestoredStamp): void {
  try {
    localStorage.setItem(RESTORED_KEY + userId, JSON.stringify(stamp));
  } catch {
    // Restored again next launch, which is the safe way to fail.
  }
}

function clearRestoredStamps(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i -= 1) {
      const key = localStorage.key(i);
      if (key?.startsWith(RESTORED_KEY)) localStorage.removeItem(key);
    }
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

onForgetSharedReads(clearRestoredStamps);

async function currentSessionId(): Promise<string | null> {
  try {
    const { data } = await getSupabase().auth.getSession();
    return data.session ? sessionIdOf(data.session) : null;
  } catch {
    return null;
  }
}

async function currentPermission(): Promise<NotificationPermission> {
  if (isAppPush()) return (await loadApp()).appPermission();
  return canPush() ? Notification.permission : 'default';
}

// Finish a subscription write before logout removes it. Likewise, a delayed
// logout cleanup must finish before the next login restores delivery.
let deviceWork: Promise<unknown> = Promise.resolve();
let revision = 0;

function inDeviceOrder<T>(action: () => Promise<T>): Promise<T> {
  const pending = deviceWork.then(action);
  deviceWork = pending.catch(() => undefined);
  return pending;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** Raced against a clock: `ready` never settles with no worker (dev server, a first visit). */
async function readyWorker(): Promise<ServiceWorkerRegistration | null> {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((resolve) =>
      setTimeout(() => {
        resolve(null);
      }, 10_000),
    ),
  ]);
}

/** The device's subscription may be gone from the club (dead, or taken by another account). */
async function heldBy(userId: string, endpoint: string): Promise<boolean> {
  const { data, error } = await getSupabase()
    .from('push_subscriptions')
    .select('endpoint')
    .eq('member_id', userId)
    .eq('endpoint', endpoint)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}

const noted = new Set<string>();

/**
 * This device's kind and versions on its row, once a load, so Admin › Sent can tell the App Store
 * app from the Home Screen one and say which version a push went to (20261123020000). Best
 * effort: a database without the function yet answers "no such function", which is ignored.
 */
function noteDevice(endpoint: string, fresh = false): void {
  if (noted.has(endpoint) && !fresh) return;
  noted.add(endpoint);
  void appVersion()
    .then((version) =>
      getSupabase().rpc('note_my_push_device', {
        p_endpoint: endpoint,
        p_device: thisDevice(),
        p_release: RELEASE,
        p_app_version: version,
      }),
    )
    .catch(() => undefined);
}

/** This iPhone's endpoint, or null when iOS has not been allowed to notify. */
async function appDeviceEndpoint(): Promise<string | null> {
  const app = await loadApp();
  if ((await app.appPermission()) !== 'granted') return null;
  return app.appEndpoint(await app.appToken());
}

async function readAppState(userId: string): Promise<NotificationState> {
  const app = await loadApp();
  const permission = await app.appPermission();
  if (isAndroidApp()) {
    const installation = app.androidPushInstallation();
    const subscribed =
      permission === 'granted' &&
      installation !== null &&
      (await holdsAndroidInstallation(userId, installation));
    if (subscribed) rememberPreference(userId, true);
    return notificationState({ canPush: true, standalone: true, permission, subscribed });
  }
  const endpoint = permission === 'granted' ? await appDeviceEndpoint() : null;
  const subscribed = endpoint !== null && (await heldBy(userId, endpoint));
  if (subscribed) {
    rememberPreference(userId, true);
    noteDevice(endpoint);
  }
  return notificationState({ canPush: true, standalone: true, permission, subscribed });
}

async function holdsAndroidInstallation(userId: string, installation: string): Promise<boolean> {
  const { data, error } = await getSupabase()
    .from('push_subscriptions')
    .select('endpoint')
    .eq('member_id', userId)
    .eq('fcm_installation', installation)
    .maybeSingle();
  if (error) throw error;
  return data !== null;
}

async function removeAndroidInstallation(userId: string): Promise<void> {
  const app = await loadApp();
  const installation = app.androidPushInstallation();
  const clear = app.clearAndroidNotifications().catch(() => undefined);
  if (installation) {
    const { error } = await getSupabase()
      .from('push_subscriptions')
      .delete()
      .eq('member_id', userId)
      .eq('fcm_installation', installation);
    if (error) throw error;
  }
  await clear;
}

export async function readDeviceState(userId: string): Promise<NotificationState> {
  if (isAppPush()) return readAppState(userId);
  const push = canPush();
  let subscribed = false;
  if (push) {
    const subscription = await currentSubscription();
    if (subscription) {
      subscribed = await heldBy(userId, subscription.endpoint);
      if (subscribed) {
        rememberPreference(userId, true);
        noteDevice(subscription.endpoint);
      }
    }
  }
  return notificationState({
    canPush: push,
    standalone: isStandalone(),
    permission: push ? Notification.permission : 'default',
    subscribed,
  });
}

export type Outcome = { ok: true; state: NotificationState } | { ok: false; error: string };

const NOT_TURNED_ON = 'Notifications were not turned on.';

export async function turnOnNotifications(userId: string): Promise<Outcome> {
  if (isAppPush()) return turnOnApp(userId);
  const key = vapidPublicKey();
  if (!key || isNative()) return { ok: false, error: NOT_TURNED_ON };

  const requestedRevision = revision;
  // First, and before any await — see the header.
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return { ok: true, state: 'refused' };
  if (permission !== 'granted') return { ok: true, state: 'off' };

  return inDeviceOrder(() =>
    requestedRevision === revision
      ? subscribeDevice(userId, key)
      : Promise.resolve<Outcome>({ ok: false, error: NOT_TURNED_ON }),
  );
}

async function subscribeDevice(userId: string, key: string): Promise<Outcome> {
  const registration = await readyWorker();
  if (!registration) {
    return {
      ok: false,
      error: `${NOT_TURNED_ON} The club is still starting up. Try again in a minute.`,
    };
  }

  let subscription: PushSubscription;
  try {
    const serverKey = base64UrlToBytes(key);
    let existing = await registration.pushManager.getSubscription();
    // A subscription made under another key cannot be sent to with ours; the
    // push service refuses it. Only happens if the key is ever changed.
    if (existing && !sameBytes(existing.options.applicationServerKey, serverKey)) {
      await existing.unsubscribe();
      existing = null;
    }
    subscription =
      existing ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: serverKey,
      }));
  } catch (e) {
    // The browser's own words ("Registration failed - push service error")
    // are not a sentence a member can act on.
    console.error(e);
    return {
      ok: false,
      error: `${NOT_TURNED_ON} This device could not reach its notification service. Try again in a minute.`,
    };
  }

  return registerSubscription(userId, subscription);
}

async function registerSubscription(
  userId: string,
  subscription: PushSubscription,
): Promise<Outcome> {
  // The account may have changed while waiting for the worker or the network.
  const { data, error: sessionError } = await getSupabase().auth.getSession();
  if (sessionError) throw sessionError;
  if (data.session?.user.id !== userId) return { ok: false, error: NOT_TURNED_ON };

  const { endpoint, keys } = subscription.toJSON();
  const { error } = await getSupabase().rpc('push_subscribe', {
    sub_endpoint: endpoint ?? '',
    sub_p256dh: keys?.p256dh ?? '',
    sub_auth: keys?.auth ?? '',
    sub_user_agent: navigator.userAgent,
  });
  if (error) {
    return {
      ok: false,
      error: describeError(error, {
        attempt: NOT_TURNED_ON,
        constraints: {
          push_subscriptions_keys_check: 'This browser sent a key the club could not use.',
        },
      }),
    };
  }
  rememberPreference(userId, true);
  if (endpoint) noteDevice(endpoint, true);
  return { ok: true, state: 'on' };
}

async function turnOnApp(userId: string): Promise<Outcome> {
  const requestedRevision = revision;
  const app = await loadApp();
  const permission = await app.askAppPermission();
  if (permission === 'denied') return { ok: true, state: 'refused' };
  if (permission !== 'granted') return { ok: true, state: 'off' };
  return inDeviceOrder(() =>
    requestedRevision === revision
      ? subscribeApp(userId)
      : Promise.resolve<Outcome>({ ok: false, error: NOT_TURNED_ON }),
  );
}

async function subscribeApp(userId: string): Promise<Outcome> {
  const app = await loadApp();
  let token: string;
  try {
    token = await app.appToken();
  } catch (e) {
    const service = isAndroidApp()
      ? 'This phone could not reach Google’s notification service.'
      : 'This iPhone could not reach Apple’s notification service.';
    if (!isAndroidApp()) console.error(e);
    return {
      ok: false,
      error: `${NOT_TURNED_ON} ${service} Try again in a minute.`,
    };
  }

  // The account may have changed while waiting for Apple.
  const { data, error: sessionError } = await getSupabase().auth.getSession();
  if (sessionError) throw sessionError;
  if (data.session?.user.id !== userId) return { ok: false, error: NOT_TURNED_ON };

  const supabase = getSupabase();
  const { error } = isAndroidApp()
    ? await supabase.rpc('push_subscribe_fcm', {
        app_token: token,
        app_installation: app.androidPushInstallation(true),
        app_user_agent: navigator.userAgent,
      })
    : await supabase.rpc('push_subscribe_app', {
        app_token: token,
        app_environment: app.apnsEnvironment(),
        app_user_agent: navigator.userAgent,
      });
  if (error) return { ok: false, error: describeError(error, NOT_TURNED_ON) };
  rememberPreference(userId, true);
  noteDevice(app.appEndpoint(token), true);
  return { ok: true, state: 'on' };
}

export function turnOffNotifications(userId: string): Promise<Outcome> {
  return inDeviceOrder(() => disableDevice(userId));
}

async function disableApp(userId: string): Promise<Outcome> {
  if (isAndroidApp()) {
    try {
      await removeAndroidInstallation(userId);
      rememberPreference(userId, false);
      return { ok: true, state: 'off' };
    } catch (error) {
      return { ok: false, error: describeThrown(error, 'Notifications are still on.') };
    }
  }
  let endpoint: string | null;
  try {
    endpoint = await appDeviceEndpoint();
  } catch (e) {
    // Without the token there is no telling which row is this iPhone's.
    console.error(e);
    return { ok: false, error: 'Notifications are still on. Try again in a minute.' };
  }
  if (endpoint) {
    const { error } = await getSupabase()
      .from('push_subscriptions')
      .delete()
      .eq('endpoint', endpoint)
      .eq('member_id', userId);
    if (error) return { ok: false, error: describeError(error, 'Notifications are still on.') };
  }
  rememberPreference(userId, false);
  return { ok: true, state: 'off' };
}

async function disableDevice(userId: string): Promise<Outcome> {
  if (isAppPush()) return disableApp(userId);
  const subscription = await currentSubscription();
  if (!subscription) {
    rememberPreference(userId, false);
    return { ok: true, state: 'off' };
  }

  // The row first: while it exists the sender can reach this phone, and if
  // deleting it fails the member must be told rather than shown "off".
  const { error } = await getSupabase()
    .from('push_subscriptions')
    .delete()
    .eq('endpoint', subscription.endpoint)
    .eq('member_id', userId);
  if (error) return { ok: false, error: describeError(error, 'Notifications are still on.') };

  rememberPreference(userId, false);
  try {
    await subscription.unsubscribe();
  } catch (e) {
    // Nothing is sent to an endpoint the club no longer has, so this is tidy
    // rather than necessary.
    console.error(e);
  }
  return { ok: true, state: 'off' };
}

/**
 * Resume only this account's saved opt-in. Reuse the browser subscription:
 * Safari requires a tap to create a new one, even after permission was granted.
 * Never request permission or create a subscription during automatic restoration.
 *
 * When `daily` is set (automatic launch checks in RequireMember), skip if this
 * device already checked within the last 24 hours under the same sign-in session
 * and system permission.
 */
export function restoreDeviceNotifications(
  userId: string,
  options?: { daily?: boolean },
): Promise<NotificationState> {
  const requestedRevision = revision;
  return inDeviceOrder(async () => {
    const appPush = isAppPush();
    if (!appPush && (!vapidPublicKey() || !canPush())) return 'off';
    if (requestedRevision !== revision) return 'off';

    const permission = await currentPermission();
    const sessionId = await currentSessionId();
    if (requestedRevision !== revision) return 'off';

    if (options?.daily) {
      const stamp = readRestoredStamp(userId);
      if (
        stamp &&
        Date.now() - stamp.at < RESTORE_INTERVAL_MS &&
        stamp.permission === permission &&
        stamp.sessionId === sessionId
      ) {
        return stamp.state;
      }
    }

    let state: NotificationState;
    if (appPush) {
      state = await restoreApp(userId, requestedRevision);
    } else {
      // On a cold PWA launch registration can still be starting. Wait only
      // for a saved opt-in, rather than missing its subscription on this visit.
      if (
        permission === 'granted' &&
        rememberedPreference(userId) === 'on' &&
        !(await readyWorker())
      ) {
        return 'off';
      }
      if (requestedRevision !== revision) return 'off';
      state = await readDeviceState(userId);
      if (state !== 'on' && permission === 'granted' && rememberedPreference(userId) === 'on') {
        const subscription = await currentSubscription();
        const key = vapidPublicKey();
        if (
          subscription &&
          requestedRevision === revision &&
          key &&
          sameBytes(subscription.options.applicationServerKey, base64UrlToBytes(key))
        ) {
          const outcome = await registerSubscription(userId, subscription);
          if (!outcome.ok) throw new Error(outcome.error);
          state = outcome.state;
        }
      }
    }

    if (requestedRevision === revision) {
      rememberRestored(userId, { at: Date.now(), permission, sessionId, state });
    }
    return state;
  });
}

/**
 * The app's restore: the token is asked of iOS on every launch and handed to
 * the club again if this account had notifications on, which also catches a
 * token that changed (a restored or reinstalled phone).
 */
async function restoreApp(userId: string, requestedRevision: number): Promise<NotificationState> {
  const state = await readAppState(userId);
  if (state !== 'off' && !(isAndroidApp() && state === 'on')) return state;
  if (rememberedPreference(userId) !== 'on') return state;
  if ((await (await loadApp()).appPermission()) !== 'granted') return state;
  if (requestedRevision !== revision) return state;
  const outcome = await subscribeApp(userId);
  if (!outcome.ok) throw new Error(outcome.error);
  return outcome.state;
}

/**
 * Pause delivery while signed out without undoing the account's device opt-in
 * or destroying its browser subscription. Bounded and best effort as before.
 */
export async function forgetThisDevice(): Promise<void> {
  revision += 1;
  clearRestoredStamps();
  // The next person on this phone does not see this member's count.
  const cleared = showOnAppIcon(0);
  if (!canPush() && !isAppPush()) return cleared;
  const attempt = inDeviceOrder(async () => {
    const { data, error: sessionError } = await getSupabase().auth.getSession();
    if (sessionError) throw sessionError;
    const userId = data.session?.user.id;
    if (!userId) return;
    if (isAndroidApp()) {
      await removeAndroidInstallation(userId);
      return;
    }
    let endpoint: string | null;
    if (isAppPush()) {
      // Whatever the permission: switched off in Settings still leaves a row, and iOS gives
      // the token either way.
      const app = await loadApp();
      endpoint = app.appEndpoint(await app.appToken());
    } else {
      // Also preserves subscriptions enabled before device preferences existed.
      await readDeviceState(userId).catch((e: unknown) => {
        console.error(e);
      });
      endpoint = (await currentSubscription())?.endpoint ?? null;
    }
    if (!endpoint) return;
    const { error } = await getSupabase()
      .from('push_subscriptions')
      .delete()
      .eq('endpoint', endpoint)
      .eq('member_id', userId);
    if (error) throw error;
  }).catch((e: unknown) => {
    console.error(e);
  });
  await Promise.race([
    Promise.all([attempt, cleared]),
    new Promise((resolve) => setTimeout(resolve, 3_000)),
  ]);
}

/** The row on Me: where this device stands, and the two things a member can do. */
export function useDeviceNotifications(userId: string | null) {
  const [state, setState] = useState<NotificationState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId || !notificationsOffered()) return;
    let live = true;
    restoreDeviceNotifications(userId)
      .then((next) => {
        if (live) setState(next);
      })
      .catch((e: unknown) => {
        if (live) setError(describeThrown(e, 'Could not check notifications on this device.'));
      });
    // Back from Settings, where the permission may have changed.
    function onVisible() {
      if (document.visibilityState !== 'visible' || !userId) return;
      readDeviceState(userId)
        .then((next) => {
          if (live) setState(next);
        })
        .catch((e: unknown) => {
          console.error(e);
        });
    }
    if (isAppPush()) document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [userId]);

  const run = useCallback((action: () => Promise<Outcome>) => {
    setBusy(true);
    setError(null);
    action()
      .then((outcome) => {
        if (outcome.ok) setState(outcome.state);
        else setError(outcome.error);
      })
      .catch((e: unknown) => {
        setError(describeThrown(e, 'Something went wrong with notifications.'));
      })
      .finally(() => {
        setBusy(false);
      });
  }, []);

  return {
    /** Null while switched off for the whole club, or still being read. */
    state,
    busy,
    error,
    turnOn: () => {
      if (userId) run(() => turnOnNotifications(userId));
    },
    turnOff: () => {
      if (userId) run(() => turnOffNotifications(userId));
    },
  };
}

/**
 * Kinds a member can switch off on Me (conversations, topics and rooms have their own Mute).
 * A `push_muted_kinds` row is a kind off (20260927020000): off inserts, on deletes, never upsert.
 * `who` hides switches for things that never happen to this member (a peer cannot invite).
 */
export const NOTIFICATION_KINDS = [
  { kind: 'event_reminder', label: 'Events I am going to, the day before', who: 'all' },
  { kind: 'event_starting', label: 'Events I am going to, 10 minutes before', who: 'all' },
  { kind: 'event_changed', label: 'Changes to events I am going to', who: 'all' },
  { kind: 'check_in_reminder', label: 'Reminders to check in after an event', who: 'all' },
  { kind: 'checked_in', label: 'An organizer checking me in to an event', who: 'all' },
  { kind: 'important', label: 'A message marked Important in my groups', who: 'all' },
  { kind: 'event_followup', label: 'How an event I checked in to went', who: 'all' },
  { kind: 'org_events', label: 'New events from organizations I belong to', who: 'all' },
  { kind: 'event_notice', label: 'Events my organizations invite me to', who: 'all' },
  { kind: 'grant_open', label: 'Grants opening from organizations I belong to', who: 'all' },
  { kind: 'profile_reminder', label: 'Reminders to finish my profile', who: 'all' },
  { kind: 'reply_participant', label: 'Replies to posts I have replied to', who: 'all' },
  { kind: 'like', label: 'Likes on my posts and replies', who: 'all' },
  { kind: 'reaction', label: 'Reactions to my posts, replies and messages', who: 'all' },
  { kind: 'mention', label: 'Being mentioned in a post or reply', who: 'all' },
  { kind: 'group_add', label: 'Being added to a group', who: 'all' },
  { kind: 'introduction', label: 'Introductions to another member', who: 'all' },
  { kind: 'family_link', label: 'Family links', who: 'all' },
  { kind: 'invite_joined', label: 'Somebody I invited joining', who: 'mentor' },
  { kind: 'invite_request', label: 'Somebody asking me for an invite', who: 'mentor' },
  { kind: 'join_request', label: 'Somebody asking to join my organization', who: 'mentor' },
  { kind: 'calendar_invite', label: 'Events I add from my calendar', who: 'mentor' },
  { kind: 'organization_request', label: 'Requests to add an organization', who: 'all' },
  { kind: 'report', label: 'New reports, and the weekly count of blocks', who: 'admin' },
] as const;

export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]['kind'];

export function useNotificationKinds(userId: string | null) {
  const [muted, setMuted] = useState<Set<NotificationKind> | null>(null);
  const [busy, setBusy] = useState<NotificationKind | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    let live = true;
    void getSupabase()
      .from('push_muted_kinds')
      .select('kind')
      .eq('member_id', userId)
      .then(({ data, error: readError }) => {
        if (!live) return;
        if (readError) {
          setError(describeError(readError, 'Could not read your notification settings.'));
          return;
        }
        setMuted(new Set((data as { kind: NotificationKind }[]).map((row) => row.kind)));
      });
    return () => {
      live = false;
    };
  }, [userId]);

  const toggle = useCallback(
    (kind: NotificationKind) => {
      if (!userId || muted === null) return;
      const turningOff = !muted.has(kind);
      setBusy(kind);
      setError(null);
      const table = getSupabase().from('push_muted_kinds');
      const write = turningOff
        ? table.insert({ member_id: userId, kind })
        : table.delete().eq('member_id', userId).eq('kind', kind);
      void write
        .then(({ error: writeError }) => {
          // Already off, from another tab: that is what was asked for.
          if (writeError && writeError.code !== '23505') {
            setError(describeError(writeError, 'That setting was not changed.'));
            return;
          }
          trackAction('notification_preferences_saved');
          setMuted((current) => {
            const next = new Set(current);
            if (turningOff) next.add(kind);
            else next.delete(kind);
            return next;
          });
        })
        .then(() => {
          setBusy(null);
        });
    },
    [userId, muted],
  );

  return { muted, busy, error, toggle };
}
