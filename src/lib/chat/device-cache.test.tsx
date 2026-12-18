import { act, renderHook } from '@testing-library/react';
import { IDBDatabase, IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pagedDatabase } from '@/test/paged-database';

/**
 * Conversations kept on the device (lib/chat/device-cache.ts): drawn at once
 * on opening, then only what changed is read, and nothing kept outlives the
 * member's right to see it.
 */

const state = vi.hoisted(
  (): {
    tables: Record<string, Record<string, unknown>[]>;
    sent: { name: string; rows: number }[];
    /** Each table read as it starts. */
    started: string[];
    /** Called as each read starts (a table's or a function's). */
    onStart: ((table: string) => void) | null;
    delay: number;
    member: boolean;
    hidden: Set<string>;
  } => ({
    tables: {},
    sent: [],
    started: [],
    onStart: null,
    // Still in the conversation (chat_open_thread answers it).
    delay: 80,
    member: true,
    // Authors hidden from the reader by a block, either way (the read rule).
    hidden: new Set(),
  }),
);
// IndexedDB's fake answers on the real event loop, not the faked timers.
const realImmediate = (globalThis as unknown as { setImmediate: (run: () => void) => void })
  .setImmediate;
const turn = () =>
  new Promise<void>((resolve) => {
    realImmediate(resolve);
  });
// Each answer takes a moment, as over the network.
const later = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, state.delay);
  });

vi.mock('@/lib/account', () => ({ useAccount: () => ({ status: 'member', userId: 'me' }) }));
vi.mock('@/lib/supabase', () => ({
  getSupabase: () => {
    const visible = (state.tables.chat_messages ?? []).filter(
      (row) => !state.hidden.has(String(row.author_id)),
    );
    const db = pagedDatabase({ ...state.tables, chat_messages: visible });
    return {
      // Deleting a conversation empties its photograph folder first.
      storage: {
        from: () => ({
          list: () => Promise.resolve({ data: [], error: null }),
          remove: () => Promise.resolve({ data: [], error: null }),
        }),
      },
      from: (table: string) => {
        const query = db.from(table);
        const { then } = query;
        query.then = (resolve) => {
          state.started.push(table);
          state.onStart?.(table);
          return later().then(() =>
            then((result) => {
              state.sent.push({ name: table, rows: result.data.length });
              return resolve(result);
            }),
          );
        };
        return query;
      },
      rpc: (name: string, args?: Record<string, unknown>) => {
        state.onStart?.(name);
        const newest = state.tables.chat_messages?.at(-1);
        const data =
          name === 'chat_open_thread'
            ? {
                thread: state.member
                  ? {
                      id: 'thread',
                      kind: 'direct',
                      created_at: at(0),
                      last_message_at: at(0),
                      // Read positions: never kept on the device.
                      chat_thread_members: [
                        { member_id: 'me', last_read_at: at(0) },
                        { member_id: 'other', last_read_at: at(1) },
                      ],
                    }
                  : null,
                read_through:
                  args?.p_mark && newest && state.member
                    ? { id: newest.id, created_at: newest.created_at }
                    : null,
                badges: null,
              }
            : null;
        const answer = () =>
          later().then(() => {
            state.sent.push({ name, rows: 1 });
            return { data, error: null };
          });
        return {
          abortSignal: answer,
          then: (resolve: (value: unknown) => unknown, reject?: (e: unknown) => unknown) =>
            answer().then(resolve, reject),
        };
      },
    };
  },
}));

const {
  keptConversations,
  keptDrawEpoch,
  keptForTest,
  memberConfirmed,
  openConversationCache,
  resetKeptDrawingForTest,
  setKeptConversationsForTest,
} = await import('@/lib/chat/device-cache');
const { unblockMember } = await import('@/lib/blocks');
const { deleteConversation } = await import('@/routes/chat/delete-conversation-api');
const { useReactions } = await import('@/lib/chat/reactions');
const { FIRST_PAGE, KEPT_WAIT_MS, useThreadMessages } = await import('@/lib/chat/threads');

// A minute apart, as in most conversations.
function at(minute: number) {
  return new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
}

// A made-up byline, with the injury fields chat_authors gives beside it.
function byline(id: string) {
  return {
    id,
    display_name: `Made-up ${id}`,
    username: id,
    photo_path: null,
    photo_alt: null,
    avatar_color: null,
    level_range: 'C5-C8',
    exact_level: 'C6',
    injury_type: 'incomplete',
    condition_name: 'A made-up condition',
    injury_stage: 'chronic',
    injury_band: 2,
    is_admin: false,
    has_profile: true,
  };
}

function row(n: number, author = n % 2 ? 'other' : 'me') {
  return {
    id: `row-${String(n).padStart(4, '0')}`,
    created_at: at(n),
    thread_id: 'thread',
    body: `Message ${n}`,
    author_id: author,
    // Embedded, as MESSAGE_SELECT brings it.
    author: byline(author),
    attachments: [],
    removed_at: null,
    removed_by_admin: false,
    edited_at: null,
    notice: null,
    link_preview: null,
    // Embedded, as MESSAGE_SELECT brings them.
    chat_message_reactions: [],
  };
}

// As thread-page.tsx wires a conversation: its reactions beside it.
function useConversation() {
  const messages = useThreadMessages('thread');
  useReactions('message', messages.keptOnly ? [] : messages.messages.map((m) => m.id), 'me', {
    within: 'thread',
    known: messages.reactions,
  });
  return messages;
}

// In small steps, so React draws between answers, and IndexedDB answers.
async function wait(ms: number) {
  for (let left = ms; left > 0; left -= 20) {
    await act(async () => {
      await turn();
      await vi.advanceTimersByTimeAsync(Math.min(20, left));
      await turn();
    });
  }
}

let store = openConversationCache({ idb: new IDBFactory() });

async function settled() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await store.idle();
      await turn();
    });
  }
}

// Opened, read, and left: kept on the device.
async function openAndLeave() {
  const opened = renderHook(useConversation);
  await wait(3000);
  opened.unmount();
  await settled();
  await wait(60_000);
}

function tally() {
  const counts: Record<string, number> = {};
  for (const { name } of state.sent) counts[name] = (counts[name] ?? 0) + 1;
  return counts;
}
const messageRows = () =>
  state.sent.filter((s) => s.name === 'chat_messages').reduce((sum, s) => sum + s.rows, 0);

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  store = openConversationCache({ idb: new IDBFactory() });
  setKeptConversationsForTest(store);
  resetKeptDrawingForTest();
  state.delay = 80;
  state.member = true;
  state.hidden = new Set();
  state.sent = [];
  state.started = [];
  state.onStart = null;
  state.tables = {
    chat_messages: Array.from({ length: 60 }, (_, n) => row(n)),
    chat_message_reactions: [],
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  store.close();
  setKeptConversationsForTest(null);
});

describe('a conversation kept on the device', () => {
  it('draws at once on opening again, and reads only what changed', async () => {
    // First opening: nothing kept, the newest page.
    const first = renderHook(useConversation);
    await wait(40);
    expect(first.result.current.messages).toHaveLength(0);
    await wait(3000);
    expect(first.result.current.messages).toHaveLength(FIRST_PAGE);
    const before = { requests: tally(), rows: messageRows() };
    first.unmount();
    await settled();
    await wait(60_000);

    // A minute later, nothing new.
    state.sent = [];
    state.started = [];
    const again = renderHook(useConversation);
    // Drawn before the network has answered anything (each answer takes 80 ms).
    await wait(40);
    expect(state.sent).toEqual([]);
    expect(again.result.current.messages).toHaveLength(FIRST_PAGE);
    expect(again.result.current.loading).toBe(false);
    // The header only: no roster, so no read mark or typing goes phone to
    // phone (thread-page.tsx) before the conversation's own read says who is
    // in it now; and nothing is read for the unchecked copy.
    expect(again.result.current.thread?.otherMemberId).toBe('other');
    expect(again.result.current.roster).toBeNull();
    expect(again.result.current.keptOnly).toBe(true);
    // No reactions asked for while it is unchecked.
    for (let step = 0; step < 50 && again.result.current.keptOnly; step += 1) {
      expect(state.started).not.toContain('chat_message_reactions');
      await wait(20);
    }
    expect(again.result.current.keptOnly).toBe(false);
    await wait(3000);
    expect(again.result.current.keptOnly).toBe(false);
    expect(again.result.current.roster?.get('other')).toBe(at(1));
    expect(again.result.current.messages).toHaveLength(FIRST_PAGE);
    expect(again.result.current.thread?.id).toBe('thread');
    const after = { requests: tally(), rows: messageRows() };

    // Before: the thread and the newest page, 41 rows with their reactions.
    expect(before).toEqual({ requests: { chat_open_thread: 1, chat_messages: 1 }, rows: 41 });
    // After: the thread, and what changed (nothing) with one kept message of
    // the other author's to prove they are still not hidden; the kept
    // messages' reactions, which the device does not keep, read on their own.
    expect(after).toEqual({
      requests: { chat_open_thread: 1, chat_messages: 1, chat_message_reactions: 1 },
      rows: 1,
    });
  });

  it('falls back within one deadline if the device never answers and does not save without a token', async () => {
    const stalled = vi.spyOn(store, 'open').mockImplementation(() => new Promise(() => {}));
    const token = vi.spyOn(store, 'token');
    try {
      const opened = renderHook(useConversation);
      await wait(KEPT_WAIT_MS + 20);
      expect(state.started).toContain('chat_messages');
      expect(token).not.toHaveBeenCalled();
      await wait(3000);
      expect(opened.result.current.messages).toHaveLength(FIRST_PAGE);
      opened.unmount();
      await settled();
      expect(await store.read('me', 'thread')).toBeUndefined();
    } finally {
      stalled.mockRestore();
      token.mockRestore();
    }
  });

  it('opens a saved page and its write token in a single read-only transaction', async () => {
    await openAndLeave();
    const transactions = vi.spyOn(IDBDatabase.prototype, 'transaction');
    try {
      const again = renderHook(useConversation);
      await wait(40);
      expect(again.result.current.keptOnly).toBe(true);
      expect(transactions.mock.calls.map(([, mode]) => mode ?? 'readonly')).toEqual(['readonly']);
      again.unmount();
    } finally {
      transactions.mockRestore();
    }
  });

  it('repairs an earlier missed edit even when a newer live message has arrived', async () => {
    const open = renderHook(useConversation);
    await wait(3000);
    Object.assign(state.tables.chat_messages?.[30] ?? {}, {
      body: 'Missed edit',
      edited_at: at(60),
    });
    state.tables.chat_messages?.push(row(62));
    act(() => {
      open.result.current.changed(row(62), 'INSERT');
    });
    act(() => {
      open.result.current.returned();
    });
    await wait(3000);
    open.unmount();
    await settled();
    const saved = await store.read('me', 'thread');
    expect(saved?.from).toBe(at(62));
    expect(saved?.messages.find((m) => m.id === row(30).id)?.body).toBe('Missed edit');
  });

  it('reopens from the last complete return check after a busy conversation', async () => {
    const open = renderHook(useConversation);
    await wait(3000);
    for (let n = 60; n < 105; n++) state.tables.chat_messages?.push(row(n));
    act(() => {
      open.result.current.returned();
    });
    await wait(3000);
    expect(open.result.current.messages.at(-1)?.id).toBe('row-0104');
    open.unmount();
    await settled();
    expect((await store.read('me', 'thread'))?.from).toBe(at(104));
    state.tables.chat_messages?.push(row(105), row(106));
    state.sent = [];
    const again = renderHook(useConversation);
    await wait(3000);
    expect(again.result.current.messages.at(-1)?.id).toBe('row-0106');
    expect(tally().chat_messages).toBe(1);
    expect(messageRows()).toBeLessThanOrEqual(4);
    again.unmount();
  });

  it('hides unchecked words on a stalled read, then restores the verified page', async () => {
    await openAndLeave();
    state.delay = 4000;
    state.sent = [];
    const again = renderHook(useConversation);
    await wait(40);
    expect(again.result.current.keptOnly).toBe(true);
    await wait(3100);
    expect(again.result.current.messages).toHaveLength(0);
    expect(again.result.current.loading).toBe(true);
    // A live edit to the first row alone must not stand in for the whole page.
    act(() => {
      again.result.current.changed(
        {
          ...row(60 - FIRST_PAGE),
          body: 'Live edit',
          edited_at: at(100),
        },
        'UPDATE',
      );
    });
    // The author's newest message is also in the older probe response.
    act(() => {
      again.result.current.changed({ ...row(59), body: '', removed_at: at(101) }, 'UPDATE');
    });
    await wait(1200);
    expect(again.result.current.messages.at(-1)).toMatchObject({ body: '', removedAt: at(101) });
    expect(again.result.current.messages).toHaveLength(FIRST_PAGE);
    expect(again.result.current.messages[0]?.body).toBe('Live edit');
    expect(again.result.current.loading).toBe(false);
    expect(tally().chat_messages).toBe(1);
    again.unmount();
  });

  it('takes in an edit and a removal made while it was closed', async () => {
    await openAndLeave();
    const messages = state.tables.chat_messages ?? [];
    Object.assign(messages[50] ?? {}, { body: 'Edited while away.', edited_at: at(200) });
    Object.assign(messages[52] ?? {}, { body: '', removed_at: at(201), removed_by_admin: true });

    const { result } = renderHook(useConversation);
    await wait(40);
    // The kept copy first, as it was.
    expect(result.current.messages.find((m) => m.id === 'row-0050')?.body).toBe('Message 50');
    await wait(3000);
    const edited = result.current.messages.find((m) => m.id === 'row-0050');
    const removed = result.current.messages.find((m) => m.id === 'row-0052');
    expect(edited?.body).toBe('Edited while away.');
    expect(removed).toMatchObject({ body: '', removedByAdmin: true });
    expect(result.current.messages).toHaveLength(FIRST_PAGE);
    // And so it is kept now: the old words are not on the device any longer.
    await wait(3000);
    await settled();
    const kept = await store.read('me', 'thread');
    expect(kept?.messages.find((m) => m.id === 'row-0050')?.body).toBe('Edited while away.');
    expect(kept?.messages.find((m) => m.id === 'row-0052')?.body).toBe('');
  });

  it('is replaced by the newest page when more changed than one read brings', async () => {
    await openAndLeave();
    for (let n = 60; n < 60 + FIRST_PAGE + 5; n += 1) state.tables.chat_messages?.push(row(n));
    state.sent = [];

    const { result } = renderHook(useConversation);
    await wait(3000);
    const ids = result.current.messages.map((m) => m.id);
    // Only the newest page: nothing kept left with a hole after it.
    expect(ids).toHaveLength(FIRST_PAGE);
    expect(ids[0]).toBe('row-0065');
    expect(ids.at(-1)).toBe('row-0104');
    expect(result.current.hasEarlier).toBe(true);
    // What changed, then the newest page.
    expect(tally().chat_messages).toBe(2);
  });

  it('drops what a member blocked, or blocked by, while it was closed', async () => {
    await openAndLeave();
    // No block frame was heard: the app was closed.
    state.hidden = new Set(['other']);

    const { result } = renderHook(useConversation);
    await wait(3000);
    expect(result.current.messages.length).toBeGreaterThan(0);
    expect(result.current.messages.every((m) => m.authorId === 'me')).toBe(true);
    await wait(3000);
    await settled();
    const kept = await store.read('me', 'thread');
    expect(kept?.messages.some((m) => m.authorId === 'other')).toBe(false);
  });

  it('is taken off the screen and the device when the member is no longer in it', async () => {
    await openAndLeave();
    // Left, removed, or the conversation is gone.
    state.member = false;
    state.tables.chat_messages = [];

    const { result } = renderHook(useConversation);
    await wait(3000);
    expect(result.current.thread).toBeNull();
    expect(result.current.messages).toEqual([]);
    await settled();
    expect(await store.read('me', 'thread')).toBeUndefined();
  });

  it('is never read by another account signed in on the device, and is gone after', async () => {
    await store.write(keptForTest('me', 'thread'), store.token());
    expect((await store.read('me', 'thread'))?.messages).toHaveLength(1);
    // Another account on the same device.
    expect(await store.read('someone-else', 'thread')).toBeUndefined();
    // And the first account's is gone, not only hidden.
    expect(await store.read('me', 'thread')).toBeUndefined();
  });
  it('keeps no read positions, and no more of an author than a byline', async () => {
    await openAndLeave();
    const kept = await store.read('me', 'thread');
    expect(kept?.messages).toHaveLength(FIRST_PAGE);
    const text = JSON.stringify(kept);
    expect(text).not.toContain('last_read_at');
    expect(text).not.toContain('chat_thread_members');
    // The reads brought both authors with their injury fields: bylines kept, nothing more.
    expect(kept?.authors.map((a) => a.id).sort()).toEqual(['me', 'other']);
    for (const field of ['C5-C8', 'C6', 'incomplete', 'A made-up condition', 'chronic']) {
      expect(text).not.toContain(field);
    }
    for (const author of kept?.authors ?? []) {
      expect(Object.keys(author).sort()).toEqual([
        'avatar_color',
        'display_name',
        'id',
        'is_admin',
        'photo_alt',
        'photo_path',
        'username',
      ]);
    }
  });

  it("is replaced when a kept author's account was deleted meanwhile", async () => {
    await openAndLeave();
    // ON DELETE SET NULL: their messages lose their author, and no time moves.
    for (const message of state.tables.chat_messages ?? []) {
      if (message.author_id === 'other') Object.assign(message, { author_id: null, author: null });
    }

    const { result } = renderHook(useConversation);
    await wait(3000);
    expect(result.current.messages).toHaveLength(FIRST_PAGE);
    expect(result.current.messages.some((m) => m.authorId === 'other')).toBe(false);
    await wait(3000);
    await settled();
    const kept = await store.read('me', 'thread');
    expect(kept?.messages.some((m) => m.authorId === 'other')).toBe(false);
  });

  it('is taken off the screen before the second read when the check fails', async () => {
    await openAndLeave();
    state.hidden = new Set(['other']);
    state.sent = [];
    state.started = [];

    const { result } = renderHook(useConversation);
    await wait(40);
    expect(result.current.messages).toHaveLength(FIRST_PAGE);
    // Between the read that fails the check and the newest page: nothing kept shows.
    let between = 0;
    for (let step = 0; step < 20 && (tally().chat_messages ?? 0) < 2; step += 1) {
      await wait(20);
      if (tally().chat_messages === 1) {
        between += 1;
        expect(result.current.messages).toEqual([]);
        expect(result.current.loading).toBe(true);
      }
    }
    expect(between).toBeGreaterThan(0);
    await wait(3000);
    expect(result.current.messages.every((m) => m.authorId === 'me')).toBe(true);
    // No reactions read for the copy that failed: only after the newest page
    // (this opening's second read of messages, after the one that failed).
    const names = state.started;
    const check = names.indexOf('chat_messages');
    const page = names.indexOf('chat_messages', check + 1);
    expect(check).toBe(0);
    expect(page).toBeGreaterThan(check);
    expect(names.slice(0, page)).not.toContain('chat_message_reactions');
  });

  it('is not drawn offline, nor back from long away before the account is read again', async () => {
    await openAndLeave();
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const offline = renderHook(useConversation);
    await wait(40);
    expect(offline.result.current.messages).toEqual([]);
    offline.unmount();
    online.mockRestore();
    await settled();

    // Hidden for longer than the live channel stays open, then back; then
    // hidden a moment, which does not make the long time away forgotten. A
    // read of the account started before the last return does not count.
    // Measured on the monotonic clock: the wall clock set back changes nothing.
    let monotonic = 1_000_000;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => monotonic);
    const wall = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 3_600_000);
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    const away = (ms: number) => {
      visibility.mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      monotonic += ms;
      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
    };
    away(61_000);
    const before = keptDrawEpoch();
    away(1_000);
    wall.mockRestore();
    clock.mockRestore();
    memberConfirmed(before);
    const back = renderHook(useConversation);
    await wait(40);
    expect(back.result.current.messages).toEqual([]);
    back.unmount();
    await settled();

    // Once the account's own read, started since, says this is still an active member.
    memberConfirmed(keptDrawEpoch());
    const confirmed = renderHook(useConversation);
    await wait(40);
    expect(confirmed.result.current.messages).toHaveLength(FIRST_PAGE);
    confirmed.unmount();
  });

  it('leaves nothing kept once the conversation is deleted, nor once somebody is unblocked', async () => {
    // Deleted while on screen: the save the screen makes as it goes is refused.
    const open = renderHook(useConversation);
    await wait(3000);
    await settled();
    expect(await store.read('me', 'thread')).toBeDefined();
    const deleting = deleteConversation('thread');
    await wait(200);
    expect(await deleting).toEqual({ ok: true });
    open.unmount();
    await settled();
    expect(await store.read('me', 'thread')).toBeUndefined();

    // Their messages were not kept while blocked: the next opening reads them.
    await openAndLeave();
    expect(await store.read('me', 'thread')).toBeDefined();
    const unblocking = unblockMember('other');
    await wait(200);
    expect(await unblocking).toEqual({ ok: true, value: null });
    expect(await store.read('me', 'thread')).toBeUndefined();
  });

  it('refuses old data after a failed wipe and retries on reopening', async () => {
    const idb = new IDBFactory();
    const cache = openConversationCache({ idb, tabs: false });
    await cache.write(keptForTest('me', 'thread'), cache.token());
    expect(await cache.read('me', 'thread')).toBeDefined();
    const blocked = openConversationCache({
      idb: {
        open() {
          throw new Error('blocked');
        },
        deleteDatabase() {
          throw new Error('blocked');
        },
      } as unknown as IDBFactory,
      tabs: false,
    });
    await blocked.wipe();
    expect(await cache.read('me', 'thread')).toBeUndefined();
    expect(await cache.token()).toBeUndefined();
    const reopened = openConversationCache({ idb, tabs: false });
    await reopened.idle();
    expect(await reopened.token()).toBeDefined();
    expect(await reopened.read('me', 'thread')).toBeUndefined();
  });

  it('rejects a first save in flight for a thread missing from the list', async () => {
    const cache = openConversationCache({ idb: new IDBFactory(), tabs: false });
    const token = await cache.token();
    await cache.keepOnly(['other']);
    await cache.write(keptForTest('me', 'lost'), token);
    expect(await cache.read('me', 'lost')).toBeUndefined();
    await cache.write(keptForTest('me', 'other'), token);
    expect(await cache.read('me', 'other')).toBeDefined();
  });

  it("refuses another tab's save of what it read before this tab's wipe", async () => {
    const idb = new IDBFactory();
    const here = openConversationCache({ idb });
    // The other tab does not even hear this one: the store's own stamp refuses it.
    const there = openConversationCache({ idb, tabs: false });
    try {
      const before = there.token();
      // Generations, not times: the clock set back before the wipe lets nothing through.
      const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 3_600_000);
      await here.wipe();
      clock.mockRestore();
      await there.write(keptForTest('me', 'thread'), before);
      expect(await there.read('me', 'thread')).toBeUndefined();
      // A read started after the wipe is saved.
      await there.write(keptForTest('me', 'thread'), there.token());
      expect(await here.read('me', 'thread')).toBeDefined();
    } finally {
      here.close();
      there.close();
    }
  });

  it("refuses saving a read another tab's unheard wipe landed in while the token was read", async () => {
    const idb = new IDBFactory();
    // Another tab, its store already open, so its wipe lands at once.
    const here = openConversationCache({ idb });
    await here.read('me', 'thread');
    // This tab's store does not hear it, and has not read its generation yet.
    store.close();
    store = openConversationCache({ idb, tabs: false });
    setKeptConversationsForTest(store);
    try {
      // The wipe (a block, a sign-out) lands as the conversation's reads start.
      let wiping: Promise<void> | undefined;
      state.onStart = () => {
        wiping ??= here.wipe();
      };
      const open = renderHook(useConversation);
      await wait(3000);
      await wiping;
      open.unmount();
      await settled();
      expect(wiping).toBeDefined();
      expect(await here.read('me', 'thread')).toBeUndefined();
    } finally {
      here.close();
    }
  });

  it('refuses a save for a store deleted and made again since its token', async () => {
    const idb = new IDBFactory();
    const there = openConversationCache({ idb, tabs: false });
    // Another tab that cannot open the store deletes it whole.
    const here = openConversationCache({
      idb: {
        open: () => {
          throw new Error('Blocked');
        },
        deleteDatabase: (name: string) => idb.deleteDatabase(name),
      } as unknown as IDBFactory,
    });
    try {
      // A fresh store: generation 0, as the store made again will be.
      const before = await there.token();
      expect(before?.gen).toBe(0);
      await here.wipe();
      await there.write(keptForTest('me', 'thread'), before);
      expect(await there.read('me', 'thread')).toBeUndefined();
      // A token taken since is the new store's.
      await there.write(keptForTest('me', 'thread'), there.token());
      expect(await there.read('me', 'thread')).toBeDefined();
    } finally {
      here.close();
      there.close();
    }
  });

  it('shows a message that committed late and is older than the oldest shown, when nothing is before it', async () => {
    // A short conversation: nothing before its oldest message (no Show earlier).
    const second = (s: number) => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString();
    const late = (id: string, s: number) => ({ ...row(0), id, created_at: second(s), body: id });
    state.tables.chat_messages = [late('shown', 5)];
    const open = renderHook(useConversation);
    await wait(3000);
    expect(open.result.current.messages.map((m) => m.id)).toEqual(['shown']);
    expect(open.result.current.hasEarlier).toBe(false);
    // Its statement started before 'shown' was written, and committed after
    // the screen read: its created_at is older than anything on screen.
    state.tables.chat_messages = [late('slow', 1), late('shown', 5)];
    act(() => {
      open.result.current.returned();
    });
    await wait(12_000);
    expect(open.result.current.messages.map((m) => m.id)).toEqual(['slow', 'shown']);
    open.unmount();
    await settled();

    // And opening from the device: one older still, committed while it was closed.
    state.tables.chat_messages = [late('slower', 0), late('slow', 1), late('shown', 5)];
    const again = renderHook(useConversation);
    await wait(3000);
    expect(again.result.current.messages.map((m) => m.id)).toEqual(['slower', 'slow', 'shown']);
    again.unmount();
  });

  it("is replaced when an added member's account was deleted meanwhile", async () => {
    // Long before the kept point: only asked for by id.
    const added = {
      ...row(30, 'me'),
      id: 'added',
      notice: 'added',
      subject_id: 'newcomer',
      body: 'added Made-up newcomer',
    };
    state.tables.chat_messages?.splice(31, 0, added);
    await openAndLeave();
    // ON DELETE SET NULL, and the line written again without their name: no time moves.
    Object.assign(added, { subject_id: null, body: 'added a former member' });

    const { result } = renderHook(useConversation);
    await wait(3000);
    expect(result.current.messages.find((m) => m.id === 'added')?.body).toBe(
      'added a former member',
    );
    await wait(3000);
    await settled();
    const kept = await store.read('me', 'thread');
    expect(JSON.stringify(kept)).not.toContain('newcomer');
  });

  it('reads an entry that is not whole as nothing kept', async () => {
    const entry = { ...keptForTest('me', 'thread'), authors: [{ id: 7 }] };
    await store.write(entry as never, store.token());
    expect(await store.read('me', 'thread')).toBeUndefined();
    expect(keptConversations()).toBe(store);
  });
});
