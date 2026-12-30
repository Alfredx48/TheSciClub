// @vitest-environment node
import { expect, it, vi } from 'vitest';
import worker from './trial-worker';

it('isolates trial routes even when disabled and leaves site requests unchanged', async () => {
  const fetch = vi.fn(() => Promise.resolve(new Response('asset')));
  const env = { ASSETS: { fetch } };
  const origin = 'https://tests.thesciclub.com';
  for (const path of ['events', 'flags', 'replay', 'identity', 'unknown']) {
    const reply = await worker.fetch(new Request(`${origin}/analytics/${path}`), env);
    expect(reply.status).toBe(404);
    expect(reply.headers.get('Cache-Control')).toBe('no-store');
  }
  expect(fetch).not.toHaveBeenCalled();
  const result = await worker.fetch(new Request(`${origin}/home`), env);
  expect(await result.text()).toBe('asset');
  expect(fetch).toHaveBeenCalledOnce();
});
