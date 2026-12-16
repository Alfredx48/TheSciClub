import { REALTIME_SUBSCRIBE_STATES } from '@supabase/supabase-js';
import { useEffect, useRef } from 'react';
import {
  isReturnOnlyInBroadcast,
  liveByBroadcast,
  reconnectBroadcastOnReturn,
  watchLiveRows,
} from '@/lib/chat/live-broadcast';
import { onPageReturn, pageHidden } from '@/lib/page-return';
import { getSupabase } from '@/lib/supabase';

/**
 * Live updates for every Chat surface (conversation, topic, room, Chat list, tab bar).
 *
 * Realtime reads tables and applies their select policy (not views, see 20260918120000); the
 * filter only narrows what RLS already allows.
 *
 * Most events are a signal to refetch: counts, unread state and faces are computed in SQL and
 * cannot be rebuilt from one row. An open conversation's messages, reactions and read marks
 * are the exception: their frames carry the row (20261213000000), already limited to those who
 * may read it, and the screen applies it as it came (`onRow`).
 *
 * **Must not be dropped:** every (re)subscribe and every focus refetches. Realtime does not
 * replay what it missed while the socket was down (sleep, tunnel, wifi handover), so a screen
 * that only listened would silently miss messages. While the page is hidden nothing is read;
 * the return (src/lib/page-return.ts) reads once.
 */

export interface RealtimeRowsOptions {
  /** The table to watch. It must be in the `supabase_realtime` publication. */
  table: string;
  /**
   * A PostgREST-style narrowing, e.g. `thread_id=eq.<uuid>`. One condition only
   * (`postgres_changes` limit); never what makes the subscription safe.
   */
  filter?: string | undefined;
  /** Re-read whatever the screen is showing. Called on every change. */
  onChange: () => void;
  /** False while the screen has nothing to watch yet (no id in the URL). */
  enabled?: boolean;
  /**
   * Given, a changed row goes here instead of to `onChange`, so a long list
   * can fetch just that row. Reconnects and focus still call `onChange`.
   */
  onRow?: (row: Record<string, unknown>, event: 'INSERT' | 'UPDATE') => void;
  /**
   * Given, a return calls this instead of `onChange`: for a read that goes
   * with the screen's own catch-up rather than beside it. `missed` (per-member
   * Broadcast only): while hidden a block frame came, or the channel closed
   * and frames went unheard, so a read of only what changed may not do.
   */
  onReturn?: (how: { missed: boolean }) => void;
  /**
   * Given, the first subscribe calls this instead of `onChange` (2026-11-23).
   * The screen's own first read was a moment ago, so the catch-up only has to
   * cover that moment: a cheaper read, such as the posts alone, which re-reads
   * the rest only if something did arrive. Reconnections still call
   * `onChange`: those cover a gap of any length.
   *
   * `joinedLive` (per-member Broadcast only): the member's channel was already
   * live when this screen started listening, so a read the screen started at
   * the same time missed nothing, and the catch-up can be skipped.
   */
  onFirstSubscribe?: (info: { joinedLive: boolean }) => void;
  /**
   * Given, deletes are heard too, with the old row's key only. Realtime cannot
   * filter a delete, so this hears every one on the table and must check it.
   */
  onDelete?: (old: Record<string, unknown>) => void;
}

/** The most values one `in` narrowing may hold (a `postgres_changes` limit). */
export const IN_FILTER_MAX = 100;

/**
 * `column=in.(…)` for a set of ids: the same string for the same set in any
 * order, so a re-read that changes nothing does not resubscribe. No ids: null,
 * nothing to watch. Over IN_FILTER_MAX: undefined, unfiltered (RLS alone).
 *
 * Narrowing matters for load (2026-12-03): Realtime checks a change against
 * the select policy once for every subscription whose filter it passes, so an
 * unfiltered table costs one policy check per change per listener.
 */
export function inFilter(column: string, ids: readonly string[]): string | null | undefined {
  const unique = [...new Set(ids)].sort();
  if (unique.length === 0) return null;
  if (unique.length > IN_FILTER_MAX) return undefined;
  return `${column}=in.(${unique.join(',')})`;
}

/** Close idle channels after the tab has been hidden this long (reopened on return). */
export const HIDDEN_CLOSE_MS = 60_000;

/**
 * Channels are named per subscription, not per table: with a shared name, one watcher
 * unsubscribing would take the other's events with it.
 */
let channelCount = 0;

export function useRealtimeRows({
  table,
  filter,
  onChange,
  enabled = true,
  onRow,
  onReturn,
  onFirstSubscribe,
  onDelete,
}: RealtimeRowsOptions) {
  // Callbacks held in refs so the socket is not rebuilt on every caller render.
  const latest = useRef(onChange);
  latest.current = onChange;
  const latestRow = useRef(onRow);
  latestRow.current = onRow;
  const latestReturn = useRef(onReturn);
  latestReturn.current = onReturn;
  const latestFirst = useRef(onFirstSubscribe);
  latestFirst.current = onFirstSubscribe;
  const latestDelete = useRef(onDelete);
  latestDelete.current = onDelete;
  const hearDeletes = Boolean(onDelete);

  useEffect(() => {
    if (!enabled) return;

    const fire = () => {
      if (!pageHidden()) latest.current();
    };
    const fireReturn = (missed = false) => {
      if (pageHidden()) return;
      if (latestReturn.current) latestReturn.current({ missed });
      else latest.current();
    };

    // Per-member Broadcast mode (default since 20261210010000; set
    // VITE_LIVE_UPDATES=postgres_changes to fall back): one private `member:<uid>` channel.
    if (liveByBroadcast()) {
      // Room and topic counts on /chat and /chat/rooms/:id refresh on return instead of live.
      if (isReturnOnlyInBroadcast(table)) {
        return onPageReturn(fireReturn);
      }
      let hadFirstSubscribe = false;
      // A block, or a closed channel, while hidden: said to `onReturn`.
      let missed = false;
      const stopWatch = watchLiveRows({
        table,
        filter,
        row: (record, event) => {
          if (pageHidden()) return;
          if (event === 'DELETE') {
            if (hearDeletes && record) latestDelete.current?.(record);
            return;
          }
          if (latestRow.current && record) latestRow.current(record, event);
          else latest.current();
        },
        subscribed: (reopenedFromHidden, joinedLive = false) => {
          const first = !hadFirstSubscribe;
          hadFirstSubscribe = true;
          if (reopenedFromHidden && !first) return;
          if (first && latestFirst.current) {
            if (!pageHidden()) latestFirst.current({ joinedLive });
          } else fire();
        },
        blocksChanged: fire,
        missedWhileHidden: () => {
          missed = true;
        },
      });
      const stopReturn = onPageReturn(() => {
        reconnectBroadcastOnReturn();
        if (pageHidden()) return;
        fireReturn(missed);
        missed = false;
      });
      return () => {
        stopReturn();
        stopWatch();
      };
    }

    const supabase = getSupabase();
    type Channel = ReturnType<typeof supabase.channel>;
    let activeChannel: Channel | null = null;
    let closeTimer: ReturnType<typeof setTimeout> | null = null;
    let hadFirstSubscribe = false;
    let skipReopenSubscribe = false;

    const changed =
      (event: 'INSERT' | 'UPDATE') => (payload?: { new?: Record<string, unknown> }) => {
        if (pageHidden()) return;
        const row = payload?.new;
        if (latestRow.current && row && typeof row === 'object') latestRow.current(row, event);
        else latest.current();
      };

    const clearCloseTimer = () => {
      if (closeTimer !== null) {
        clearTimeout(closeTimer);
        closeTimer = null;
      }
    };

    const openChannel = (fromReturn = false) => {
      if (activeChannel) return;
      channelCount += 1;
      const channel = supabase.channel(`chat:${table}:${channelCount}`);
      activeChannel = channel;
      if (fromReturn) skipReopenSubscribe = true;

      channel
        // Separate INSERT and UPDATE bindings (never event: '*'): deletes cannot be filtered or
        // RLS-checked, so DELETE is only attached when explicitly requested via onDelete.
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table, ...(filter ? { filter } : {}) },
          changed('INSERT'),
        )
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table, ...(filter ? { filter } : {}) },
          changed('UPDATE'),
        );
      if (hearDeletes)
        channel.on(
          'postgres_changes',
          { event: 'DELETE', schema: 'public', table },
          (payload?: { old?: Record<string, unknown> }) => {
            const old = payload?.old;
            if (!pageHidden() && old && typeof old === 'object') latestDelete.current?.(old);
          },
        );
      channel.subscribe((status) => {
        // Ignore stale events from a channel already torn down while hidden.
        if (activeChannel !== channel || status !== REALTIME_SUBSCRIBE_STATES.SUBSCRIBED) return;
        const first = !hadFirstSubscribe;
        hadFirstSubscribe = true;
        if (skipReopenSubscribe) {
          // The return's own catch-up already ran when this channel was reopened.
          skipReopenSubscribe = false;
          return;
        }
        if (first && latestFirst.current) {
          if (!pageHidden()) latestFirst.current({ joinedLive: false });
        } else fire();
      });
    };

    const scheduleHiddenClose = () => {
      clearCloseTimer();
      if (!activeChannel) return;
      closeTimer = setTimeout(() => {
        closeTimer = null;
        if (!pageHidden() || !activeChannel) return;
        const closing = activeChannel;
        activeChannel = null;
        skipReopenSubscribe = false;
        void supabase.removeChannel(closing);
      }, HIDDEN_CLOSE_MS);
    };

    const onVisibility = () => {
      if (pageHidden()) {
        scheduleHiddenClose();
      } else {
        clearCloseTimer();
      }
    };

    openChannel(false);
    if (pageHidden()) scheduleHiddenClose();
    document.addEventListener('visibilitychange', onVisibility);

    // Focus or shown again, heard once (src/lib/page-return.ts). If the channel
    // was closed while hidden, reopen it and run the single catch-up now.
    const stopReturn = onPageReturn(() => {
      clearCloseTimer();
      if (!activeChannel) openChannel(true);
      fireReturn();
    });

    return () => {
      clearCloseTimer();
      document.removeEventListener('visibilitychange', onVisibility);
      stopReturn();
      if (activeChannel) {
        const closing = activeChannel;
        activeChannel = null;
        void supabase.removeChannel(closing);
      }
    };
  }, [table, filter, enabled, hearDeletes]);
}
