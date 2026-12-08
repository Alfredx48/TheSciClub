import { REALTIME_SUBSCRIBE_STATES, type RealtimeChannel } from '@supabase/supabase-js';
import { useEffect, useSyncExternalStore } from 'react';
import { useAccount } from '@/lib/account';
import { onReturnSettled, pageHidden, returnPending } from '@/lib/page-return';
import { onReadElsewhere } from '@/lib/read-elsewhere';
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

function publish(next: BadgeCounts) {
  counts = next;
  for (const notify of subscribers) notify();
}

interface BadgeRow {
  chat_unread: number;
  unseen: number;
  unseen_outside_chat: number;
  icon_kinds: number;
}

async function load() {
  const asked = generation;
  const { key, notifications } = reader;
  if (!key) return;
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
  } catch {
    if (asked === generation) publish({ ...counts, chatUnread: 0 });
  }
}

/** At most one recount per this long; the dot may lag this much (owner). */
export const BADGE_MS = 5000;
/** A change waits this long, so its echoes (the read it caused) ask once. */
export const SETTLE_MS = 1000;

let timer: ReturnType<typeof setTimeout> | null = null;
let lastRun = Number.NEGATIVE_INFINITY;
// Reads this tab is making; a recount waits for them to land.
let reading = 0;

function run() {
  timer = null;
  // Hidden or mid-return: the return recounts. Mid-read: its end asks again.
  if (pageHidden() || reading > 0 || returnPending()) return;
  lastRun = Date.now();
  void load();
}

/** Recount every badge: once per BADGE_MS, the last change always counted. */
export function badgesChanged(): void {
  if (timer || mounted === 0 || pageHidden() || !reader.key) return;
  timer = setTimeout(run, Math.max(SETTLE_MS, lastRun + BADGE_MS - Date.now()));
}

/** A read of this member's own is under way: the recount waits for it. */
export function holdBadgesFor(read: PromiseLike<unknown>): void {
  reading += 1;
  let held = true;
  const done = () => {
    if (!held) return;
    held = false;
    clearTimeout(giveUp);
    reading -= 1;
    badgesChanged();
  };
  // A read that never answers holds nothing for long.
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

function countNow() {
  if (firstCountTimer) clearTimeout(firstCountTimer);
  firstCountTimer = null;
  if (pageHidden() || !reader.key) return;
  lastRun = Date.now();
  void load();
}

/**
 * The first count for this reader: at once with no tab bar listening (or
 * already listening), else when it is, within FIRST_COUNT_WAIT_MS. Decided a
 * tick later, so a tab bar mounting in the same commit has said it wants to.
 */
function firstCount() {
  firstAsked = true;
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

function start() {
  // A read in another tab (src/lib/read-elsewhere.ts).
  stopHearing = onReadElsewhere(badgesChanged);
  window.addEventListener(NOTIFICATIONS_CHANGED, badgesChanged);
  stopReturn = onReturnSettled(onReturn);
  // On opening, once listening; hidden, on the return.
  if (!pageHidden()) firstCount();
}

function stop() {
  window.removeEventListener(NOTIFICATIONS_CHANGED, badgesChanged);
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

/**
 * Track in-flight removeChannel calls per topic: the Supabase client hands back
 * a channel still leaving if requested immediately (e.g. React StrictMode),
 * which then cannot be joined again (same pattern as src/lib/chat/typing.ts).
 */
const leavingChannels = new Map<string, Promise<unknown>>();

function broadcastOp(payload: Record<string, unknown> | undefined): 'INSERT' | 'UPDATE' {
  return payload?.op === 'INSERT' ? 'INSERT' : 'UPDATE';
}

/**
 * The tab bar's realtime for every badge: one private Broadcast channel per
 * active member (`member:<member_id>`, 20261208131000) carrying server-trigger
 * signals for their notifications and conversation rows (a read on another
 * device, being added to a group). Replaces two postgres_changes subscriptions
 * that previously kept Realtime's WAL polling running 24/7.
 *
 * First subscribe still catches up via `channelListening` (within
 * FIRST_COUNT_WAIT_MS); every reconnection recounts badges and notifies Chat so
 * nothing missed during a socket drop is lost (src/lib/chat/realtime.ts).
 */
export function useBadgeRealtime(): void {
  const account = useAccount();
  // Only active members are authorized on member:<id> (suspended accounts count 0).
  const memberId = account.status === 'member' ? account.userId : null;
  const wanted = memberId ? 1 : 0;
  useEffect(() => {
    channelsWanted = wanted;
    return () => {
      channelsWanted = 0;
    };
  }, [wanted]);

  useEffect(() => {
    if (!memberId) return;

    const supabase = getSupabase();
    const topic = `member:${memberId}`;
    let cancelled = false;
    let subscribed = false;
    let channel: RealtimeChannel | null = null;

    const start = () => {
      if (cancelled) return;
      const next = supabase.channel(topic, { config: { private: true } });
      channel = next;
      next
        .on('broadcast', { event: 'notification' }, (message?: { payload?: unknown }) => {
          if (pageHidden()) return;
          const payload =
            message?.payload && typeof message.payload === 'object'
              ? (message.payload as Record<string, unknown>)
              : undefined;
          const op = broadcastOp(payload);
          badgesChanged();
          if (payload) {
            for (const listener of notificationRowListeners) listener(payload, op);
          }
        })
        .on('broadcast', { event: 'thread_member' }, (message?: { payload?: unknown }) => {
          if (pageHidden()) return;
          const payload =
            message?.payload && typeof message.payload === 'object'
              ? (message.payload as Record<string, unknown>)
              : undefined;
          badgesChanged();
          notifyMemberThread(broadcastOp(payload));
        })
        .subscribe((status) => {
          if (status !== REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) return;
          const first = !subscribed;
          subscribed = true;
          if (pageHidden()) return;
          if (first) {
            channelListening('member', 1);
          } else {
            badgesChanged();
            notifyMemberThread('RECONNECT');
          }
        });
    };

    const before = leavingChannels.get(topic);
    if (before) void before.then(start);
    else start();

    return () => {
      cancelled = true;
      const active = channel;
      channel = null;
      if (!active) return;
      const gone: Promise<unknown> = supabase
        .removeChannel(active)
        .catch(() => undefined)
        .finally(() => {
          if (leavingChannels.get(topic) === gone) leavingChannels.delete(topic);
        });
      leavingChannels.set(topic, gone);
    };
  }, [memberId]);
}

/** For tests: forget everything between them. */
export function resetBadgesForTest(): void {
  cancel();
  lastRun = Number.NEGATIVE_INFINITY;
  reading = 0;
  stopReturn?.();
  stopReturn = null;
  counts = NONE;
  reader = { key: null, notifications: false };
  generation += 1;
  subscribers.clear();
  stopHearing?.();
  stopHearing = null;
  mounted = 0;
  if (firstCountTimer) clearTimeout(firstCountTimer);
  firstCountTimer = null;
  listening.clear();
  leavingChannels.clear();
  channelsWanted = 0;
  firstAsked = false;
}
