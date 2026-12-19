import { Capacitor, registerPlugin } from '@capacitor/core';
import { useEffect, useState } from 'react';
import { afterFirstContent } from '@/lib/page-speed';
import { SITE_ORIGIN } from '@/lib/site-origin';

/**
 * Whether this copy of the iPhone app is too old to use (the owner,
 * 2026-11-11). public/app-update.json names the oldest version that still
 * works; raise it and every older copy asks to be updated.
 *
 * Read from the website, never the database, so it still reaches old copies
 * if the database ever moves. Anything unreadable lets the app open.
 */

export const APP_UPDATE_URL = `${SITE_ORIGIN}/app-update.json`;
export const APP_STORE_URL = 'itms-apps://apps.apple.com/app/id6825594961';
// Not https: that would open in the in-app browser (native-shell.ts), not the store.
export const PLAY_STORE_URL = 'market://details?id=com.thesciclub.app';
/** Forced-update checks on return run at most once an hour (in-memory; cold start always checks). */
export const UPDATE_REQUIRED_COOLDOWN_MS = 60 * 60 * 1000;
/** Store checks on return run at most once every 6 hours (in-memory; cold start always checks). */
export const STORE_LOOKUP_COOLDOWN_MS = 6 * 60 * 60 * 1000;

/** Whether `version` is older than `oldest`, comparing 1.2.10 as numbers. */
export function isOlder(version: string, oldest: string): boolean {
  const parse = (v: string) => v.split('.').map((part) => Number.parseInt(part, 10) || 0);
  const a = parse(version);
  const b = parse(oldest);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff < 0;
  }
  return false;
}

async function oldestWorking(): Promise<string | null> {
  const response = await fetch(APP_UPDATE_URL, { cache: 'no-store' });
  if (!response.ok) return null;
  const { ios } = (await response.json()) as { ios?: unknown };
  return typeof ios === 'string' ? ios : null;
}

async function installedVersion(): Promise<string> {
  const { App } = await import('@capacitor/app');
  return (await App.getInfo()).version;
}

export async function updateRequired({
  version = installedVersion,
  oldest = oldestWorking,
}: {
  version?: () => Promise<string>;
  oldest?: () => Promise<string | null>;
} = {}): Promise<boolean> {
  try {
    const [mine, needed] = await Promise.all([version(), oldest()]);
    return needed !== null && isOlder(mine, needed);
  } catch {
    return false;
  }
}

/** Checked after first content on cold start, and at most hourly on return. Never on the website. */
export function useUpdateRequired(ready: () => Promise<void> = afterFirstContent): boolean {
  const [required, setRequired] = useState(false);
  useEffect(() => {
    if (Capacitor.getPlatform() !== 'ios') return;
    let live = true;
    let lastCheckedAt = Number.NEGATIVE_INFINITY;
    const check = () => {
      if (!live || document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastCheckedAt < UPDATE_REQUIRED_COOLDOWN_MS) return;
      lastCheckedAt = now;
      void updateRequired().then((answer) => {
        if (live) setRequired(answer);
      });
    };
    void ready().then(check);
    document.addEventListener('visibilitychange', check);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', check);
    };
  }, [ready]);
  return required;
}

/**
 * A gentle nudge when the store has a newer version (the owner, 2026-11-28;
 * Android 2026-12-18): unlike the block above, the app keeps working. Apple's
 * lookup, or the Play Store on the phone, says what is out, so nothing needs
 * setting after a release.
 */
export const STORE_LOOKUP_URL = 'https://itunes.apple.com/lookup?id=6825594961&country=us';
const NOT_NOW_KEY = 'thesciclub.update-not-now';

async function storeVersion(): Promise<string | null> {
  // Apple answers with max-age=86400, so without no-store the web view kept
  // the last answer for a day and a new release went unnoticed (2026-12-05).
  const response = await fetch(STORE_LOOKUP_URL, { cache: 'no-store' });
  if (!response.ok) return null;
  const { results } = (await response.json()) as { results?: { version?: unknown }[] };
  const version = results?.[0]?.version;
  return typeof version === 'string' ? version : null;
}

// android/app/src/main/java/com/thesciclub/app/AndroidUpdate.java
const AndroidUpdate = registerPlugin<{ newerBuild(): Promise<{ build?: string }> }>(
  'AndroidUpdate',
);

/** Android goes by build number: the Play Store does not say the version name. */
async function installedBuild(): Promise<string> {
  const { App } = await import('@capacitor/app');
  return (await App.getInfo()).build;
}

async function playBuild(): Promise<string | null> {
  return (await AndroidUpdate.newerBuild()).build ?? null;
}

function notNowFor(): string | null {
  try {
    return localStorage.getItem(NOT_NOW_KEY);
  } catch {
    return null;
  }
}

/** Not now hides the nudge until a still newer version comes out. */
export function updateNotNow(version: string): void {
  try {
    localStorage.setItem(NOT_NOW_KEY, version);
  } catch {
    // Storage blocked: it comes back next time, which is harmless.
  }
}

/** The store's version when it is newer than this copy and not put off; else null. */
export async function newerVersion({
  version = installedVersion,
  latest = storeVersion,
  putOff = notNowFor,
}: {
  version?: () => Promise<string>;
  latest?: () => Promise<string | null>;
  putOff?: () => string | null;
} = {}): Promise<string | null> {
  try {
    const [mine, store] = await Promise.all([version(), latest()]);
    if (store === null || !isOlder(mine, store)) return null;
    const skipped = putOff();
    return skipped !== null && !isOlder(skipped, store) ? null : store;
  } catch {
    return null;
  }
}

/**
 * Whether the App Store has nothing newer than this copy, so that updating
 * cannot help. False when it cannot be told.
 */
export async function nothingNewerInStore({
  version = installedVersion,
  latest = storeVersion,
}: {
  version?: () => Promise<string>;
  latest?: () => Promise<string | null>;
} = {}): Promise<boolean> {
  try {
    const [mine, store] = await Promise.all([version(), latest()]);
    return store !== null && !isOlder(mine, store);
  } catch {
    return false;
  }
}

/**
 * Checked after first content on cold start, and at most every 6 hours on
 * return. Store apps only: a version on iPhone, a build number on Android.
 */
export function useNewerVersion(
  ready: () => Promise<void> = afterFirstContent,
): [string | null, () => void] {
  const [newer, setNewer] = useState<string | null>(null);
  useEffect(() => {
    const platform = Capacitor.getPlatform();
    if (platform !== 'ios' && platform !== 'android') return;
    const store = platform === 'android' ? { version: installedBuild, latest: playBuild } : {};
    let live = true;
    let lastCheckedAt = Number.NEGATIVE_INFINITY;
    const check = () => {
      if (!live || document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastCheckedAt < STORE_LOOKUP_COOLDOWN_MS) return;
      lastCheckedAt = now;
      void newerVersion(store).then((answer) => {
        if (live) setNewer(answer);
      });
    };
    void ready().then(check);
    document.addEventListener('visibilitychange', check);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', check);
    };
  }, [ready]);
  const notNow = () => {
    if (newer !== null) updateNotNow(newer);
    setNewer(null);
  };
  return [newer, notNow];
}
