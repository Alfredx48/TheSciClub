import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { afterFilter, useThreadMessages } from '@/lib/chat/threads';

/**
 * First-subscribe catch-up for a conversation: reads only messages strictly
 * newer than the newest message already shown, never the reader's whole list
 * of conversations, and still shows a message sent in the gap between the
 * initial read and the live subscription opening. Its read mark goes with the
 * next viewing renewal, or as the conversation is left.
 */

interface MessageFixture {
  id: string;
  thread_id: string;
  author_id: string;
  body: string;
  attachments: string[];
  created_at: string;
  removed_at: string | null;
  removed_by_admin: boolean;
  edited_at: string | null;
  notice: string | null;
  reply_to: string | null;
  link_preview: null;
  shared_post_id: null;
}

const msg = (id: string, createdAt: string, body: string): MessageFixture => ({
  id,
  thread_id: 'th-1',
  author_id: 'jan',
  body,
  attachments: [],
  created_at: createdAt,
  removed_at: null,
  removed_by_admin: false,
  edited_at: null,
  notice: null,
  reply_to: null,
  link_preview: null,
  shared_post_id: null,
});

const db = vi.hoisted(() => ({
  myThreadsCalls: 0,
  threadReads: 0,
  failReceipt: false,
  marked: [] as string[],
  orFilters: [] as (string | null)[],
  messages: [] as MessageFixture[],
}));

vi.mock('@/lib/account', () => ({
  useAccount: () => ({ status: 'member', userId: 'me', isAdmin: false, displayName: 'Alex' }),
}));

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: (name: string, args?: Record<string, unknown>) => {
      // Neither should be read: the conversation reads its own thread.
      if (name === 'chat_my_threads' || name === 'chat_thread_details') {
        db.myThreadsCalls += 1;
        return {
          abortSignal: () =>
            Promise.resolve({
              data: [
                {
                  id: 'th-1',
                  kind: 'direct',
                  name: null,
                  event_id: null,
                  created_at: '2026-12-07T00:00:00Z',
                  last_message_at: '2026-12-07T00:01:00Z',
                  member_count: 2,
                  other_member_id: 'jan',
                  last_body: 'First',
                  last_author_id: 'jan',
                  last_at: '2026-12-07T00:01:00Z',
                  last_removed: false,
                  unread: false,
                  photo_path: null,
                },
              ],
              error: null,
            }),
        };
      }
      // The thread, marked through its newest message (20261215200000).
      if (name === 'chat_open_thread') {
        db.threadReads += 1;
        const newest = db.messages.at(-1);
        if (args?.p_mark && newest) db.marked.push(newest.id);
        return {
          abortSignal: () =>
            Promise.resolve({
              data: {
                thread: {
                  id: 'th-1',
                  kind: 'direct',
                  name: null,
                  chat_thread_members: [
                    { member_id: 'me', last_read_at: '2026-12-07T00:00:00Z' },
                    { member_id: 'jan', last_read_at: '2026-12-07T00:00:00Z' },
                  ],
                },
                read_through:
                  args?.p_mark && newest ? { id: newest.id, created_at: newest.created_at } : null,
                badges: null,
              },
              error: null,
            }),
        };
      }
      if (name === 'chat_viewing') {
        if (typeof args?.p_read_through === 'string') db.marked.push(args.p_read_through);
        return Promise.resolve({ data: null, error: db.failReceipt ? { code: '57014' } : null });
      }
      return { abortSignal: () => Promise.resolve({ data: null, error: null }) };
    },
    from: (table: string) => {
      let orClause: string | null = null;
      let descending = false;
      const query = {
        select: () => query,
        eq: () => query,
        gte: () => query,
        abortSignal: () => query,
        or: (clause: string) => {
          orClause = clause;
          return query;
        },
        order: (_col: string, opts?: { ascending?: boolean }) => {
          if (opts?.ascending === false) descending = true;
          return query;
        },
        range: () => {
          if (table !== 'chat_messages') return Promise.resolve({ data: [], error: null });
          db.orFilters.push(orClause);
          let rows = [...db.messages];
          if (orClause) {
            const match = /created_at\.gt\."([^"]+)"/.exec(orClause);
            const after = match?.[1] ?? '';
            rows = rows.filter((m) => m.created_at > after);
          }
          rows.sort((a, b) =>
            descending
              ? b.created_at.localeCompare(a.created_at)
              : a.created_at.localeCompare(b.created_at),
          );
          return Promise.resolve({ data: rows, error: null });
        },
      };
      return query;
    },
  }),
}));

beforeEach(() => {
  db.myThreadsCalls = 0;
  db.threadReads = 0;
  db.marked = [];
  db.failReceipt = false;
  db.orFilters = [];
  db.messages = [msg('m1', '2026-12-07T00:01:00Z', 'First')];
});

describe('conversation first-subscribe catchUp', () => {
  it('shows a message sent in the gap, reading only the newer messages', async () => {
    const { result, unmount } = renderHook(() => useThreadMessages('th-1'));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.messages.map((m) => m.body)).toEqual(['First']);
    expect(result.current.thread?.otherMemberId).toBe('jan');
    expect(db.threadReads).toBe(1);
    expect(db.marked).toEqual(['m1']);

    // Nothing arrived before first subscribe: catchUp queries only newer messages
    // and not the thread.
    act(() => {
      result.current.catchUp?.();
    });
    await waitFor(() => {
      expect(db.orFilters).toHaveLength(2);
    });
    expect(db.orFilters[1]).toBe(afterFilter({ id: 'm1', createdAt: '2026-12-07T00:01:00Z' }));

    // A message arrives in the gap before subscribe completes: catchUp appends it.
    // The database was told a moment ago (m1), so it hears of m2 with the next
    // viewing renewal, or as the conversation is left (2026-12-12).
    db.messages.push(msg('m2', '2026-12-07T00:01:05Z', 'Sent in the gap'));
    act(() => {
      result.current.catchUp?.();
    });
    await waitFor(() => {
      expect(result.current.messages.map((m) => m.body)).toEqual(['First', 'Sent in the gap']);
    });
    expect(db.threadReads).toBe(1);
    expect(db.myThreadsCalls).toBe(0);
    expect(db.marked).toEqual(['m1']);
    unmount();
    expect(db.marked).toEqual(['m1', 'm2']);
  });
});

it('carries an unconfirmed read mark through to exit without another message', async () => {
  // The opening's own mark comes with chat_open_thread; a later one goes with
  // chat_viewing, and one that fails is kept until the database takes it.
  const { result, unmount } = renderHook(() => useThreadMessages('th-1'));
  await waitFor(() => {
    expect(db.marked).toEqual(['m1']);
  });
  db.messages.push(msg('m2', '2026-12-07T00:01:05Z', 'Later'));
  act(() => {
    result.current.catchUp?.();
  });
  await waitFor(() => {
    expect(result.current.messages).toHaveLength(2);
  });
  db.failReceipt = true;
  const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
  });
  expect(db.marked).toEqual(['m1', 'm2']);
  hidden.mockRestore();
  db.failReceipt = false;
  unmount();
  expect(db.marked).toEqual(['m1', 'm2', 'm2']);
});
