import { useCallback, useEffect, useRef, useState } from 'react';
import { onForgetSharedReads } from '@/lib/shared-reads';

/**
 * One read of the member's own rows, shared by every screen that shows them
 * (who they blocked, what they reported), instead of one read per screen.
 *
 * Every chat screen read both again as it opened (2026-12-13: two of the
 * fourteen requests a topic sent on opening), though they change only when
 * the member blocks or reports, and the screens that do that read them again
 * (`reload`). A screen that opens after SESSION_READ_FRESH_MS reads them
 * again too, so a change made on another device shows within that; a block
 * from anywhere also forgets them at once (the live `blocks` frame forgets
 * shared reads). The database does the hiding and refusing either way: these
 * lists only show it on screen.
 *
 * Held per member, and forgotten with the other shared reads at sign-out, so
 * the next person on the phone reads their own.
 */

/** How long a read stays fresh before a screen that opens reads it again. */
export const SESSION_READ_FRESH_MS = 10 * 60_000;

export type SessionReadResult<T> = { value: T; error: null } | { value: null; error: string };

export interface SessionReadState<T> {
  value: T;
  /** Nothing read yet for this member. */
  loading: boolean;
  error: string | null;
  /** Read again now, for every screen showing it. */
  reload: () => void;
}

export function sessionRead<T>(
  read: (memberId: string, signal: AbortSignal) => Promise<SessionReadResult<T>>,
  empty: T,
): (memberId: string | null) => SessionReadState<T> {
  let held: { memberId: string; value: T; at: number } | null = null;
  let failed: { memberId: string; message: string } | null = null;
  let flight: { memberId: string; controller: AbortController } | null = null;
  let turn = 0;
  const listeners = new Set<() => void>();
  const tell = () => {
    turn += 1;
    for (const listener of [...listeners]) listener();
  };

  /** A screen wants it: read unless fresh, already reading, or (unless asked to retry) failed. */
  function ensure(memberId: string, retryFailed: boolean): void {
    if (held?.memberId === memberId && Date.now() - held.at < SESSION_READ_FRESH_MS) return;
    if (flight?.memberId === memberId) return;
    if (!retryFailed && failed?.memberId === memberId) return;
    start(memberId);
  }

  function start(memberId: string): void {
    flight?.controller.abort();
    const controller = new AbortController();
    const mine = { memberId, controller };
    flight = mine;
    void (async () => {
      let result: SessionReadResult<T>;
      try {
        result = await read(memberId, controller.signal);
      } catch (e) {
        result = { value: null, error: e instanceof Error ? e.message : String(e) };
      }
      // A later read, a forget or another member since: this one is not the answer.
      if (flight !== mine) return;
      flight = null;
      if (result.error === null) {
        held = { memberId, value: result.value, at: Date.now() };
        failed = null;
      } else {
        failed = { memberId, message: result.error };
      }
      tell();
    })();
  }

  onForgetSharedReads(() => {
    flight?.controller.abort();
    held = null;
    failed = null;
    flight = null;
    tell();
  });

  return function useSessionRead(memberId: string | null): SessionReadState<T> {
    const [seen, setSeen] = useState(turn);
    useEffect(() => {
      const listener = () => {
        setSeen(turn);
      };
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }, []);
    // Opening a screen reads what is not fresh, and retries a failure.
    useEffect(() => {
      if (memberId) ensure(memberId, true);
    }, [memberId]);
    // Forgotten while showing (a block, from here or another device): read again.
    useEffect(() => {
      if (memberId && seen > 0) ensure(memberId, false);
    }, [memberId, seen]);
    const reload = useCallback(() => {
      if (memberId) start(memberId);
    }, [memberId]);

    const mine = memberId !== null && held?.memberId === memberId ? held.value : null;
    // What this screen already showed stays while a forgotten read is read
    // again, rather than flashing empty; only ever this member's own.
    const shown = useRef<{ memberId: string; value: T } | null>(null);
    if (memberId !== null && mine !== null) shown.current = { memberId, value: mine };
    const kept =
      memberId !== null && shown.current?.memberId === memberId ? shown.current.value : null;
    const error = memberId !== null && failed?.memberId === memberId ? failed.message : null;
    return {
      value: mine ?? kept ?? empty,
      loading: memberId !== null && mine === null && kept === null && error === null,
      error,
      reload,
    };
  };
}
