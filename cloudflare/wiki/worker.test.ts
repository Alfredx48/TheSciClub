// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { LANGUAGE_IDS } from '../../wiki/languages/languages';
import { packed, packOf } from '../../wiki/languages/packs';
import worker from './worker';
// @ts-expect-error read as text.
import toml from './wrangler.toml?raw';

const page = (words: string) => new TextEncoder().encode(words);
const pack = packed(
  new Map([
    ['/org/first', page('one')],
    ['/org/borp', page('Zażółć')],
  ]),
);
const ASSETS = {
  fetch: (request: Request) =>
    Promise.resolve(
      new URL(request.url).pathname === packOf('pl', '/org/borp')
        ? request.headers.get('If-None-Match') === '"1"'
          ? new Response(null, { status: 304 })
          : new Response(new Uint8Array(pack), { headers: { ETag: '"1"', 'X-Robots-Tag': 'none' } })
        : new Response('not found', { status: 404 }),
    ),
};
const ask = (path: string, headers = {}) =>
  worker.fetch(new Request(`https://wiki.example${path}`, { headers }), { ASSETS });

it('finds a page in another language in the file it shares with others', async () => {
  const found = await ask('/pl/org/borp');
  expect(await found.text()).toBe('Zażółć');
  expect(found.headers.get('Content-Encoding')).toBe('gzip');
  expect(found.headers.get('X-Robots-Tag')).toBe('none');
  expect((await ask('/pl/org/borp', { 'If-None-Match': '"1"' })).status).toBe(304);
  expect((await ask('/pl/org/borp.html?a=1')).headers.get('Location')).toBe('/pl/org/borp?a=1');
  expect((await ask('/pl/org/none')).status).toBe(404);
});

it('turns away crawlers that train AI models, and no search engine', async () => {
  const from = async (agent: string) =>
    (await ask('/pl/org/borp', { 'User-Agent': `Mozilla/5.0 (compatible; ${agent}/1.0)` })).status;
  expect(await from('Bytespider')).toBe(403);
  for (const agent of ['Googlebot', 'Applebot', 'GPTBot', 'ClaudeBot', 'facebookexternalhit'])
    expect([agent, await from(agent)]).toEqual([agent, 200]);
});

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
  expect(toml).toContain('"/update", "/update/"');
});

it('is asked for the pages of every language but English', () => {
  for (const id of LANGUAGE_IDS.filter((one) => one !== 'en'))
    expect(toml).toContain(`"/${id}", "/${id}/*"`);
});
