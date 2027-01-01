// @vitest-environment node
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { expect, it, vi } from 'vitest';
import worker from './trial-worker';

it('rechecks active admins on cache hits and keeps member credentials and private paths out of heatmaps', async () => {
  const { privateKey, publicKey } = await generateKeyPair('ES256');
  const issuer = 'https://example.supabase.co';
  const origin = 'https://tests.thesciclub.com';
  const env = {
    ASSETS: { fetch: vi.fn() },
    TRIAL_ENABLED: '1',
    TRIAL_MAP_KEY: 'read-only',
    TRIAL_MAP_PROJECT: '12',
    VITE_SUPABASE_URL: issuer,
    VITE_SUPABASE_ANON_KEY: 'public',
    TRIAL_TEST_JWKS: JSON.stringify({ keys: [await exportJWK(publicKey)] }),
    TRIAL_MEMBER_SECRET: 'a'.repeat(64),
    TRIAL_LIMITER: { limit: () => Promise.resolve({ success: true }) },
  };
  const jwt = await new SignJWT({ session_id: crypto.randomUUID(), role: 'authenticated' })
    .setProtectedHeader({ alg: 'ES256' })
    .setSubject(crypto.randomUUID())
    .setIssuer(issuer + '/auth/v1')
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(privateKey);
  function read(screen = '/events', token = jwt, host = origin, browser = origin) {
    return worker.fetch(
      new Request(host + '/analytics/map?days=7&type=click&width=390&screen=' + screen, {
        method: 'POST',
        headers: { origin: browser, authorization: 'Bearer ' + token, cookie: 'private' },
      }),
      env,
    );
  }
  const net = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('unexpected network request'));
  try {
    expect((await read('/me')).status).toBe(400);
    expect((await read('/peers')).status).toBe(400);
    expect((await read('/events', 'bad')).status).toBe(403);
    expect((await read('/events', jwt, 'https://thesciclub.com')).status).toBe(404);
    expect(net).not.toHaveBeenCalled();
    net.mockResolvedValueOnce(Response.json(false));
    expect((await read()).status).toBe(403);
    net.mockResolvedValueOnce(Response.json(true)).mockResolvedValueOnce(
      Response.json({
        results: [
          {
            pointer_y: 32,
            pointer_relative_x: 0.5,
            count: 3,
            pointer_target_fixed: true,
            extra: 'private',
          },
          { pointer_y: 32, pointer_relative_x: 2, count: 3 },
        ],
      }),
    );
    const proxy = 'https://thesciclub-tests.sciclub.workers.dev';
    expect((await read('/events', jwt, proxy, proxy)).status).toBe(404);
    const response = await read('/events', jwt, proxy);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.json()).toEqual({
      points: [{ x: 0.5, y: 32, count: 3, fixed: true }],
      partial: false,
    });
    const [url, options] = net.mock.calls[2] ?? [];
    if (typeof url !== 'string') throw Error();
    expect(url).toContain('viewport_width_min=384&viewport_width_max=384');
    expect(new URL(url).searchParams.get('url_exact')).toBe(origin + '/events');
    expect(options?.headers).toEqual({ Authorization: 'Bearer read-only' });
    expect(options?.redirect).toBe('manual');
    net.mockResolvedValueOnce(Response.json(true)).mockResolvedValueOnce(Response.json(false));
    expect((await read()).status).toBe(200);
    expect((await read()).status).toBe(403);
    expect(net).toHaveBeenCalledTimes(5);
    expect(net.mock.calls[1]?.[1]?.redirect).toBe('manual');
    const redirect = Response.redirect('https://example.org');
    net.mockResolvedValueOnce(redirect);
    expect((await read()).status).toBe(403);
    net.mockResolvedValueOnce(Response.json(true)).mockResolvedValueOnce(redirect);
    expect((await read('/home')).status).toBe(502);
    expect(net).toHaveBeenCalledTimes(8);
  } finally {
    net.mockRestore();
  }
});
