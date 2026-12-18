/**
 * What this device last saw, so the app can open on it at once and read the
 * new behind it (the owner, 2026-11-21: "Show the last feed from the phone
 * instantly on later openings, then refresh it quietly").
 *
 * - The member the door last let in: their id, name and whether an
 *   administrator. Used only while this device still holds that member's own
 *   session, and only until the door's own read answers, a moment later; if
 *   that says paused or removed, they are sent on as always.
 * - Home's feed for the default view, as home_feed answered it, kept a week.
 *
 * Both are this member's own, already on this device, and both go at sign-out
 * (lib/account.tsx) so the next person on it sees neither.
 */
import { onDirectoryChanged, onForgetSharedReads } from '@/lib/shared-reads';
import { sessionStorageKey } from '@/lib/url-session';

const MEMBER_KEY = 'club:last-member';
const FEED_PREFIX = 'club:home-feed:';
const PREVIEW_PREFIX = 'club:home-preview:';
const FEED_KEEP_MS = 7 * 24 * 60 * 60 * 1000;

export interface LastMember {
  userId: string;
  isAdmin: boolean;
  displayName: string | null;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** The member whose session this device holds now, if any. */
function sessionUser(): string | null {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const store = storage();
  if (!url || !store) return null;
  try {
    const session = JSON.parse(store.getItem(sessionStorageKey(url)) ?? 'null') as {
      user?: { id?: unknown };
    } | null;
    return typeof session?.user?.id === 'string' ? session.user.id : null;
  } catch {
    return null;
  }
}

export function rememberMember(member: LastMember): void {
  try {
    storage()?.setItem(MEMBER_KEY, JSON.stringify(member));
  } catch {
    // Full or blocked: the door reads as before next time.
  }
}

/** The member the door last let in, if this device still holds their session. */
export function lastMember(): LastMember | null {
  const store = storage();
  if (!store) return null;
  try {
    const member = JSON.parse(store.getItem(MEMBER_KEY) ?? 'null') as LastMember | null;
    if (!member || typeof member.userId !== 'string') return null;
    return member.userId === sessionUser() ? member : null;
  } catch {
    return null;
  }
}

const GENERATION = 'club:home-generation';
let fallback = '';
export function homeGeneration(): string {
  try {
    return storage()?.getItem(GENERATION) ?? fallback;
  } catch {
    return fallback;
  }
}

const listeners = new Set<() => void>();
export function watchHomeGeneration(refresh: () => void) {
  const changed = (event: StorageEvent) => {
    if (!event.key || event.key === GENERATION) refresh();
  };
  listeners.add(refresh);
  window.addEventListener('storage', changed);
  return () => {
    listeners.delete(refresh);
    window.removeEventListener('storage', changed);
  };
}

export function saveHomeFeed(
  userId: string,
  rows: readonly unknown[],
  generation = homeGeneration(),
): void {
  if (generation !== homeGeneration()) return;
  try {
    const store = storage();
    store?.removeItem(PREVIEW_PREFIX + userId);
    store?.setItem(FEED_PREFIX + userId, JSON.stringify({ generation, at: Date.now(), rows }));
  } catch {
    // Full or blocked: Home reads as before next time.
  }
}

/** Home's last feed for this member, if a week old or newer. */
export function lastHomeFeed(userId: string, maxAge = FEED_KEEP_MS): unknown[] | null {
  return readSaved(FEED_PREFIX + userId, maxAge);
}

// If the app closes before the rest arrives, the same member can still
// reopen on the two posts they saw. These never count as a complete feed.
export function saveHomePreview(
  userId: string,
  rows: readonly unknown[],
  generation = homeGeneration(),
): void {
  if (generation !== homeGeneration()) return;
  try {
    storage()?.setItem(
      PREVIEW_PREFIX + userId,
      JSON.stringify({ generation, at: Date.now(), rows }),
    );
  } catch {
    // Storage may be full or disabled.
  }
}

export function forgetHomePreview(userId: string): void {
  parsed = undefined;
  try {
    storage()?.removeItem(PREVIEW_PREFIX + userId);
  } catch {
    // Storage may be disabled.
  }
}

export function lastHomePreview(userId: string): unknown[] | null {
  return readSaved(PREVIEW_PREFIX + userId, 60_000);
}

function readSaved(key: string, maxAge: number): unknown[] | null {
  return savedRows(key, maxAge)?.rows ?? null;
}

// The refresh deadline and the first render use the same payload. Reuse it
// only while both the key and the exact stored value still match.
interface Snapshot {
  generation?: string;
  at?: unknown;
  rows?: unknown;
}
let parsed: { key: string; raw: string; saved: Snapshot | null } | undefined;
function savedRows(key: string, maxAge: number): { at: number; rows: unknown[] } | null {
  try {
    const raw = storage()?.getItem(key);
    if (!raw) return null;
    if (parsed?.key !== key || parsed.raw !== raw) {
      parsed = { key, raw, saved: JSON.parse(raw) as Snapshot | null };
    }
    const kept = parsed.saved;
    if (
      !kept ||
      (kept.generation ?? '') !== homeGeneration() ||
      typeof kept.at !== 'number' ||
      kept.at > Date.now() ||
      Date.now() - kept.at > maxAge
    )
      return null;
    return Array.isArray(kept.rows) ? { at: kept.at, rows: kept.rows } : null;
  } catch {
    return null;
  }
}

export function backgroundFeedDelay(): number {
  return 1500 + Math.floor(Math.random() * 1500);
}

export function homeRefreshDelay(userId: string): number {
  // A rapid reopen should not immediately repeat the same full ranking.
  // Keep the refresh deadline tied to the saved read, even across reloads.
  const saved = savedRows(FEED_PREFIX + userId, 60_000);
  if (!saved?.rows.length) return 0;
  return Math.max(0, saved.at + 10_000 - Date.now()) + backgroundFeedDelay();
}

/** Forget cached Home feeds (e.g. after a block, so hidden posts cannot flash on reopen). */
export function forgetHomeFeeds(): void {
  const store = storage();
  parsed = undefined;
  const next = `${Date.now()}-${Math.random()}`;
  try {
    store?.setItem(GENERATION, next);
    fallback = store ? '' : next;
  } catch {
    fallback = next;
    try {
      store?.removeItem(GENERATION);
    } catch {
      /* Storage blocked. */
    }
  }
  for (const refresh of listeners) refresh();
  if (!store) return;
  try {
    for (let i = store.length - 1; i >= 0; i--) {
      const key = store.key(i);
      if (key?.startsWith(FEED_PREFIX) || key?.startsWith(PREVIEW_PREFIX)) store.removeItem(key);
    }
  } catch {
    // Blocked: there was nothing kept either.
  }
}

/** At sign-out, account change, or pause: nothing of theirs stays. */
export function forgetLastSeen(): void {
  const store = storage();
  try {
    store?.removeItem(MEMBER_KEY);
  } catch {
    // Blocked: there was nothing kept either.
  }
  forgetHomeFeeds();
}

onForgetSharedReads(forgetLastSeen);
onDirectoryChanged(forgetHomeFeeds);
