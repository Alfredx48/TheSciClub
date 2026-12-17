import { REALTIME_SUBSCRIBE_STATES, type RealtimeChannel } from '@supabase/supabase-js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { liveByBroadcast, watchLiveTyping } from '@/lib/chat/live-broadcast';
import { pageHidden } from '@/lib/page-return';
import { getSupabase } from '@/lib/supabase';

/**
 * Who is typing in a conversation, and how far its members have read: said
 * phone to phone (the owner, 2026-11-18; read marks 2026-12-12).
 *
 * Nothing is stored. The apps with a conversation open share a Realtime
 * broadcast channel, `typing:<thread id>`. The channel is private: Realtime
 * lets only the conversation's members join it (20261118140000), a check made
 * once as a phone joins. After that what is said goes from phone to phone
 * without touching the database.
 *
 * From 20261210010000 to 2026-12-12 typing went through the database instead
 * (`chat_send_typing`, a function and a write for every "typing"), and with
 * four people writing at once in one conversation the database slowed to a
 * crawl (the owner, 2026-12-12: "It should just be thrown to Phone"). It is
 * kept for one case: a member who has blocked somebody in the conversation.
 * Everybody on the channel hears everything, and the person they blocked must
 * not see them typing, so their typing goes through the database, which sends
 * it only to those allowed. A member who was blocked does not know it, so
 * their typing goes phone to phone, and the blocker's app hides it (the
 * caller keeps to the roster and drops the people this member blocked).
 *
 * Typing: the writer says "typing" every SAY_EVERY while keys come, and
 * "stopped" when they send, empty the box, go quiet or leave. A message can
 * be lost (a tunnel, a closed lid), so neither side trusts the other to say
 * "stopped": a reader forgets anyone not heard from for FORGET_AFTER.
 *
 * Read marks: as a member reads, their app says how far ("read" with the
 * newest message's time), so the others' receipts move at once. The database
 * still keeps each member's mark, for unread dots and for whoever opens the
 * conversation later, sent with the viewing mark every VIEWING_EVERY and on
 * leaving (src/lib/chat/threads.ts).
 *
 * What a member says is not checked against who they are: another member of
 * the same conversation could name somebody else as typing, or as having
 * read. Dots and a receipt are all it could draw, only for the conversation's
 * own members, and the database's own marks replace a receipt on the next read.
 */

/** While keys keep coming, "typing" again this often. */
export const SAY_EVERY = 3_000;
/** No key for this long and the writer has stopped. */
export const QUIET_AFTER = 5_000;
/** Not heard from for this long and a reader lets the dots go. */
export const FORGET_AFTER = 7_000;
/**
 * Read marks go out at most this often per conversation. In a busy group every
 * reader says a mark for nearly every message, and each is heard by every
 * other member: one pulse carrying the newest mark replaces a burst.
 */
export const READ_EVERY = 1_000;
/** A closed screen keeps its channel this long, so coming straight back reuses it. */
const LINGER = 2_000;

type Said = 'typing' | 'stopped';
type TypingListener = (said: Said, memberId: string) => void;
/** A member has read through the message written at `at` (its `created_at`). */
export type ReadListener = (memberId: string, at: string) => void;

interface Line {
  users: number;
  typing: Set<TypingListener>;
  reads: Set<ReadListener>;
  channel: RealtimeChannel | null;
  joined: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  /** The last read mark that went out, by member: the same one is not said twice. */
  readSaid: Map<string, string>;
  /** Marks waiting for the next READ_EVERY pulse, the newest by member. */
  readWaiting: Map<string, string>;
  readTimer: ReturnType<typeof setTimeout> | null;
  readLast: number;
}

/**
 * One channel per conversation, shared by the screens that use it. The
 * Supabase client hands back the channel it already has for a name, even one
 * still leaving, which then cannot be joined again: so a screen that closes
 * and opens (React's StrictMode, a quick back and forth) keeps its line, and a
 * new one waits for the old to go.
 */
const lines = new Map<string, Line>();
const leaving = new Map<string, Promise<unknown>>();

function open(threadId: string): Line {
  const existing = lines.get(threadId);
  if (existing) {
    if (existing.timer) clearTimeout(existing.timer);
    existing.timer = null;
    existing.users += 1;
    return existing;
  }
  const line: Line = {
    users: 1,
    typing: new Set(),
    reads: new Set(),
    channel: null,
    joined: false,
    timer: null,
    readSaid: new Map(),
    readWaiting: new Map(),
    readTimer: null,
    readLast: 0,
  };
  lines.set(threadId, line);
  const start = () => {
    if (lines.get(threadId) !== line) return;
    const hear = (said: Said) => (message: { payload?: { member?: unknown } }) => {
      if (pageHidden()) return;
      const member = message.payload?.member;
      if (typeof member !== 'string') return;
      for (const listener of [...line.typing]) listener(said, member);
    };
    const hearRead = (message: { payload?: { member?: unknown; at?: unknown } }) => {
      if (pageHidden()) return;
      const member = message.payload?.member;
      const at = message.payload?.at;
      if (typeof member !== 'string' || typeof at !== 'string') return;
      for (const listener of [...line.reads]) listener(member, at);
    };
    const channel = getSupabase().channel(`typing:${threadId}`, {
      config: { private: true, broadcast: { self: false } },
    });
    line.channel = channel;
    channel
      .on('broadcast', { event: 'typing' }, hear('typing'))
      .on('broadcast', { event: 'stopped' }, hear('stopped'))
      .on('broadcast', { event: 'read' }, hearRead)
      .subscribe((status) => {
        line.joined = status === REALTIME_SUBSCRIBE_STATES.SUBSCRIBED;
      });
  };
  const before = leaving.get(threadId);
  if (before) void before.then(start);
  else start();
  return line;
}

function close(threadId: string, line: Line) {
  line.users -= 1;
  if (line.users > 0) return;
  line.timer = setTimeout(() => {
    lines.delete(threadId);
    // READ_EVERY is shorter than LINGER, so a waiting mark has gone by now.
    if (line.readTimer) clearTimeout(line.readTimer);
    line.readTimer = null;
    line.readWaiting.clear();
    const channel = line.channel;
    line.joined = false;
    if (!channel) return;
    const gone: Promise<unknown> = getSupabase()
      .removeChannel(channel)
      .catch(() => undefined)
      .finally(() => {
        if (leaving.get(threadId) === gone) leaving.delete(threadId);
      });
    leaving.set(threadId, gone);
  }, LINGER);
}

/** True when it went out (the channel is joined). */
function send(
  line: Line | null | undefined,
  event: string,
  payload: Record<string, string>,
): boolean {
  if (!line?.channel || !line.joined) return false;
  void line.channel.send({ type: 'broadcast', event, payload }).catch(() => undefined);
  return true;
}

function sayWaitingReads(line: Line) {
  line.readTimer = null;
  line.readLast = Date.now();
  for (const [member, at] of line.readWaiting) {
    if (send(line, 'read', { member, at })) line.readSaid.set(member, at);
  }
  line.readWaiting.clear();
}

// A typing pulse is obsolete by the next pulse. Never queue or replay one.
// A stop can still clear an indicator promptly, even during a slow pulse.
function typingSender(thread: string | undefined, me: string | null) {
  let busyUntil = 0;
  const pending = new Set<Said>();
  return (said: Said) => {
    if (!thread || !me) return;
    if (pending.has(said) || Date.now() < busyUntil) return;
    pending.add(said);
    const failed = () => {
      busyUntil = Date.now() + FORGET_AFTER;
    };
    void Promise.resolve(getSupabase().rpc('chat_send_typing', { p_thread: thread, p_said: said }))
      .then(({ error }) => {
        if (error) failed();
      }, failed)
      .finally(() => {
        pending.delete(said);
      });
  };
}

function say(
  line: Line | null,
  said: Said,
  memberId: string,
  throughDatabase: boolean,
  filtered: ReturnType<typeof typingSender>,
): boolean {
  // Never fall back to a group broadcast when visibility is uncertain.
  if (throughDatabase) {
    if (liveByBroadcast()) filtered(said);
    return true;
  }
  return send(line, said, { member: memberId });
}

/**
 * Tell the others with this conversation open that `memberId` has read
 * through the message written at `at`. Free: phone to phone, and nothing at
 * all when no screen here has the conversation's channel open. The caller
 * only moves a mark forward, so the newest one said wins. The first mark goes
 * at once; marks within READ_EVERY of it go together as one, the newest, and
 * a mark already said is not said again.
 */
export function sayRead(threadId: string, memberId: string, at: string): void {
  const line = lines.get(threadId);
  if (!line) return;
  if (line.readSaid.get(memberId) === at && !line.readWaiting.has(memberId)) return;
  line.readWaiting.set(memberId, at);
  if (line.readTimer) return;
  const wait = line.readLast + READ_EVERY - Date.now();
  if (wait <= 0) sayWaitingReads(line);
  else
    line.readTimer = setTimeout(() => {
      sayWaitingReads(line);
    }, wait);
}

/** Hear the others' read marks in a conversation while it is open. */
export function hearReads(threadId: string, listener: ReadListener): () => void {
  const line = open(threadId);
  line.reads.add(listener);
  return () => {
    line.reads.delete(listener);
    close(threadId, line);
  };
}

export interface Typing {
  /** Who else is typing here now, first to start first. */
  typing: readonly string[];
  /** The box changed: whether it has words in it. */
  typed: (hasWords: boolean) => void;
}

/**
 * `threadId` undefined (no conversation, or nobody left to write to) and
 * nothing is joined. `me` is never listed. `throughDatabase`: this member has
 * blocked somebody in the conversation (see the header).
 */
export function useTyping(
  threadId: string | undefined,
  me: string | null,
  throughDatabase = false,
): Typing {
  const [typing, setTyping] = useState<readonly string[]>([]);
  const line = useRef<Line | null>(null);
  const saying = useRef(false);
  // Whether a "typing" went out since the last "stopped": none, none to take back.
  const said = useRef(false);
  const lastSaid = useRef(0);
  const quiet = useRef<ReturnType<typeof setTimeout> | null>(null);
  const filtered = useMemo(() => typingSender(threadId, me), [threadId, me]);
  const viaDatabase = useRef(throughDatabase);
  viaDatabase.current = throughDatabase;

  const stop = useCallback(() => {
    if (quiet.current) clearTimeout(quiet.current);
    quiet.current = null;
    if (!saying.current) return;
    saying.current = false;
    if (!said.current) return;
    said.current = false;
    if (me) say(line.current, 'stopped', me, viaDatabase.current, filtered);
  }, [me, filtered]);

  useEffect(() => {
    if (!threadId || !me) return;
    const heard = new Map<string, ReturnType<typeof setTimeout>>();
    const show = () => {
      setTyping([...heard.keys()]);
    };
    const forget = (memberId: string) => {
      clearTimeout(heard.get(memberId));
      if (heard.delete(memberId)) show();
    };
    const listener: TypingListener = (said, memberId) => {
      if (memberId === me) return;
      if (said === 'stopped') {
        forget(memberId);
        return;
      }
      const known = heard.has(memberId);
      clearTimeout(heard.get(memberId));
      heard.set(
        memberId,
        setTimeout(() => {
          forget(memberId);
        }, FORGET_AFTER),
      );
      if (!known) show();
    };

    const hidden = () => {
      if (pageHidden()) stop();
    };
    document.addEventListener('visibilitychange', hidden);

    const current = open(threadId);
    line.current = current;
    current.typing.add(listener);
    // Still heard over the member's own channel: a blocker's typing, and apps
    // from before 2026-12-12, which send all their typing through the database.
    const stopWatch = liveByBroadcast() ? watchLiveTyping(threadId, listener) : null;
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      stop();
      stopWatch?.();
      current.typing.delete(listener);
      for (const timer of heard.values()) clearTimeout(timer);
      line.current = null;
      setTyping([]);
      close(threadId, current);
    };
  }, [threadId, me, stop]);

  const typed = useCallback(
    (hasWords: boolean) => {
      if (!hasWords || pageHidden() || !me) {
        stop();
        return;
      }
      const now = Date.now();
      if (!saying.current || now - lastSaid.current >= SAY_EVERY) {
        if (say(line.current, 'typing', me, viaDatabase.current, filtered)) said.current = true;
        saying.current = true;
        lastSaid.current = now;
      }
      if (quiet.current) clearTimeout(quiet.current);
      quiet.current = setTimeout(stop, QUIET_AFTER);
    },
    [me, stop, filtered],
  );

  return { typing, typed };
}
