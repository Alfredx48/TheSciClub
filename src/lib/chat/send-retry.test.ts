import { afterEach, expect, it, vi } from 'vitest';
import { retrySend } from './send-retry';

afterEach(() => {
  vi.useRealTimers();
});
it('reuses a token through pool exhaustion and a lost response', async () => {
  vi.useFakeTimers();
  const keys: string[] = [];
  const result = retrySend<{ status: number; error: { code: string } | null }>((key) => {
    keys.push(key);
    if (keys.length === 1) return Promise.resolve({ status: 504, error: { code: 'PGRST003' } });
    if (keys.length === 2) throw new TypeError('lost');
    return Promise.resolve({ status: 200, error: null });
  });
  await vi.runAllTimersAsync();
  expect((await result)?.status).toBe(200);
  expect(keys).toHaveLength(3);
  expect(new Set(keys).size).toBe(1);
});
it.each([401, 403, 429])('never retries %i', async (status) => {
  const run = vi.fn(() => Promise.resolve({ status, error: { code: 'denied' } }));
  await retrySend(run);
  expect(run).toHaveBeenCalledTimes(1);
});
it('keeps uncertainty after a late refusal', async () => {
  vi.useFakeTimers();
  let calls = 0;
  const result = retrySend(() =>
    Promise.resolve({
      status: ++calls === 1 ? 503 : 403,
      error: { code: 'failure' },
    }),
  );
  await vi.runAllTimersAsync();
  expect(await result).toBeNull();
});
it('preserves photos if a concurrent attempt could still commit', async () => {
  vi.useFakeTimers();
  let calls = 0;
  const result = retrySend(() =>
    Promise.resolve(
      ++calls === 1
        ? { status: 400, error: { code: '55P03' } }
        : { status: 403, error: { code: 'denied' } },
    ),
  );
  await vi.runAllTimersAsync();
  expect(await result).toBeNull();
  expect(calls).toBe(2);
});
