import { useEffect, useSyncExternalStore } from 'react';
import { useAccount } from '@/lib/account';
import { resetLiveBroadcastForTest } from '@/lib/chat/live-broadcast';
import { useRealtimeRows } from '@/lib/chat/realtime';
import { onReturnSettled, pageHidden, returnPending } from '@/lib/page-return';
import { onReadElsewhere } from '@/lib/read-elsewhere';
import { onForgetSharedReads } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';

/**
 * The Chat dot, the bell, Me's dot and the app icon, from one request
 * (`my_badge_counts`, 20261104211000) at most once per BADGE_MS for all of
 * them, and never while the page is hidden. Each used to ask on its own.
 *
 * Module-level, like `unreadChanged`: what changes a number (opening a
 * conversation, the notifications list) and what draws it are far apart.
 */
export interface BadgeCounts {
  /** Conversations with something new. */
  chatUnread: number;
  /** The bell: unseen among what the list would show. */
  unseen: number;
  /** Me's dot: the bell less what the Chat dot already says. */
  unseenOutsideChat: number;
  /** The app icon: kinds the bell has not shown. */
  iconKinds: number;
  /** False until the first answer for this member, so a bell knows a rise is news. */
  loaded: boolean;
}

const NONE: BadgeCounts = {
  chatUnread: 0,
  unseen: 0,
  unseenOutsideChat: 0,
  iconKinds: 0,
  loaded: false,
};

/**
 * Said by the list after it marks things seen or read, so every badge reads
 * its number again.
 */
export const NOTIFICATIONS_CHANGED = 'club:notifications-changed';

interface Reader {
  /** Whose numbers; null is nobody to count for. */
  key: string | null;
  /** False for a suspended member: the Chat dot only (theirs is 0, 20261104205000). */
  notifications: boolean;
}

let counts: BadgeCounts = NONE;
let reader: Reader = { key: null, notifications: false };
// Bumped on every new reader, so an answer for the last one is dropped.
let generation = 0;
let mounted = 0;
const subscribers = new Set<() => void>();

// Keep the existing five-second throttle across rapid reloads in this tab.
const BADGE_CACHE = 'club:badge-counts';
onForgetSharedReads(() => {
  try {
    sessionStorage.removeItem(BADGE_CACHE);
  } catch {
    // Storage may be disabled.
  }
});

function rememberCounts() {
  if (!reader.notifications || !reader.key || !counts.loaded) return;
  try {
    sessionStorage.setItem(BADGE_CACHE, JSON.stringify({ key: reader.key, at: lastRun, counts }));
  } catch {
    // Optional cache.
  }
}

function restoreCounts() {
  if (!reader.notifications || !reader.key || counts.loaded) return false;
  try {
    const saved = JSON.parse(sessionStorage.getItem(BADGE_CACHE) ?? 'null') as {
      key: string;
      at: number;
      counts: BadgeCounts;
    } | null;
    if (saved?.key !== reader.key || !Number.isFinite(saved.at)) return false;
    const remaining = saved.at + BADGE_MS - Date.now();
    if (remaining <= 0 || remaining > BADGE_MS) return false;
    const { chatUnread, unseen, unseenOutsideChat, iconKinds } = saved.counts;
    if (
      ![chatUnread, unseen, unseenOutsideChat, iconKinds].every(
        (value) => Number.isSafeInteger(value) && value >= 0,
      )
    )
      return false;
    lastRun = saved.at;
    cancel();
    timerSetAt = Date.now();
    timer = setTimeout(run, remaining);
    publish({ chatUnread, unseen, unseenOutsideChat, iconKinds, loaded: true });
    return true;
  } catch {
    return false;
  }
}

function publish(next: BadgeCounts) {
  counts = next;
  for (const notify of subscribers) notify();
}

export interface BadgeRow {
  chat_unread: number;
  unseen: number;
  unseen_outside_chat: number;
  icon_kinds: number;
}

// A five-second throttle alone can still pile up ten concurrent requests
// during a 50-second stall. Carry one trailing refresh per account instead.
let recount: { generation: number; again: boolean } | null = null;

async function load() {
  const asked = generation;
  const { key, notifications } = reader;
  if (!key) return;
  if (recount?.generation === asked) {
    recount.again = true;
    return;
  }
  const pending = { generation: asked, again: false };
  recount = pending;
  lastRun = Date.now();
  try {
    const { data, error } = (await getSupabase().rpc('my_badge_counts')) as {
      data: BadgeRow[] | null;
      error: { message: string } | null;
    };
    if (asked !== generation) return;
    const row = data?.[0];
    if (error || !row) {
      // The dot is a hint: zero, quietly. The rest keep what they had.
      publish({ ...counts, chatUnread: 0 });
      return;
    }
    publish({
      chatUnread: row.chat_unread,
      unseen: notifications ? row.unseen : 0,
      unseenOutsideChat: notifications ? row.unseen_outside_chat : 0,
      iconKinds: notifications ? row.icon_kinds : 0,
      loaded: true,
    });
    rememberCounts();
  } catch {
    if (asked === generation) publish({ ...counts, chatUnread: 0 });
  } finally {
    if (recount === pending) {
      recount = null;
      if (asked === generation && pending.again) badgesChanged();
    }
  }
}

/** At most one recount per this long; the dot may lag this much (owner). */
export const BADGE_MS = 5000;
/** A change waits this long, so its echoes (the read it caused) ask once. */
export const SETTLE_MS = 1000;
/** Spread Realtime-triggered recounts so a group burst does not hit Postgres in one millisecond. */
export const BADGE_JITTER_MS = 1500;

function realtimeJitter(): number {
  return Math.floor(Math.random() * BADGE_JITTER_MS);
}

let timer: ReturnType<typeof setTimeout> | null = null;
let timerSetAt = Number.NEGATIVE_INFINITY;
let lastRun = Number.NEGATIVE_INFINITY;
// When counts last came with another answer (takeBadgeCounts).
let takenAt = Number.NEGATIVE_INFINITY;
// Read marks change the count. Sending only defers an already requested count.
let reading = 0;
let deferred = false;

function run() {
  timer = null;
  // Hidden or mid-return: the return recounts. Mid-read: its end asks again.
  if (pageHidden() || returnPending()) return;
  if (reading > 0) {
    deferred = true;
    return;
  }
  deferred = false;
  void load();
}

/** Recount every badge: once per BADGE_MS, the last change always counted. */
export function badgesChanged(extraDelayMs = 0): void {
  if (timer || mounted === 0 || pageHidden() || !reader.key) return;
  const base = Math.max(SETTLE_MS, lastRun + BADGE_MS - Date.now());
  timerSetAt = Date.now();
  timer = setTimeout(run, base + Math.max(0, extraDelayMs));
}

/**
 * The four counts, as another answer brought them (chat_open_thread,
 * 20261215200000, counts them after its read mark): taken as a recount would
 * be, and a recount asked for before that answer was asked is not needed.
 * One asked after it (something new meanwhile) still runs.
 */
export function takeBadgeCounts(row: BadgeRow, askedAt: number): void {
  if (!reader.key) return;
  const { notifications } = reader;
  publish({
    chatUnread: row.chat_unread,
    unseen: notifications ? row.unseen : 0,
    unseenOutsideChat: notifications ? row.unseen_outside_chat : 0,
    iconKinds: notifications ? row.icon_kinds : 0,
    loaded: true,
  });
  lastRun = Date.now();
  takenAt = lastRun;
  rememberCounts();
  if (timer && timerSetAt <= askedAt) cancel();
  if (firstCountTimer) {
    clearTimeout(firstCountTimer);
    firstCountTimer = null;
  }
}

/**
 * A read of this member's own, or something they are sending, is under way:
 * the recount waits for it, so it does not compete with the send.
 */
export function holdBadgesFor(read: PromiseLike<unknown>, reason: 'read' | 'send' = 'read'): void {
  const started = generation;
  reading += 1;
  let held = true;
  const done = () => {
    if (!held) return;
    held = false;
    clearTimeout(giveUp);
    if (started !== generation) return;
    reading -= 1;
    if (reason === 'read' || (deferred && reading === 0)) badgesChanged();
  };
  // A request that never answers holds nothing for long.
  const giveUp = setTimeout(done, BADGE_MS);
  read.then(done, done);
}

function cancel() {
  if (timer) clearTimeout(timer);
  timer = null;
}

// Back in front, once the screen's catch-up has landed: one recount (within
// the limit). After a held return, SETTLE_MS more, so a read mark's echoes
// are in it too.
function onReturn(held: boolean) {
  if (mounted === 0 || !reader.key) return;
  // The return's own reads brought them (takeBadgeCounts).
  if (Date.now() - takenAt < BADGE_MS) return;
  if (held) cancel();
  else if (timer) return;
  const wait = Math.max(held ? SETTLE_MS : 0, lastRun + BADGE_MS - Date.now());
  if (wait <= 0) run();
  else timer = setTimeout(run, wait);
}

let stopHearing: (() => void) | null = null;
let stopReturn: (() => void) | null = null;

/*
 * The first count waits for the tab bar's live updates to be listening
 * (2026-12-07). Asked before them, it needed a second count once they were,
 * for whatever came in between (src/lib/chat/realtime.ts: a first subscribe
 * always catches up): two `my_badge_counts` on every opening, the second ~6 s
 * in. Asked after them, the first count is that catch-up. At most
 * FIRST_COUNT_WAIT_MS, within the BADGE_MS lag the dot is allowed; past it,
 * the count goes ahead and a later first subscribe recounts as before.
 */
export const FIRST_COUNT_WAIT_MS = 1000;
let firstCountTimer: ReturnType<typeof setTimeout> | null = null;
/** The tab bar's channels listening for this reader, and how many it opens. */
const listening = new Set<string>();
let channelsWanted = 0;
/** This reader has had a count asked (or one is waiting to be). */
let firstAsked = false;

let homeCountAt = 0;

function countNow() {
  if (firstCountTimer) clearTimeout(firstCountTimer);
  firstCountTimer = null;
  if (pageHidden() || !reader.key || restoreCounts()) return;
  // Let Home's first cards use the connection first. A subscription arriving
  // early must not bring this request forward or extend the original deadline.
  const remaining = homeCountAt - Date.now();
  if (remaining > 0) {
    firstCountTimer = setTimeout(countNow, remaining);
    return;
  }
  void load();
}

/**
 * The first count for this reader: at once with no tab bar listening (or
 * already listening), else when it is, within FIRST_COUNT_WAIT_MS. Decided a
 * tick later, so a tab bar mounting in the same commit has said it wants to.
 */
function firstCount() {
  firstAsked = true;
  homeCountAt = window.location.pathname === '/home' ? Date.now() + FIRST_COUNT_WAIT_MS : 0;
  if (firstCountTimer) clearTimeout(firstCountTimer);
  firstCountTimer = setTimeout(() => {
    if (channelsWanted === 0 || listening.size >= channelsWanted) countNow();
    else firstCountTimer = setTimeout(countNow, FIRST_COUNT_WAIT_MS);
  }, 0);
}

/** One of the tab bar's channels heard its first subscribe. */
function channelListening(name: string, wanted: number) {
  if (wanted !== channelsWanted) return;
  listening.add(name);
  if (listening.size < wanted) return;
  // No count asked yet: when it is, it sees them listening.
  if (!firstAsked) return;
  // The first count still waiting: this is its moment, and covers the gap.
  if (firstCountTimer) countNow();
  // Counted before they listened: a recount covers what came in between.
  else badgesChanged();
}

function onNotificationsChanged() {
  badgesChanged();
}

function start() {
  // A read in another tab (src/lib/read-elsewhere.ts).
  stopHearing = onReadElsewhere(() => {
    badgesChanged();
  });
  window.addEventListener(NOTIFICATIONS_CHANGED, onNotificationsChanged);
  stopReturn = onReturnSettled(onReturn);
  // On opening, once listening; hidden, on the return.
  if (!pageHidden()) firstCount();
}

function stop() {
  window.removeEventListener(NOTIFICATIONS_CHANGED, onNotificationsChanged);
  stopHearing?.();
  stopHearing = null;
  stopReturn?.();
  stopReturn = null;
  cancel();
  if (firstCountTimer) clearTimeout(firstCountTimer);
  firstCountTimer = null;
}

function setReader(next: Reader) {
  if (next.key === reader.key && next.notifications === reader.notifications) return;
  reader = next;
  generation += 1;
  reading = 0;
  deferred = false;
  recount = null;
  publish(NONE);
  // A different member's channels open afresh.
  listening.clear();
  firstAsked = false;
  // A different member is asked as soon as their channels listen; the first
  // one is start()'s.
  if (mounted === 0) return;
  cancel();
  if (pageHidden()) return;
  firstCount();
}

function subscribe(notify: () => void) {
  subscribers.add(notify);
  return () => {
    subscribers.delete(notify);
  };
}

/** Every badge's number. The first reader on screen starts the counting. */
export function useBadgeCounts(): BadgeCounts {
  const account = useAccount();
  const member = account.status === 'member';
  const key = member || account.status === 'suspended' ? (account.userId ?? account.status) : null;

  useEffect(() => {
    setReader({ key, notifications: member });
  }, [key, member]);

  useEffect(() => {
    mounted += 1;
    if (mounted === 1) start();
    return () => {
      mounted -= 1;
      if (mounted === 0) stop();
    };
  }, []);

  return useSyncExternalStore(subscribe, () => counts);
}

type NotificationRowListener = (row: Record<string, unknown>, event: 'INSERT' | 'UPDATE') => void;
const notificationRowListeners = new Set<NotificationRowListener>();

/** Hear rows arriving on the tab bar's member channel without opening a second one. */
export function onNotificationRow(listener: NotificationRowListener): () => void {
  notificationRowListeners.add(listener);
  return () => {
    notificationRowListeners.delete(listener);
  };
}

export type MemberThreadEvent = 'INSERT' | 'UPDATE' | 'RECONNECT';
type MemberThreadListener = (event: MemberThreadEvent) => void;
const memberThreadListeners = new Set<MemberThreadListener>();

/**
 * Hear this member's conversation-membership changes (added to a conversation
 * or reconnected) on the tab bar's channel without opening a duplicate one.
 */
export function onMemberThreadEvent(listener: MemberThreadListener): () => void {
  memberThreadListeners.add(listener);
  return () => {
    memberThreadListeners.delete(listener);
  };
}

/** Notify Chat's listener when a member-thread event arrives on the shared channel. */
function notifyMemberThread(event: MemberThreadEvent): void {
  for (const listener of memberThreadListeners) listener(event);
}

const ignore = () => undefined;

/**
 * The tab bar's realtime for every badge: subscribes through `useRealtimeRows`
 * so Broadcast mode shares the single private `member:<member_id>` channel
 * with every Chat screen (no duplicate subscription or channel) and
 * `VITE_LIVE_UPDATES=postgres_changes` falls back cleanly for badges too.
 *
 * First subscribe still catches up via `channelListening` (within
 * FIRST_COUNT_WAIT_MS); every reconnection or block change recounts badges and
 * notifies Chat so nothing missed during a socket drop is lost.
 */
export function useBadgeRealtime(enabled = true): void {
  const account = useAccount();
  // Only active members are authorized on member:<id> (suspended accounts count 0).
  const memberId = enabled && account.status === 'member' ? account.userId : null;
  const wanted = memberId ? 2 : 0;
  useEffect(() => {
    channelsWanted = wanted;
    return () => {
      channelsWanted = 0;
    };
  }, [wanted]);

  const onRealtimeChange = () => {
    badgesChanged(realtimeJitter());
  };

  useRealtimeRows({
    table: 'notifications',
    filter: memberId ? `member_id=eq.${memberId}` : undefined,
    onChange: onRealtimeChange,
    onRow: (row, event) => {
      onRealtimeChange();
      for (const listener of notificationRowListeners) listener(row, event);
    },
    // The return's own recount covers it.
    onReturn: ignore,
    onFirstSubscribe: () => {
      channelListening('notifications', wanted);
    },
    enabled: Boolean(memberId),
  });

  useRealtimeRows({
    table: 'chat_thread_members',
    filter: memberId ? `member_id=eq.${memberId}` : undefined,
    onChange: () => {
      onRealtimeChange();
      notifyMemberThread('RECONNECT');
    },
    onRow: (_row, event) => {
      onRealtimeChange();
      notifyMemberThread(event);
    },
    onReturn: ignore,
    onFirstSubscribe: () => {
      channelListening('chat_thread_members', wanted);
    },
    enabled: Boolean(memberId),
  });
}

/** For tests: forget everything between them. */
export function resetBadgesForTest(): void {
  cancel();
  lastRun = Number.NEGATIVE_INFINITY;
  takenAt = Number.NEGATIVE_INFINITY;
  timerSetAt = Number.NEGATIVE_INFINITY;
  stopReturn?.();
  stopReturn = null;
  counts = NONE;
  reader = { key: null, notifications: false };
  generation += 1;
  reading = 0;
  deferred = false;
  recount = null;
  subscribers.clear();
  stopHearing?.();
  stopHearing = null;
  mounted = 0;
  if (firstCountTimer) clearTimeout(firstCountTimer);
  firstCountTimer = null;
  listening.clear();
  resetLiveBroadcastForTest();
  channelsWanted = 0;
  firstAsked = false;
}
