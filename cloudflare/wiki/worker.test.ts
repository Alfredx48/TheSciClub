// @vitest-environment node
import { expect, it, vi } from 'vitest';
import worker from './worker';
// @ts-expect-error read as text.
import toml from './wrangler.toml?raw';

it('runs code for no page, so that crawlers cannot use up what the club’s app needs', () => {
  expect(/^run_worker_first = (.*)$/m.exec(toml as string)?.[1]).toBe(
    '["/near", "/update", "/update/"]',
  );
});

const ASSETS = { fetch: () => Promise.resolve(new Response('a file')) };
const ask = (path: string) => worker.fetch(new Request(`https://wiki.example${path}`), { ASSETS });

it('has the update form at /update, with its files from the site it is part of', async () => {
  const fetched = vi.fn(() =>
    Promise.resolve(new Response('<a href="/x" class="a"><img src="/y.webp"><a href="#main">')),
  );
  vi.stubGlobal('fetch', fetched);
  const form = await ask('/update?org=ORG-012');
  expect(await form.text()).toBe(
    '<a href="https://ablebodied.org/x" class="a"><img src="https://ablebodied.org/y.webp"><a href="#main">',
  );
  expect((await ask('/update/?org=ORG-012')).headers.get('Location')).toBe('/update?org=ORG-012');
  fetched.mockResolvedValueOnce(new Response('gone', { status: 500 }));
  expect((await ask('/update')).status).toBe(503);
  vi.unstubAllGlobals();
});
