import { REALTIME_SUBSCRIBE_STATES, type RealtimeChannel } from '@supabase/supabase-js';
import { recheckOwnAccount } from '@/lib/account';
import { resetAttachmentUrls } from '@/lib/chat/attachments';
import { forgetKeptConversations, heardMessageFrame } from '@/lib/chat/device-cache';
import { forgetLastSeen } from '@/lib/home/last-seen';
import { pageHidden } from '@/lib/page-return';
import { directoryChanged, forgetSharedReads, onForgetSharedReads } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';

/**
 * Per-member private Broadcast live updates (default since 20261210010000;
 * set `VITE_LIVE_UPDATES=postgres_changes` to fall back to `postgres_changes`).
 *
 * Every signed-in active member joins ONE private channel: `member:<uid>`.
 * Both the tab bar (`src/lib/badges.ts`) and every live Chat / Guest List
 * surface (`useRealtimeRows`, `useTyping`) share this single channel.
 *
 * Database triggers select recipients in SQL before writing to
 * `realtime.messages` (active members only, two-way blocks with the admin
 * exception, RLS visibility) and send IDs-only payloads so the app reads rows
 * back through RLS.
 *
 * Control frames:
 *   - `{"k":"paused"}`: drops the channel immediately, clears cached reads and
 *     signed URLs, and forces `RequireMember` to re-read `members` at once.
 *   - `{"k":"blocks"}`: clears directory/shared caches without dropping the
 *     channel and triggers every live listener to refetch through RLS so
 *     blocked content vanishes immediately.
 *
 * Typing frames (`{"k":"typing", thread_id, member, said}`) also arrive on the
 * same `member:<uid>` channel via `chat_send_typing`, eliminating shared
 * `typing:<threadId>` channels.
 */

export type LiveEvent = 'INSERT' | 'UPDATE' | 'DELETE';
export type LiveRow = Record<string, unknown>;
export type TypingSaid = 'typing' | 'stopped';

export interface LiveRowListener {
  table: string;
  filter: string | undefined;
  row: (record: LiveRow | undefined, event: LiveEvent) => void;
  /**
   * Called on channel subscribe (first time and reconnects). `joinedLive`: the
   * channel was already live when this listener was added, so nothing done
   * after that moment can be missed.
   */
  subscribed: (reopenedFromHidden: boolean, joinedLive?: boolean) => void;
  /** Called on `{"k":"blocks"}` so active screens immediately refetch through RLS. */
  blocksChanged: () => void;
  /**
   * While the page was hidden, something came or may have come that a
   * catch-up by timestamps cannot see: a `{"k":"blocks"}` frame, or the
   * channel closed (BROADCAST_HIDDEN_CLOSE_MS), so frames went unheard. The
   * return should read the screen again rather than only what changed.
   */
  missedWhileHidden?: () => void;
}

export type LiveTypingListener = (said: TypingSaid, memberId: string) => void;

/** True when this build runs per-member Broadcast instead of `postgres_changes` (the default). */
export const liveByBroadcast = () => import.meta.env.VITE_LIVE_UPDATES !== 'postgres_changes';

/** Tables intentionally refreshed on return instead of live in Broadcast mode. */
const RETURN_ONLY_TABLES = new Set(['chat_topics', 'chat_rooms']);
export const isReturnOnlyInBroadcast = (table: string): boolean => RETURN_ONLY_TABLES.has(table);

function fieldText(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return null;
}

/** Match a PostgREST filter (`col=eq.val` or `col=in.(v1,v2)`) against a broadcast ID record. */
export function matchesBroadcastFilter(
  filter: string | undefined,
  record: LiveRow | undefined,
): boolean {
  if (!filter) return true;
  if (!record) return false;
  const eq = /^(\w+)=eq\.(.+)$/.exec(filter);
  if (eq) {
    const [, col, val] = eq;
    return col !== undefined && val !== undefined && fieldText(record[col]) === val;
  }
  const inMatch = /^(\w+)=in\.\((.*)\)$/.exec(filter);
  if (inMatch) {
    const [, col, raw] = inMatch;
    if (!col || !raw) return false;
    const actual = fieldText(record[col]);
    return actual !== null && raw.split(',').includes(actual);
  }
  return true;
}

/** Close the member's Broadcast channel after this long hidden; reopened on return. */
export const BROADCAST_HIDDEN_CLOSE_MS = 60_000;

interface MemberBus {
  memberId: string;
  topic: string;
  channel: RealtimeChannel | null;
  live: boolean;
  /** True while waiting for a channel reopened after hidden teardown. */
  reopenedFromHidden: boolean;
}

const rowListeners = new Set<LiveRowListener>();
const typingListeners = new Map<string, Set<LiveTypingListener>>();
let bus: MemberBus | null = null;
let closing: Promise<unknown> | null = null;
let hiddenTimer: ReturnType<typeof setTimeout> | null = null;
let visibilityBound = false;
let openingFor: string | null = null;
let keepingChannelAcrossForget = false;

/** Block changes clear cached reads while keeping the same signed-in member. */
export function keepingChatChannels(): boolean {
  return keepingChannelAcrossForget;
}

function listenerCount(): number {
  let typingCount = 0;
  for (const set of typingListeners.values()) typingCount += set.size;
  return rowListeners.size + typingCount;
}

function clearHiddenTimer(): void {
  if (hiddenTimer !== null) {
    clearTimeout(hiddenTimer);
    hiddenTimer = null;
  }
}

function tearDownChannel(): void {
  clearHiddenTimer();
  const current = bus;
  bus = null;
  openingFor = null;
  if (!current?.channel) return;
  const ch = current.channel;
  current.channel = null;
  current.live = false;
  const done: Promise<unknown> = getSupabase()
    .removeChannel(ch)
    .catch(() => undefined)
    .finally(() => {
      if (closing === done) closing = null;
    });
  closing = done;
}

function handlePaused(): void {
  tearDownChannel();
  resetAttachmentUrls();
  forgetSharedReads();
  forgetLastSeen();
  recheckOwnAccount();
}

function handleBlocks(): void {
  directoryChanged();
  keepingChannelAcrossForget = true;
  try {
    forgetSharedReads();
  } finally {
    keepingChannelAcrossForget = false;
  }
  for (const listener of [...rowListeners]) {
    if (pageHidden()) listener.missedWhileHidden?.();
    else listener.blocksChanged();
  }
}

function onVisibilityChange(): void {
  if (pageHidden()) {
    clearHiddenTimer();
    if (!bus) return;
    hiddenTimer = setTimeout(() => {
      hiddenTimer = null;
      if (!pageHidden()) return;
      tearDownChannel();
      for (const listener of [...rowListeners]) listener.missedWhileHidden?.();
    }, BROADCAST_HIDDEN_CLOSE_MS);
  } else {
    clearHiddenTimer();
    if (listenerCount() > 0 && !bus && !openingFor) {
      void ensureConnected(true);
    }
  }
}

function bindVisibility(): void {
  if (visibilityBound || typeof document === 'undefined') return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', onVisibilityChange);
}

function unbindVisibility(): void {
  if (!visibilityBound || typeof document === 'undefined') return;
  visibilityBound = false;
  document.removeEventListener('visibilitychange', onVisibilityChange);
}

function parseOp(value: unknown): LiveEvent | null {
  return value === 'INSERT' || value === 'UPDATE' || value === 'DELETE' ? value : null;
}

async function openForMember(memberId: string, fromHidden: boolean): Promise<void> {
  const topic = `member:${memberId}`;
  if (bus?.topic === topic) return;
  if (bus && bus.topic !== topic) tearDownChannel();
  openingFor = topic;

  // Wait for any previous channel of the same name to finish leaving.
  if (closing) await closing;
  if (openingFor !== topic || listenerCount() === 0) {
    if (openingFor === topic) openingFor = null;
    return;
  }

  const supabase = getSupabase();
  try {
    await supabase.realtime.setAuth();
  } catch {
    // Continue; subscribe will report unauthorized if auth is invalid.
  }
  if (openingFor !== topic || listenerCount() === 0) {
    if (openingFor === topic) openingFor = null;
    return;
  }

  const entry: MemberBus = {
    memberId,
    topic,
    channel: null,
    live: false,
    reopenedFromHidden: fromHidden,
  };
  bus = entry;
  openingFor = null;

  const dispatchRow = (table: string, event: LiveEvent, record: LiveRow | undefined) => {
    for (const listener of [...rowListeners]) {
      if (listener.table !== table) continue;
      if (!matchesBroadcastFilter(listener.filter, record)) continue;
      listener.row(record, event);
    }
  };

  const deliverRow =
    (fallbackEvent?: LiveEvent, fallbackTable?: string) =>
    ({ payload }: { payload?: Record<string, unknown> }) => {
      if (!payload || typeof payload !== 'object') return;
      if (payload.table === 'chat_messages') {
        // A removal in a conversation kept on the device and closed here.
        if (payload.k === 'row') {
          heardMessageFrame(
            parseOp(payload.op) ?? '',
            payload.record && typeof payload.record === 'object'
              ? (payload.record as LiveRow)
              : undefined,
          );
        }
      }
      if (pageHidden()) return;
      if (payload.k === 'row' && typeof payload.table === 'string') {
        const event = parseOp(payload.op) ?? fallbackEvent;
        if (!event) return;
        const record =
          payload.record && typeof payload.record === 'object'
            ? (payload.record as LiveRow)
            : undefined;
        dispatchRow(payload.table, event, record);
        return;
      }
      // Backward compatibility with 20261208131000's minimal notification /
      // thread_member frames during rollout before 20261210010000 is applied.
      if (fallbackTable) {
        const event: LiveEvent = payload.op === 'INSERT' ? 'INSERT' : 'UPDATE';
        dispatchRow(fallbackTable, event, { ...payload, member_id: entry.memberId });
      }
    };

  const deliverControl = ({ payload }: { payload?: { k?: unknown } }) => {
    if (payload?.k === 'paused') handlePaused();
    else if (payload?.k === 'blocks') handleBlocks();
  };

  const deliverTyping = ({
    payload,
  }: {
    payload?: { k?: unknown; thread_id?: unknown; member?: unknown; said?: unknown };
  }) => {
    if (pageHidden()) return;
    if (payload?.k !== 'typing') return;
    const threadId = payload.thread_id;
    const member = payload.member;
    const said = payload.said;
    if (
      typeof threadId !== 'string' ||
      typeof member !== 'string' ||
      (said !== 'typing' && said !== 'stopped')
    ) {
      return;
    }
    const set = typingListeners.get(threadId);
    if (!set) return;
    for (const listener of [...set]) listener(said, member);
  };

  entry.channel = supabase
    .channel(topic, { config: { private: true } })
    .on('broadcast', { event: 'INSERT' }, deliverRow('INSERT'))
    .on('broadcast', { event: 'UPDATE' }, deliverRow('UPDATE'))
    .on('broadcast', { event: 'DELETE' }, deliverRow('DELETE'))
    .on('broadcast', { event: 'notification' }, deliverRow(undefined, 'notifications'))
    .on('broadcast', { event: 'thread_member' }, deliverRow(undefined, 'chat_thread_members'))
    .on('broadcast', { event: 'control' }, deliverControl)
    .on('broadcast', { event: 'typing' }, deliverTyping)
    .subscribe((status, err) => {
      if (bus !== entry) return;
      if (status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) {
        entry.live = true;
        const fromHiddenReopen = entry.reopenedFromHidden;
        entry.reopenedFromHidden = false;
        for (const listener of [...rowListeners]) listener.subscribed(fromHiddenReopen);
        return;
      }
      // Realtime cannot replay block and removal frames missed in a gap.
      if (entry.live) void forgetKeptConversations();
      entry.live = false;
      // Refused (e.g. a paused member): leave cleanly instead of retrying forever.
      if (
        status === REALTIME_SUBSCRIBE_STATES.CHANNEL_ERROR &&
        /unauthorized/i.test(err?.message ?? '')
      ) {
        tearDownChannel();
      }
    });

  if (pageHidden()) onVisibilityChange();
}

async function ensureConnected(fromHidden = false): Promise<void> {
  if (bus || openingFor) return;
  try {
    const { data } = await getSupabase().auth.getSession();
    const memberId = data.session?.user.id;
    if (!memberId || listenerCount() === 0) return;
    await openForMember(memberId, fromHidden);
  } catch {
    // Session unavailable; page return will try again.
  }
}

function maybeCleanup(): void {
  if (listenerCount() > 0) return;
  unbindVisibility();
  tearDownChannel();
}

/** Subscribe a table/filter listener to the member's single `member:<uid>` channel. */
export function watchLiveRows(listener: LiveRowListener): () => void {
  rowListeners.add(listener);
  bindVisibility();
  if (bus?.live) listener.subscribed(false, true);
  else void ensureConnected(false);

  return () => {
    rowListeners.delete(listener);
    maybeCleanup();
  };
}

/** Subscribe a typing listener for one conversation on the member's `member:<uid>` channel. */
export function watchLiveTyping(threadId: string, listener: LiveTypingListener): () => void {
  let set = typingListeners.get(threadId);
  if (!set) {
    set = new Set();
    typingListeners.set(threadId, set);
  }
  set.add(listener);
  bindVisibility();
  void ensureConnected(false);

  return () => {
    const current = typingListeners.get(threadId);
    if (current) {
      current.delete(listener);
      if (current.size === 0) typingListeners.delete(threadId);
    }
    maybeCleanup();
  };
}

/** Reopen the member's Broadcast channel on return if it was closed while hidden. */
export function reconnectBroadcastOnReturn(): void {
  clearHiddenTimer();
  if (listenerCount() > 0 && !bus && !openingFor) {
    void ensureConnected(true);
  }
}

// Sign-out, pause, or member switch: drop the old member's channel at once.
onForgetSharedReads(() => {
  if (!keepingChannelAcrossForget) tearDownChannel();
});

/** For tests: reset all module state between cases. */
export function resetLiveBroadcastForTest(): void {
  rowListeners.clear();
  typingListeners.clear();
  unbindVisibility();
  tearDownChannel();
  closing = null;
  keepingChannelAcrossForget = false;
}
