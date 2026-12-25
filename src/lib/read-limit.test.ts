import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { describeThrown, NO_ANSWER_FAILURE } from '@/lib/describe-error';
import { limitReads, READ_WAIT_MS } from '@/lib/read-limit';

const REST = 'https://project.test/rest/v1';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** A server that never answers; a request ends only when it is called off. */
const silent = () =>
  vi.fn(
    (_: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'));
        });
      }),
  );

// A connection that died without a word left Peers and Events at Loading… for good.
it('ends a read that gets no answer, and never a write, a sign-in or an upload', async () => {
  const server = silent();
  const call = limitReads(server);
  const ended = vi.fn();
  const read = call(`${REST}/browse_members`).catch((e: unknown) => describeThrown(e));
  const post = { method: 'POST' };
  for (const url of [
    `${REST}/chat_messages`,
    `${REST}/rpc/chat_create_topic`,
    `${REST}/rpc/note_active_day`,
    'https://project.test/auth/v1/token?grant_type=refresh_token',
    'https://project.test/storage/v1/object/photos/a.jpg',
  ]) {
    void call(url, post).then(ended, ended);
  }
  await vi.advanceTimersByTimeAsync(READ_WAIT_MS - 1);
  expect(server.mock.calls[0]?.[1]?.signal?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await read).toBe(NO_ANSWER_FAILURE);
  await vi.advanceTimersByTimeAsync(10 * READ_WAIT_MS);
  expect(ended).not.toHaveBeenCalled();

  // The caller's own signal still ends its read, as a cancelled one.
  const caller = new AbortController();
  const left = call(`${REST}/events`, { signal: caller.signal }).catch((e: unknown) => e);
  caller.abort();
  expect(await left).toMatchObject({ name: 'AbortError' });
  expect(vi.getTimerCount()).toBe(0);

  // Put away for minutes, it has the whole wait again on its return.
  const resumed = vi.fn();
  const visibility = vi.spyOn(document, 'visibilityState', 'get');
  const turn = (state: DocumentVisibilityState) => {
    visibility.mockReturnValue(state);
    document.dispatchEvent(new Event('visibilitychange'));
  };
  call(`${REST}/events`).catch(resumed);
  await vi.advanceTimersByTimeAsync(READ_WAIT_MS - 1000);
  turn('hidden');
  await vi.advanceTimersByTimeAsync(300_000);
  turn('visible');
  await vi.advanceTimersByTimeAsync(READ_WAIT_MS - 1);
  expect(resumed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(resumed).toHaveBeenCalledTimes(1);
});
