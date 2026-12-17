import { useCallback, useEffect, useRef, useState } from 'react';
import { useRealtimeRows } from '@/lib/chat/realtime';
import type { ChatMessage, ThreadKind } from '@/lib/chat/types';
import { hearReads } from '@/lib/chat/typing';
import { readPages } from '@/lib/read-pages';
import { getSupabase } from '@/lib/supabase';

/** A time with its zone, so it is not read as local time. */
const ZONED = /(?:Z|[+-]\d{2}:\d{2})$/;

/** Postgres keeps microseconds; Date alone can mark a later message read early. */
function instant(value: string): bigint | null {
  const milliseconds = Date.parse(value);
  if (!Number.isFinite(milliseconds)) return null;
  const fraction = /\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/.exec(value)?.[1] ?? '';
  return BigInt(milliseconds) * 1000n + BigInt(fraction.padEnd(6, '0').slice(3, 6));
}

/** True when `a` is a later time than `b`, to the microsecond. */
export function later(a: string, b: string): boolean {
  const x = instant(a);
  const y = instant(b);
  return x !== null && (y === null || x > y);
}

/** A receipt belongs to a saved message and counts only the other members. */
export function readReceipt(
  message: ChatMessage,
  kind: ThreadKind,
  reads: ReadonlyMap<string, string> | null,
): string | null {
  if (!reads || message.pending || message.removedAt || message.notice || !message.authorId)
    return null;
  const sent = instant(message.createdAt);
  if (sent === null) return null;
  let recipients = 0;
  let readers = 0;
  for (const [memberId, lastReadAt] of reads) {
    if (memberId === message.authorId) continue;
    recipients += 1;
    const read = instant(lastReadAt);
    if (read !== null && read >= sent) readers += 1;
  }
  if (readers === 0) return null;
  return kind === 'direct' ? 'Read' : `Read by ${readers} of ${recipients}`;
}

/** Where each member has read to, from a roster read elsewhere. */
export interface ReadPositions {
  /** member → last_read_at, or null until the roster is read (or it failed). */
  roster: ReadonlyMap<string, string> | null;
  /** Read the roster again: a live change came without its time. */
  reread: () => void;
}

/**
 * Who has read how far. Receipt refreshes never reload messages or mark this
 * member's thread read, so a receipt update cannot produce another one. RLS
 * already limits roster reads and realtime events to this conversation's
 * members.
 *
 * Given `from` (the conversation's own read, src/lib/chat/threads.ts), the
 * roster is not read here at all: it came with the conversation, and live
 * changes are applied over it. Without it, it is read here.
 */
export function useThreadReadReceipts(threadId: string | undefined, from?: ReadPositions) {
  const seeded = from !== undefined;
  const roster = from?.roster;
  const reread = from?.reread;
  const [reads, setReads] = useState<Map<string, string> | null>(null);
  const scheduled = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlight = useRef<AbortController | null>(null);

  // A newer position heard live while a read was out is kept.
  const adopt = useCallback((rows: Iterable<readonly [string, string]>) => {
    setReads((old) => {
      const next = new Map<string, string>();
      for (const [member, at] of rows) {
        const heard = old?.get(member);
        next.set(member, heard && later(heard, at) ? heard : at);
      }
      return next;
    });
  }, []);

  const reload = useCallback(async () => {
    if (scheduled.current) clearTimeout(scheduled.current);
    scheduled.current = null;
    if (seeded) {
      reread?.();
      return;
    }
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    if (!threadId) {
      setReads(null);
      return;
    }
    try {
      const result = await readPages<{ member_id: string; last_read_at: string }>((first, last) =>
        getSupabase()
          .from('chat_thread_members')
          .select('member_id, last_read_at')
          .eq('thread_id', threadId)
          .order('member_id')
          .range(first, last)
          .abortSignal(controller.signal),
      );
      if (controller.signal.aborted) return;
      if (result.error) {
        setReads(null);
        return;
      }
      adopt((result.data ?? []).map((row) => [row.member_id, row.last_read_at] as const));
    } catch {
      if (!controller.signal.aborted) setReads(null);
    }
  }, [threadId, seeded, reread, adopt]);

  useEffect(() => {
    const stop = () => {
      if (scheduled.current) clearTimeout(scheduled.current);
      scheduled.current = null;
      inFlight.current?.abort();
    };
    if (seeded) return stop;
    setReads(null);
    void reload();
    return stop;
  }, [reload, seeded]);

  // The conversation's roster, each time it is read.
  useEffect(() => {
    if (!seeded) return;
    if (roster) adopt(roster);
    else setReads(null);
  }, [seeded, roster, adopt]);

  // Older broadcasts carry IDs only. Group those changes into
  // one RLS-scoped roster read. Full Postgres Changes rows still apply locally.
  const onRow = useCallback(
    (row: Record<string, unknown>) => {
      const member = row.member_id;
      const at = row.last_read_at;
      if (
        row.thread_id !== threadId ||
        typeof member !== 'string' ||
        typeof at !== 'string' ||
        !ZONED.test(at) ||
        instant(at) === null
      ) {
        scheduled.current ??= setTimeout(() => void reload(), 250);
        return;
      }
      setReads((old) => {
        const before = old?.get(member);
        if (!old || (before !== undefined && !later(at, before))) return old;
        return new Map(old).set(member, at);
      });
    },
    [threadId, reload],
  );
  // Said phone to phone as the others read (src/lib/chat/typing.ts), before
  // the database has it: applied the same way, only for someone on the
  // roster, and never to put a mark back.
  const batchReads = useRef(false);
  batchReads.current = (reads?.size ?? 0) >= 20;
  useEffect(() => {
    if (!threadId) return;
    let pending = new Map<string, string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      timer = undefined;
      const changes = pending;
      pending = new Map();
      setReads((old) => {
        if (!old) return old;
        let next = old;
        for (const [member, at] of changes) {
          const before = old.get(member);
          if (before === undefined || !later(at, before)) continue;
          if (next === old) next = new Map(old);
          next.set(member, at);
        }
        return next;
      });
    };
    const stop = hearReads(threadId, (member, at) => {
      if (!ZONED.test(at) || instant(at) === null) return;
      const previous = pending.get(member);
      if (!previous || later(at, previous)) pending.set(member, at);
      if (timer !== undefined) return;
      if (batchReads.current) timer = setTimeout(flush, 150);
      else flush();
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [threadId]);

  useRealtimeRows({
    table: 'chat_thread_members',
    filter: threadId ? `thread_id=eq.${threadId}` : undefined,
    enabled: Boolean(threadId),
    // Seeded, the conversation re-reads the roster on a reconnect or return.
    onChange: () => {
      if (!seeded) void reload();
    },
    // The roster was read a moment ago, with the conversation or just above.
    onFirstSubscribe: ({ joinedLive }) => {
      if (!seeded && !joinedLive) void reload();
    },
    onRow,
  });
  return reads;
}
