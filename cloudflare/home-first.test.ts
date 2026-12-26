// @vitest-environment node
import { expect, it, vi } from 'vitest';
import worker from './worker';

it('keeps the authenticated Home read private and scoped to this site', async () => {
  const env = {
    ASSETS: { fetch: vi.fn() },
    VITE_SUPABASE_URL: 'https://db.example',
    VITE_SUPABASE_ANON_KEY: 'key',
  };
  const ask = (headers: Record<string, string>) =>
    worker.fetch(
      new Request('https://site.example/rest/v1/rpc/home_first_cards?select=*', {
        method: 'POST',
        headers,
        body: '{"other":true}',
      }),
      env,
    );
  const upstream = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(
      new Response('{}', { headers: { 'cache-control': 'public', 'set-cookie': 'private' } }),
    );
  try {
    expect((await ask({ apikey: 'key' })).status).toBe(401);
    expect((await ask({ apikey: 'wrong', authorization: 'Bearer a' })).status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
    const response = await ask({ apikey: 'key', authorization: 'Bearer a', cookie: 'private' });
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.has('set-cookie')).toBe(false);
    expect(upstream).toHaveBeenCalledWith(
      new URL('https://db.example/rest/v1/rpc/home_first_cards'),
      expect.objectContaining({
        body: '{}',
        redirect: 'manual',
        headers: { authorization: 'Bearer a', apikey: 'key', 'content-type': 'application/json' },
      }),
    );
    upstream.mockResolvedValueOnce(Response.redirect('https://other.example/'));
    const redirected = await ask({ apikey: 'key', authorization: 'Bearer b' });
    expect(redirected.status).toBe(502);
    expect(redirected.headers.has('location')).toBe(false);
    upstream.mockResolvedValueOnce(new Response('{}', { status: 429 }));
    expect((await ask({ apikey: 'key', authorization: 'Bearer b' })).status).toBe(429);
  } finally {
    upstream.mockRestore();
  }
});
