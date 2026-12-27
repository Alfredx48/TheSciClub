import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  logContent,
  logError,
  logPage,
  logRequest,
  resetVisitLog,
  sendVisitLog,
  startVisitLog,
} from '@/lib/visit-log';

const send = vi.fn((_to: string, _how: RequestInit) => Promise.resolve(new Response()));
const sent = () => send.mock.calls.map(([, how]) => JSON.parse(how.body as string) as Sent);
interface Sent {
  pages: { page: string; by: string; requests: unknown[]; content: unknown[] }[];
  errors: { ago: number; said: string; before: unknown[] }[];
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', send);
});
afterEach(() => {
  resetVisitLog();
  localStorage.clear();
  send.mockClear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the club’s speed and error log', () => {
  it('puts each request with the page it was sent on, and sends each page once', () => {
    startVisitLog('https://log.test');
    const t = performance.now();
    logPage('/home', t, true);
    const slow = logRequest('rpc:home_feed', t + 5);
    vi.advanceTimersByTime(100);
    const tap = performance.now();
    // The next page's first request goes out before the page itself is reported.
    const next = logRequest('rpc:events_list', tap + 1);
    logPage('/events', tap, false);
    vi.advanceTimersByTime(50);
    slow(200);
    next(500);
    logContent(performance.now());
    sendVisitLog();
    sendVisitLog();
    expect(sent()).toHaveLength(1);
    expect(sent()[0]?.pages).toMatchObject([
      { page: '/home', by: 'app opened', requests: [['rpc:home_feed', 5, 150, 200]] },
      {
        page: '/events',
        by: 'from /home',
        requests: [['rpc:events_list', 1, 50, 500]],
        content: [['page', 50, 'saved']],
      },
    ]);
  });

  it('keeps an error on the device until there is a connection', async () => {
    startVisitLog('https://log.test');
    logPage('/chat', performance.now(), true);
    send.mockRejectedValueOnce(new TypeError('Load failed'));
    logError('shown', 'Not sent.', 'send', '/chat/t/:id');
    await vi.advanceTimersByTimeAsync(3000);
    expect(localStorage).toHaveLength(1);
    resetVisitLog();
    startVisitLog('https://log.test');
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent()[1]?.errors).toMatchObject([{ said: 'Not sent.', ago: 6000 }]);
    expect(localStorage).toHaveLength(0);
  });
});

it.each([400, 413, 429, 503])(
  'retries only errors after a mixed upload returns %i',
  async (status) => {
    startVisitLog('https://log.test');
    logPage('/home', performance.now(), true);
    logError('shown', 'Not saved.', 'save', '/home');
    send.mockResolvedValueOnce(new Response(null, { status }));
    sendVisitLog();
    await vi.advanceTimersByTimeAsync(1);
    resetVisitLog();
    startVisitLog('https://log.test');
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent()[1]).toMatchObject({ pages: [], errors: [{ said: 'Not saved.' }] });
  },
);

it('keeps the newest twenty reports until acknowledged, even across a reload', async () => {
  startVisitLog('https://log.test');
  for (let i = 0; i < 21; i++) logError('shown', `Error ${i}`, 'save', '/home');
  send.mockImplementationOnce(() => new Promise<Response>(() => undefined));
  sendVisitLog();
  expect(sent()[0]?.errors).toHaveLength(20);
  resetVisitLog();
  startVisitLog('https://log.test');
  resetVisitLog();
  startVisitLog('https://log.test');
  await vi.advanceTimersByTimeAsync(3000);
  expect(sent()[1]?.errors.at(-1)?.said).toBe('Error 20');
  expect(localStorage).toHaveLength(0);
});
