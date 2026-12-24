import { afterEach, expect, it, vi } from 'vitest';
import type * as BadgesModule from '@/lib/badges';
import { forgetPaces, waitLeft } from '@/lib/read-pacing';

const held = vi.hoisted(() => [] as PromiseLike<unknown>[]);
vi.mock('@/lib/badges', async (importOriginal) => ({
  ...(await importOriginal<typeof BadgesModule>()),
  holdBadgesFor: (request: PromiseLike<unknown>) => {
    held.push(request);
    void request.then(() => undefined);
  },
}));

const { sendMessage } = await import('@/lib/chat/threads');
const { createTopic, sendPost } = await import('@/lib/chat/topics');
const { getSupabase } = await import('@/lib/supabase');

afterEach(() => {
  forgetPaces();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// The real client, so read pacing and the library's own retries are both in play.
it('starts writes immediately and retries only keyed messages while reads of the same tables are backing off', async () => {
  vi.useFakeTimers();
  vi.stubEnv('VITE_SUPABASE_URL', 'https://project.test');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon');
  const sent: string[] = [];
  vi.stubGlobal('fetch', (input: string | URL, init?: RequestInit) => {
    sent.push(`${init?.method ?? 'GET'} ${new URL(input).pathname}`);
    return Promise.resolve(new Response('{"message":"busy"}', { status: 503 }));
  });
  for (const table of ['chat_messages', 'chat_posts']) {
    await getSupabase().from(table).select('id');
    expect(waitLeft(`table:${table}`)).toBeGreaterThan(0);
  }
  expect(sent).toEqual(['GET /rest/v1/chat_messages', 'GET /rest/v1/chat_posts']);
  sent.length = 0;

  const results = Promise.all([
    sendMessage('thread', 'me', 'Hello'),
    sendPost('topic', 'me', 'Hello'),
    createTopic('room', 'Title', 'Hello'),
  ]);
  await vi.advanceTimersByTimeAsync(0);
  const writes = [
    'POST /rest/v1/rpc/chat_send_once',
    'POST /rest/v1/chat_posts',
    'POST /rest/v1/rpc/chat_create_topic',
  ];
  expect([...sent].sort()).toEqual([...writes].sort());
  await vi.advanceTimersByTimeAsync(3000);
  expect((await results).map((result) => result.ok)).toEqual([false, false, false]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(sent.slice(3)).toEqual([writes[0], writes[0]]);
  // Each one holds the badge recount back while it is out.
  expect(held).toHaveLength(writes.length);
});
