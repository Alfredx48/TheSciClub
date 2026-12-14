import { act, renderHook } from '@testing-library/react';
import { useMemo } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pagedDatabase } from '@/test/paged-database';

// Every request a conversation or a topic sends when the member comes back
// after new messages or replies arrived while the page was hidden.
const state = vi.hoisted(() => {
  const tables: Record<string, Record<string, unknown>[]> = {};
  return { tables, sent: [] as string[] };
});
// Each answer takes a moment, as over the network.
const later = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 80);
  });
vi.mock('@/lib/account', () => ({ useAccount: () => ({ status: 'member', userId: 'me' }) }));
vi.mock('@/lib/supabase', () => ({
  getSupabase: () => {
    const db = pagedDatabase(state.tables);
    return {
      auth: {
        getSession: () =>
          Promise.resolve({ data: { session: { user: { id: 'me' } } }, error: null }),
      },
      realtime: {
        setAuth: () => Promise.resolve(),
      },
      from: (table: string) => {
        const query = db.from(table);
        const { then, maybeSingle } = query;
        query.then = (resolve) => {
          state.sent.push(table);
          return later().then(() => then(resolve));
        };
        query.maybeSingle = () => {
          state.sent.push(table);
          return later().then(maybeSingle);
        };
        return query;
      },
      channel: () => {
        const channel = { on: () => channel, subscribe: () => channel };
        return channel;
      },
      removeChannel: () => Promise.resolve('ok'),
      rpc: (name: string, args?: Record<string, unknown>) => {
        const newest = state.tables.chat_messages?.at(-1);
        const data =
          name === 'chat_open_thread'
            ? {
                thread: { id: 'thread', kind: 'direct', chat_thread_members: [] },
                read_through:
                  args?.p_mark && newest ? { id: newest.id, created_at: newest.created_at } : null,
                badges: args?.p_mark
                  ? { chat_unread: 0, unseen: 0, unseen_outside_chat: 0, icon_kinds: 0 }
                  : null,
              }
            : name === 'chat_my_threads'
              ? [{ id: 'thread', kind: 'direct' }]
              : name === 'chat_topic_open'
                ? [
                    {
                      id: 'topic',
                      room_id: 'room',
                      author_id: 'other',
                      view_count: 1,
                      my_last_read_at: null,
                      viewed_by_me: false,
                      numbers: Object.fromEntries(
                        (state.tables.chat_posts ?? []).map((post) => [
                          String(post.id),
                          { score: 0, my_vote: 0, boost: null, views: 1, seen: false },
                        ]),
                      ),
                    },
                  ]
                : name === 'my_badge_counts'
                  ? [{ chat_unread: 0, unseen: 0, unseen_outside_chat: 0, icon_kinds: 0 }]
                  : null;
        const answer = () => {
          state.sent.push(name);
          return later().then(() => ({ data, error: null }));
        };
        return {
          abortSignal: answer,
          then: (resolve: (value: unknown) => unknown, reject?: (e: unknown) => unknown) =>
            answer().then(resolve, reject),
        };
      },
    };
  },
}));

const { resetBadgesForTest, useBadgeCounts, useBadgeRealtime } = await import('@/lib/badges');
const { usePostLikes } = await import('@/lib/chat/likes');
const { useReactions } = await import('@/lib/chat/reactions');
const { useRealtimeRows } = await import('@/lib/chat/realtime');
const { useThreadMessages } = await import('@/lib/chat/threads');
const { resetTopicReadMarks } = await import('@/lib/chat/topic-read-mark');
const { useTopicPosts, useTopicRealtime } = await import('@/lib/chat/topics');
const { usePostViews } = await import('@/lib/chat/views');

function row(n: number) {
  return {
    id: `row-${String(n).padStart(4, '0')}`,
    created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, n)).toISOString(),
    thread_id: 'thread',
    topic_id: 'topic',
    body: `Message ${n}`,
    author_id: 'other',
    attachments: [],
  };
}

// The tab bar's badges, as the app shell has them.
function useTabBar() {
  useBadgeCounts();
  useBadgeRealtime();
}

// As thread-page.tsx wires a conversation.
function useConversation() {
  useTabBar();
  const messages = useThreadMessages('thread');
  useReactions(
    'message',
    messages.messages.map((m) => m.id),
    'me',
    { within: 'thread', known: messages.reactions },
  );
  useRealtimeRows({
    table: 'chat_messages',
    filter: 'thread_id=eq.thread',
    onChange: messages.reload,
    onReturn: messages.returned,
    onRow: messages.changed,
  });
  return messages;
}

// As topic-page.tsx wires a topic: the hooks take what the topic's reads brought.
function useTopic() {
  useTabBar();
  const topic = useTopicPosts('room', 'topic');
  const ids = useMemo(() => topic.posts.map((p) => p.id), [topic.posts]);
  useReactions('post', ids, 'me', { within: 'topic', known: topic.extras?.reactions });
  const likes = usePostLikes(
    ids,
    undefined,
    topic.extras?.likers,
    topic.extras?.scores ?? undefined,
  );
  usePostViews(topic.extras?.views ? [] : ids, { afterVisit: true });
  useTopicRealtime('topic', topic, { reload: () => undefined }, likes);
  return topic;
}

// In small steps, so React draws between answers as a browser would.
async function wait(ms: number) {
  for (let left = ms; left > 0; left -= 20) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(Math.min(20, left));
    });
  }
}

async function hiddenWhile(arrive: () => void) {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await wait(1000);
  arrive();
  await vi.advanceTimersByTimeAsync(130_000);
  state.sent = [];
  visibility.mockReturnValue('visible');
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
  await wait(30_000);
  visibility.mockRestore();
}

function tally() {
  const counts: Record<string, number> = {};
  for (const name of state.sent) counts[name] = (counts[name] ?? 0) + 1;
  return counts;
}

beforeEach(() => {
  vi.useFakeTimers();
  resetBadgesForTest();
  resetTopicReadMarks();
  state.sent = [];
  const rows = Array.from({ length: 5 }, (_, n) => row(n));
  state.tables = {
    chat_messages: [...rows],
    chat_posts: [...rows],
    chat_topic_reads: [],
    chat_message_reactions: [],
    chat_post_reactions: [],
    chat_post_likes: [],
    chat_threads: [{ id: 'thread', kind: 'direct', chat_thread_members: [] }],
  };
});
afterEach(() => {
  vi.useRealTimers();
});

describe('back to a hidden conversation', () => {
  it('reads it once, and marks it and counts the badges in the same call', async () => {
    const { result } = renderHook(useConversation);
    await wait(10_000);
    expect(result.current.messages).toHaveLength(5);
    await hiddenWhile(() => {
      for (let n = 5; n < 26; n += 1) state.tables.chat_messages?.push(row(n));
    });
    expect(result.current.messages).toHaveLength(26);
    // chat_open_thread reads the thread, marks it and counts the badges after
    // the mark (20261215200000): no chat_viewing or my_badge_counts beside it.
    expect(tally()).toEqual({
      chat_open_thread: 1,
      chat_messages: 1,
      chat_message_reactions: 1,
    });
  });

  it('with nothing new, catches up once, with nothing beside it', async () => {
    renderHook(useConversation);
    await wait(10_000);
    await hiddenWhile(() => undefined);
    expect(tally()).toEqual({
      chat_open_thread: 1,
      chat_messages: 1,
      chat_message_reactions: 1,
    });
  });
});

describe('back to a hidden topic', () => {
  it('reads it once, marks it once, and each count once, after the mark', async () => {
    const { result } = renderHook(useTopic);
    await wait(10_000);
    expect(result.current.posts).toHaveLength(5);
    await hiddenWhile(() => {
      for (let n = 5; n < 8; n += 1) state.tables.chat_posts?.push(row(n));
    });
    expect(result.current.posts).toHaveLength(8);
    // Scores and view counts come with the topic (chat_topic_open), this
    // visit counted in, so nothing reads them after the mark. This database
    // embeds nothing in the posts, so reactions and likes read their own.
    expect(tally()).toEqual({
      chat_topic_open: 1,
      chat_posts: 1,
      chat_mark_topic_read_through: 1,
      chat_post_reactions: 1,
      chat_post_likes: 1,
      chat_watch_topic: 1,
      my_badge_counts: 1,
    });
    const mark = state.sent.indexOf('chat_mark_topic_read_through');
    expect(state.sent.indexOf('my_badge_counts')).toBeGreaterThan(mark);
  });

  it('with nothing new, catches up its reactions and likes once, with no mark', async () => {
    renderHook(useTopic);
    await wait(10_000);
    await hiddenWhile(() => undefined);
    expect(tally()).toEqual({
      chat_topic_open: 1,
      chat_posts: 1,
      chat_post_reactions: 1,
      chat_post_likes: 1,
      chat_watch_topic: 1,
      my_badge_counts: 1,
    });
  });
});
