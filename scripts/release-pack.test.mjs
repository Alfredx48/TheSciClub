// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { packRelease } from '../release-pack.ts';
import { unpackRelease } from '../src/lib/release-pack.ts';

const origin = 'https://thesciclub.com';
const files = Array.from({ length: 30 }, (_, i) => ({
  url: `assets/page-${String(i).padStart(8, '0')}.js`,
  bytes: new TextEncoder().encode(`export const n = '${'é'.repeat(i * 50)}';`),
}));
const pack = packRelease(files);
const stores = new Map();

const unpack = () =>
  unpackRelease(
    pack.url,
    files.map(({ url }) => url),
    'precache',
  );

/** Answers with `bytes` in pieces that do not line up with the files. */
function serve(bytes, type = 'text/plain') {
  const fetched = vi.fn(() => {
    const body = new ReadableStream({
      start(stream) {
        for (let at = 0; at < bytes.length; at += 777) stream.enqueue(bytes.slice(at, at + 777));
        stream.close();
      },
    });
    return Promise.resolve(new Response(body, { headers: { 'content-type': type } }));
  });
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

/** How many files were kept, having checked that each is exactly the build's. */
async function kept() {
  const cache = stores.get('precache') ?? new Map();
  for (const [url, response] of cache) {
    const file = files.find((one) => `${origin}/${one.url}` === url);
    expect(new Uint8Array(await response.clone().arrayBuffer())).toEqual(file?.bytes);
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
  }
  return cache.size;
}

beforeEach(() => {
  stores.clear();
  vi.stubGlobal('self', { location: { href: `${origin}/sw.js` } });
  vi.stubGlobal('caches', {
    open: (name) => {
      const store = stores.get(name) ?? new Map();
      stores.set(name, store);
      return Promise.resolve({
        put: (url, response) => Promise.resolve(void store.set(url, response)),
        match: (url) => Promise.resolve(store.get(url)),
        keys: () => Promise.resolve([...store.keys()].map((url) => new Request(url))),
        delete: (request) => Promise.resolve(store.delete(request.url)),
      });
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// Installed apps update through this: a wrong file kept here is a broken app until the next
// release, and what is not kept Workbox fetches.
it('keeps every file of the pack as the build made it', async () => {
  serve(pack.body);
  await unpack();
  expect(await kept()).toBe(files.length);
});

it('keeps nothing wrong from a pack that is damaged, cut short, another release’s or a page', async () => {
  const at = (index) => {
    const bytes = Uint8Array.from(pack.body);
    bytes[index] = (bytes[index] ?? 0) ^ 1;
    return bytes;
  };
  const cases = [
    [at(pack.body.length - 1), 29],
    [at(100), 0],
    [pack.body.subarray(0, pack.body.length - 1), 29],
    [packRelease(files.slice(1)).body, 0],
    [new TextEncoder().encode('<!doctype html><title>The SCI Club</title>'), 0],
  ];
  for (const [bytes, right] of cases) {
    stores.clear();
    serve(bytes);
    await expect(unpack()).rejects.toThrow();
    expect(await kept()).toBe(right);
  }
});

it('begins a release’s pack once, so a phone that keeps stopping it goes on file by file', async () => {
  const fetched = serve(pack.body.subarray(0, 5000));
  await expect(unpack()).rejects.toThrow();
  await unpack();
  expect(fetched).toHaveBeenCalledOnce();
});
