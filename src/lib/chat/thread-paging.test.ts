import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Attachments from '@/lib/chat/attachments';
import { forgetPendingSends } from '@/lib/chat/pending-send';
import {
  beforeFilter,
  dropMessage,
  FIRST_PAGE,
  type LoadedMessages,
  mergeEarlier,
  mergeNewest,
  upsertMessage,
  useThreadMessages,
} from '@/lib/chat/threads';
import type { ChatMessage } from '@/lib/chat/types';

type Row = Record<string, unknown> & { id: string; created_at: string };

/** A fake REST boundary that understands the reads a conversation makes. */
const db = vi.hoisted(() => ({
  rows: [] as Row[],
  /** Every chat_messages request sent, by what it filtered on. */
  requests: [] as string[],
  fail: false,
  threadFound: true,
  insert: vi.fn<() => Promise<unknown>>(),
  removeFiles: vi.fn(),
  rpc: [] as string[],
}));

vi.mock('@/lib/chat/attachments', async (original) => ({
  ...(await original<typeof Attachments>()),
  deleteAttachments: db.removeFiles,
}));

vi.mock('@/lib/account', () => ({ useAccount: () => ({ status: 'member', userId: 'me' }) }));
vi.mock('@/lib/chat/unread', () => ({ unreadChanged: vi.fn() }));
vi.mock('@/lib/notifications', () => ({ announceNotificationsChanged: vi.fn() }));

/** Parses the one or() filter beforeFilter writes. */
function before(filter: string) {
  const match = /^created_at\.lt\."([^"]+)",and\(created_at\.eq\."[^"]+",id\.lt\.([^)]+)\)$/.exec(
    filter,
  );
  if (!match) throw new Error(`unexpected filter ${filter}`);
  const [, at = '', id = ''] = match;
  return (row: Row) => row.created_at < at || (row.created_at === at && row.id < id);
}

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: (name: string) => {
      if (name === 'chat_send_once')
        return { select: () => ({ abortSignal: vi.fn(), single: db.insert }) };
      db.rpc.push(name);
      // The thread and its roster, read beside the messages (20261215200000).
      const thread = {
        id: 't1',
        kind: 'group',
        name: 'Group',
        chat_thread_members: ['me', 'jan', 'kim'].map((member_id) => ({
          member_id,
          last_read_at: at(0),
        })),
      };
      const data =
        name === 'chat_open_thread'
          ? { thread: db.threadFound ? thread : null, read_through: null, badges: null }
          : name === 'chat_my_threads' && db.threadFound
            ? [{ id: 't1', kind: 'group', member_count: 3 }]
            : null;
      const result = () =>
        db.fail
          ? { data: null, error: { message: 'timeout', code: '57014' } }
          : { data, error: null };
      return {
        abortSignal: () => Promise.resolve(result()),
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve(result())),
      };
    },
    from: () => {
      const tests: ((row: Row) => boolean)[] = [];
      const described: string[] = [];
      const order: { column: string; ascending: boolean }[] = [];
      let first = 0;
      let last = 999;
      const run = () => {
        db.requests.push(described.join(' '));
        if (db.fail) return { data: null, error: { message: 'timeout', code: '57014' } };
        const rows = db.rows.filter((row) => tests.every((t) => t(row)));
        rows.sort((a, b) => {
          for (const { column, ascending } of order) {
            const x = String(a[column]);
            const y = String(b[column]);
            if (x !== y) return (x < y ? -1 : 1) * (ascending ? 1 : -1);
          }
          return 0;
        });
        return { data: rows.slice(first, last + 1), error: null };
      };
      const query = {
        insert: () => query,
        single: db.insert,
        select: () => query,
        eq: (column: string, value: unknown) => {
          if (column === 'id') described.push(`id=${String(value)}`);
          tests.push((row) => row[column] === value);
          return query;
        },
        gte: (column: string, value: string) => {
          described.push(`from=${value}`);
          tests.push((row) => String(row[column]) >= value);
          return query;
        },
        or: (filter: string) => {
          // Return reads also check specific rows for missed visibility changes.
          const [changes, checked] = filter.split(',id.in.(');
          const ids = checked?.slice(0, -1).split(',') ?? [];
          const since = /^created_at\.gt\."([^"]+)",edited_at\.gt\."\1",removed_at\.gt\."\1"$/.exec(
            changes ?? '',
          );
          if (since) {
            const after = since[1] ?? '';
            described.push(`since=${after}`);
            tests.push(
              (row) =>
                ids.includes(row.id) ||
                ['created_at', 'edited_at', 'removed_at'].some((c) => {
                  const value = row[c];
                  return typeof value === 'string' && value > after;
                }),
            );
            return query;
          }
          described.push('before');
          tests.push(before(filter));
          return query;
        },
        order: (column: string, options?: { ascending?: boolean }) => {
          order.push({ column, ascending: options?.ascending ?? true });
          return query;
        },
        range: (start: number, end: number) => {
          first = start;
          last = end;
          return query;
        },
        abortSignal: () => query,
        maybeSingle: () => {
          const { data, error } = run();
          return Promise.resolve({ data: data?.[0] ?? null, error });
        },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(resolve(run())),
      };
      return query;
    },
  }),
}));

const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString();
const row = (n: number, o: Partial<Row> = {}): Row => ({
  id: `m${String(n).padStart(4, '0')}`,
  thread_id: 't1',
  author_id: 'jan',
  body: `Message ${n}`,
  attachments: [],
  created_at: at(n),
  removed_at: null,
  removed_by_admin: false,
  edited_at: null,
  reply_to: null,
  notice: null,
  link_preview: null,
  shared_post_id: null,
  ...o,
});

const message = (n: number, o: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${String(n).padStart(4, '0')}`,
  threadId: 't1',
  authorId: 'jan',
  body: `Message ${n}`,
  attachments: [],
  createdAt: at(n),
  removedAt: null,
  removedByAdmin: false,
  editedAt: null,
  replyTo: null,
  notice: null,
  linkPreview: null,
  sharedPostId: null,
  ...o,
});
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => message(from + i));
const ids = (loaded: LoadedMessages) => loaded.messages.map((m) => m.id);
const pending = message(999, { id: 'pending:1', pending: true });

beforeEach(() => {
  forgetPendingSends();
  db.rows = Array.from({ length: 250 }, (_, n) => row(n));
  db.requests = [];
  db.fail = false;
  db.threadFound = true;
  db.rpc = [];
});

describe('laying the newest page over what is loaded', () => {
  it('keeps older messages it reaches back to, and bubbles still sending', () => {
    const current = { messages: [...range(0, 9), pending], earlier: true };
    const next = mergeNewest(current, range(5, 12), true);
    expect(ids(next)).toEqual([...ids({ messages: range(0, 12), earlier: true }), 'pending:1']);
    expect(next.earlier).toBe(true);
  });

  it('drops a message that is gone from the page, such as a blocked member’s', () => {
    const page = range(5, 12).filter((m) => m.id !== 'm0007');
    expect(ids(mergeNewest({ messages: range(0, 9), earlier: false }, page, true))).not.toContain(
      'm0007',
    );
  });

  it('starts again from the page when there is a gap since the last read', () => {
    const next = mergeNewest({ messages: range(0, 4), earlier: false }, range(10, 12), true);
    expect(ids(next)).toEqual(ids({ messages: range(10, 12), earlier: true }));
    expect(next.earlier).toBe(true);
  });

  it('is the whole conversation when nothing lies before the page', () => {
    const next = mergeNewest({ messages: range(0, 4), earlier: true }, range(2, 6), false);
    expect(ids(next)).toEqual(ids({ messages: range(2, 6), earlier: false }));
    expect(next.earlier).toBe(false);
  });
});

describe('earlier messages and single changes', () => {
  it('puts earlier messages in front, once', () => {
    const next = mergeEarlier(
      { messages: range(5, 9), earlier: true },
      range(2, 5),
      false,
      'm0005',
    );
    expect(ids(next)).toEqual(ids({ messages: range(2, 9), earlier: false }));
  });

  it('leaves the list alone if it no longer starts where they were read from', () => {
    const current = { messages: range(6, 9), earlier: true };
    expect(mergeEarlier(current, range(2, 4), false, 'm0005')).toBe(current);
  });

  it('replaces an edited message in place and adds a new one in order', () => {
    const current = { messages: [...range(0, 3), pending], earlier: false };
    const edited = upsertMessage(current, message(2, { body: 'Changed.' }));
    expect(edited.messages[2]?.body).toBe('Changed.');
    const added = upsertMessage(current, message(4));
    expect(ids(added)).toEqual(['m0000', 'm0001', 'm0002', 'm0003', 'm0004', 'pending:1']);
  });

  it('leaves a message older than the loaded run for Show earlier', () => {
    const current = { messages: range(5, 9), earlier: true };
    expect(upsertMessage(current, message(1))).toBe(current);
    expect(dropMessage(current, 'm0007').messages).toHaveLength(4);
  });

  it('reads strictly before a message, ties broken by id', () => {
    expect(beforeFilter({ createdAt: '2026-01-01T00:00:00+00:00', id: 'abc' })).toBe(
      'created_at.lt."2026-01-01T00:00:00+00:00",and(created_at.eq."2026-01-01T00:00:00+00:00",id.lt.abc)',
    );
  });
});

const opened = async () => {
  const hook = renderHook(() => useThreadMessages('t1'));
  await waitFor(() => {
    expect(hook.result.current.loading).toBe(false);
  });
  return hook;
};

describe('a long conversation', () => {
  it('releases a stuck send after 40 seconds and reconciles with a read only', async () => {
    const { result, unmount } = await opened();
    vi.useFakeTimers();
    try {
      db.insert.mockReset().mockReturnValueOnce(new Promise(() => undefined));
      db.removeFiles.mockClear();
      await act(async () => {
        const sending = result.current.send('Hello', ['thread/photo']);
        await vi.waitFor(() => {
          expect(db.insert).toHaveBeenCalledTimes(1);
        });
        await vi.advanceTimersByTimeAsync(40_000);
        expect(await sending).toContain('confirm delivery');
      });
      expect(result.current.messages.some((m) => m.pending)).toBe(false);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5000);
      });
      expect(db.requests).toHaveLength(2);
      expect(db.insert).toHaveBeenCalledTimes(1);
      expect(db.removeFiles).not.toHaveBeenCalled();
    } finally {
      unmount();
      vi.useRealTimers();
    }
  });

  it.each([0, 408, 503, 'thrown', 403])(
    'clears the pending bubble after %s and only deletes photos on refusal',
    async (status) => {
      db.insert.mockReset();
      db.removeFiles.mockClear();
      if (status === 'thrown') db.insert.mockRejectedValue(new Error('Lost response'));
      else
        db.insert.mockResolvedValue({
          data: null,
          status,
          error: { message: 'failed', code: status === 403 ? '42501' : '' },
        });
      const { result } = await opened();
      await act(async () => {
        const problem = await result.current.send('Hello', ['thread/photo']);
        expect(problem).toBeTruthy();
        if (status !== 403) expect(problem).toContain('confirm delivery');
      });
      expect(result.current.messages.some((m) => m.pending)).toBe(false);
      expect(db.insert).toHaveBeenCalledTimes(status === 403 ? 1 : 3);
      expect(db.removeFiles).toHaveBeenCalledTimes(status === 403 ? 1 : 0);
    },
  );

  it('preserves uploaded photos after an uncertain send and refused manual retry', async () => {
    db.insert.mockReset().mockResolvedValue({
      data: null,
      status: 400,
      error: { code: '55P03', message: 'Still saving' },
    });
    db.removeFiles.mockClear();
    const { result } = await opened();
    await act(async () => {
      expect(await result.current.send('Hello', ['thread/photo'])).toContain('confirm delivery');
      db.insert.mockResolvedValue({
        data: null,
        status: 403,
        error: { code: '42501', message: 'Denied' },
      });
      expect(await result.current.send('Hello', ['thread/photo'])).toContain('confirm delivery');
    });
    expect(db.insert).toHaveBeenCalledTimes(4);
    expect(db.removeFiles).not.toHaveBeenCalled();
  });

  it('retires the upload paths after a changed replay without deleting the original files', async () => {
    db.insert
      .mockReset()
      .mockResolvedValue({ data: null, status: 400, error: { code: '22023', message: 'Changed' } });
    db.removeFiles.mockClear();
    const { result } = await opened();
    await act(async () => {
      expect(await result.current.send('Hello', ['thread/photo'])).toContain(
        'create a new message',
      );
    });
    expect(db.insert).toHaveBeenCalledTimes(1);
    expect(db.removeFiles).not.toHaveBeenCalled();
  });

  it('reports a failed send after bounded database cancellation retries', async () => {
    db.insert.mockReset().mockResolvedValue({
      data: null,
      status: 500,
      error: { code: '57014', message: 'canceling statement due to statement timeout' },
    });
    db.removeFiles.mockClear();
    const { result } = await opened();
    await act(async () => {
      expect(await result.current.send('Hello', ['thread/photo'])).toContain('wasn’t sent');
    });
    expect(db.insert).toHaveBeenCalledTimes(3);
    expect(db.removeFiles).toHaveBeenCalledTimes(1);
  });

  it('opens with one read of the newest page, and the thread without the list of conversations', async () => {
    const { result } = await opened();
    expect(db.requests).toEqual(['']);
    expect(db.rpc).not.toContain('chat_my_threads');
    expect(result.current.messages).toHaveLength(FIRST_PAGE);
    expect(result.current.messages.at(-1)?.id).toBe('m0249');
    expect(result.current.hasEarlier).toBe(true);
    expect(result.current.thread?.memberCount).toBe(3);
    expect(result.current.roster?.size).toBe(3);
  });

  it('shows earlier messages a page at a time, until there are none', async () => {
    const { result } = await opened();
    await act(() => result.current.loadEarlier());
    expect(result.current.messages).toHaveLength(140);
    expect(result.current.messages[0]?.id).toBe('m0110');
    expect(result.current.hasEarlier).toBe(true);
    await act(() => result.current.loadEarlier());
    expect(result.current.messages).toHaveLength(240);
    expect(result.current.hasEarlier).toBe(true);
    await act(() => result.current.loadEarlier());
    expect(result.current.messages).toHaveLength(250);
    expect(result.current.messages[0]?.id).toBe('m0000');
    expect(result.current.hasEarlier).toBe(false);
    expect(new Set(result.current.messages.map((m) => m.id)).size).toBe(250);
  });

  it('pages through messages that share one timestamp', async () => {
    db.rows = Array.from({ length: 150 }, (_, n) => row(n, { created_at: at(0) }));
    const { result } = await opened();
    await act(() => result.current.loadEarlier());
    expect(result.current.messages).toHaveLength(140);
    await act(() => result.current.loadEarlier());
    expect(result.current.messages).toHaveLength(150);
    expect(result.current.hasEarlier).toBe(false);
  });

  it('fetches only the message that changed, and adds or updates it', async () => {
    const { result } = await opened();
    db.requests = [];
    db.rows.push(row(250));
    act(() => {
      result.current.changed({ id: 'm0250' });
    });
    await waitFor(() => {
      expect(result.current.messages.at(-1)?.id).toBe('m0250');
    });
    const target = db.rows.find((r) => r.id === 'm0220');
    if (target) target.body = 'Edited.';
    act(() => {
      result.current.changed({ id: 'm0220' });
    });
    await waitFor(() => {
      expect(result.current.messages.find((m) => m.id === 'm0220')?.body).toBe('Edited.');
    });
    expect(db.requests).toEqual(['id=m0250', 'id=m0220']);
    expect(result.current.messages).toHaveLength(FIRST_PAGE + 1);
    // A frame that carries the row (20261213000000) is applied with no read.
    act(() => {
      result.current.changed(row(251));
      result.current.changed(row(230, { body: 'Edited live.', edited_at: at(300) }));
    });
    expect(result.current.messages.at(-1)?.id).toBe('m0251');
    expect(result.current.messages.find((m) => m.id === 'm0230')?.body).toBe('Edited live.');
    expect(db.requests).toEqual(['id=m0250', 'id=m0220']);
  });

  it('coming back reads only what was written, edited or removed while away', async () => {
    const { result } = await opened();
    db.requests = [];
    db.rpc = [];
    const edited = db.rows.find((r) => r.id === 'm0230');
    const removed = db.rows.find((r) => r.id === 'm0240');
    if (!edited || !removed) throw new Error('missing rows');
    Object.assign(edited, { body: 'Edited while away.', edited_at: at(400) });
    Object.assign(removed, { body: '', removed_at: at(401) });
    db.rows.push(row(250));
    act(() => {
      result.current.returned();
    });
    await waitFor(() => {
      expect(result.current.messages.at(-1)?.id).toBe('m0250');
    });
    expect(result.current.messages.find((m) => m.id === 'm0230')?.body).toBe('Edited while away.');
    expect(result.current.messages.find((m) => m.id === 'm0240')?.removedAt).toBe(at(401));
    // One bounded read, with ten seconds of overlap for late commits.
    expect(db.requests).toEqual([`from=${at(210)} since=${at(239)}`]);
    expect(db.rpc).not.toContain('chat_my_threads');
    expect(result.current.messages).toHaveLength(FIRST_PAGE + 1);
  });

  it('takes a message out when the reader can no longer read it', async () => {
    const { result } = await opened();
    db.rows = db.rows.filter((r) => r.id !== 'm0240');
    act(() => {
      result.current.changed({ id: 'm0240' });
    });
    await waitFor(() => {
      expect(result.current.messages.some((m) => m.id === 'm0240')).toBe(false);
    });
  });

  it('reads back to a linked message older than the newest page', async () => {
    const { result } = await opened();
    let found = false;
    await act(async () => {
      found = await result.current.reveal('m0010');
    });
    expect(found).toBe(true);
    expect(result.current.messages[0]?.id).toBe('m0010');
    expect(result.current.messages).toHaveLength(240);
    await act(async () => {
      found = await result.current.reveal('nowhere');
    });
    expect(found).toBe(false);
  });

  it('waits for a return’s catch-up before asking for a linked message on its own', async () => {
    const { result } = await opened();
    db.rows.push(row(300));
    db.requests = [];
    let found = Promise.resolve(false);
    act(() => {
      result.current.returned();
      found = result.current.reveal('m0300');
    });
    await waitFor(() => {
      expect(result.current.messages.at(-1)?.id).toBe('m0300');
    });
    await act(async () => {
      expect(await found).toBe(true);
    });
    // The catch-up alone: no read of that one message beside it.
    expect(db.requests).toHaveLength(1);
    expect(db.requests).not.toContain('id=m0300');
  });

  it('keeps the conversation when a later read fails, and says so', async () => {
    const { result } = await opened();
    db.fail = true;
    await act(async () => {
      result.current.reload();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(result.current.stale).toBeTruthy();
    });
    expect(result.current.error).toBeNull();
    expect(result.current.thread).not.toBeNull();
    expect(result.current.messages).toHaveLength(FIRST_PAGE);
    db.fail = false;
    act(() => {
      result.current.reload();
    });
    await waitFor(() => {
      expect(result.current.stale).toBeNull();
    });
  });

  it('re-reads once, later, when live fetches fail, not once per message', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    const { result } = await opened();
    db.requests = [];
    db.fail = true;
    act(() => {
      for (const id of ['m0250', 'm0251', 'm0252', 'm0253']) result.current.changed({ id });
    });
    await waitFor(() => {
      expect(db.requests).toHaveLength(4);
    });
    expect(db.requests.filter((r) => r === '')).toEqual([]);
    db.fail = false;
    db.rows.push(row(250), row(251), row(252), row(253));
    await waitFor(
      () => {
        expect(result.current.messages.at(-1)?.id).toBe('m0253');
      },
      { timeout: 3000 },
    );
    expect(db.requests.filter((r) => r === '')).toEqual(['']);
    random.mockRestore();
  });

  it('shows the error when the first read fails', async () => {
    db.fail = true;
    const { result } = await opened();
    expect(result.current.error).toBeTruthy();
    expect(result.current.thread).toBeNull();
  });
});
