import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it.each([403, 404, 500])(
  'stops before reading logs when the secret check returns %i',
  async (status) => {
    const serve = vi.fn<(handler: (request: Request) => Promise<Response>) => void>();
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status }));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('Deno', {
      env: {
        get: (key: string) => (key === 'SUPABASE_URL' ? 'https://example.invalid' : 'fixture'),
      },
      serve,
    });
    await import('./index');
    const handler = serve.mock.calls[0]?.[0];
    if (!handler) throw new Error('No request handler registered');
    const response = await handler(
      new Request('https://example.invalid', {
        method: 'POST',
        headers: { 'x-request-logs-secret': 'unverified' },
      }),
    );
    expect(response.status).toBe(status === 403 ? 401 : 503);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toContain('/rpc/request_logs_copied_through');
  },
);

it('checks the secret before reading a bounded window', async () => {
  const serve = vi.fn<(handler: (request: Request) => Promise<Response>) => void>();
  const through = new Date(Date.now() - 30 * 60_000);
  const from = new Date(through.getTime() - 5 * 60_000).toISOString();
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(through.toISOString()))
    .mockResolvedValueOnce(
      Response.json({
        result: [
          {
            minute: '2026-12-21 10:20:00',
            requests: Array.from({ length: 1200 }, (_, i) => [`${i}`, '2026-12-21 10:20:07']),
          },
        ],
      }),
    )
    .mockImplementation(() => Promise.resolve(Response.json(600)));
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('Deno', {
    env: { get: (key: string) => (key === 'SUPABASE_URL' ? 'https://example.invalid' : 'fixture') },
    serve,
  });
  await import('./index');
  const handler = serve.mock.calls[0]?.[0];
  if (!handler) throw new Error('No request handler registered');
  const url = 'https://example.invalid';
  expect((await handler(new Request(url, { method: 'POST' }))).status).toBe(401);
  expect(fetch).not.toHaveBeenCalled();
  const response = await handler(
    new Request(url, {
      method: 'POST',
      headers: { 'x-request-logs-secret': 'verified' },
    }),
  );
  expect(response.status).toBe(200);
  expect(fetch.mock.calls[0]?.[0]).toContain('/rpc/request_logs_copied_through');
  const asked = new URL(String(fetch.mock.calls[1]?.[0])).searchParams;
  expect(asked.get('iso_timestamp_start')).toBe(from);
  // In the search too, or Supabase scans far past the window (2026-12-21).
  expect(asked.get('sql')).toContain(`timestamp >= parseDateTime64BestEffort('${from}', 6)`);
  expect(await response.json()).toMatchObject({ from, read: 1200, added: 1200 });
  // One search however many requests there are: each would scan the hours again (20261221030000).
  const asks = fetch.mock.calls.map(([url]) => String(url));
  expect(asks.filter((url) => url.includes('/endpoints/logs'))).toHaveLength(1);
  expect(asks.filter((url) => url.includes('/rpc/store_request_logs'))).toHaveLength(2);
});
