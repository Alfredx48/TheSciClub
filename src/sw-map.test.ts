import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('workbox-core', () => ({ clientsClaim: vi.fn(), copyResponse: vi.fn() }));
vi.mock('workbox-precaching', () => ({
  addPlugins: vi.fn(),
  cleanupOutdatedCaches: vi.fn(),
  createHandlerBoundToURL: vi.fn(),
  precacheAndRoute: vi.fn(),
}));
vi.mock('workbox-routing', () => ({ NavigationRoute: vi.fn(), registerRoute: vi.fn() }));

const origin = 'https://thesciclub.com';
const kept = new Map<string, Response>();
const storage = { full: false };
/** The map's files are kept by request, a picture by its address without the signature. */
const urlOf = (key: Request | string) => (typeof key === 'string' ? key : key.url);

vi.stubGlobal('self', {
  location: { origin },
  __WB_MANIFEST: [],
  skipWaiting: vi.fn(),
  clients: {},
  addEventListener: vi.fn(),
});
vi.stubGlobal('caches', {
  open: () =>
    Promise.resolve({
      match: (request: Request | string) => Promise.resolve(kept.get(urlOf(request))?.clone()),
      put: (request: Request | string, response: Response) => {
        if (storage.full)
          return Promise.reject(new DOMException('Quota exceeded', 'QuotaExceededError'));
        kept.set(urlOf(request), response);
        return Promise.resolve();
      },
      keys: () => Promise.resolve([...kept.keys()].map((url) => new Request(url))),
      delete: (request: Request) => Promise.resolve(kept.delete(request.url)),
    }),
});

const { builtAsset, isAssetFile, isMapFile, keptPicture, mapFile } = await import('./sw');

const OLD = `${origin}/assets/maplibre-AAAAAAAA.js`;
const NEW = `${origin}/assets/maplibre-BBBBBBBB.js`;

function serve(body: string, type: string) {
  vi.stubGlobal('fetch', () =>
    Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': type } })),
  );
}

beforeEach(() => {
  storage.full = false;
  kept.clear();
  kept.set(OLD, new Response('old map', { headers: { 'content-type': 'text/javascript' } }));
});

describe("the map's files in the service worker", () => {
  it('keeps a new build of a file in place of the old', async () => {
    serve('new map', 'text/javascript');
    await mapFile({ request: new Request(NEW), url: new URL(NEW) });
    expect([...kept.keys()]).toEqual([NEW]);
  });

  it("never keeps the site's index.html served for a file that is gone", async () => {
    serve('<!doctype html>', 'text/html; charset=utf-8');
    const response = await mapFile({ request: new Request(NEW), url: new URL(NEW) });
    expect(response.headers.get('content-type')).toContain('text/html');
    expect([...kept.keys()]).toEqual([OLD]);
  });

  it('wants each kind of file to say what it is', () => {
    expect(isMapFile('/assets/maplibre-x.css', 'text/css')).toBe(true);
    expect(isMapFile('/assets/maplibre-x.js', 'application/octet-stream')).toBe(false);
    expect(isMapFile('/map/v1/sprites/light.json', 'application/json')).toBe(true);
    expect(isMapFile('/map/v1/fonts/a/0-255.pbf', 'application/x-protobuf')).toBe(true);
    expect(isMapFile('/map/v1/fonts/a/0-255.pbf', 'text/html')).toBe(false);
  });

  it('still answers the page when storage is full, and keeps the old copy', async () => {
    storage.full = true;
    serve('new map', 'text/javascript');
    const response = await mapFile({ request: new Request(NEW), url: new URL(NEW) });
    expect(await response.text()).toBe('new map');
    expect([...kept.keys()]).toEqual([OLD]);
  });

  it('answers a glyph it has from the device, without the network', async () => {
    const glyphs = `${origin}/map/v1/fonts/Noto%20Sans%20Regular/0-255.pbf`;
    kept.set(glyphs, new Response('kept glyphs'));
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    const response = await mapFile({ request: new Request(glyphs), url: new URL(glyphs) });
    expect(await response.text()).toBe('kept glyphs');
  });

  it("drops an older folder's glyphs once the new folder's are in", async () => {
    const v1 = `${origin}/map/v1/fonts/Noto%20Sans%20Regular/0-255.pbf`;
    const v2 = `${origin}/map/v2/fonts/Noto%20Sans%20Regular/0-255.pbf`;
    kept.set(v1, new Response('old glyphs'));
    serve('new glyphs', 'application/x-protobuf');
    await mapFile({ request: new Request(v2), url: new URL(v2) });
    expect([...kept.keys()]).toContain(v2);
    expect([...kept.keys()]).not.toContain(v1);
  });
});

describe('a signed picture in the service worker', () => {
  const storageSite = 'https://project.supabase.co/storage/v1/object/sign';
  const face = `${storageSite}/photos/u1/profile-1a2b.thumb.webp`;
  const ask = (address: string) =>
    keptPicture({ request: new Request(address), url: new URL(address) });

  it('is downloaded once, however often its URL is signed again, and a refusal is never kept', async () => {
    const downloads = vi.fn(() =>
      Promise.resolve(
        new Response('a face', { status: 200, headers: { 'content-type': 'image/webp' } }),
      ),
    );
    vi.stubGlobal('fetch', downloads);
    const first = await ask(`${face}?token=one`);
    const second = await ask(`${face}?token=two`);
    expect(await first.text()).toBe('a face');
    expect(await second.text()).toBe('a face');
    expect(downloads).toHaveBeenCalledTimes(1);

    // The same name in another bucket is another file.
    await ask(`${storageSite}/chat/u1/profile-1a2b.thumb.webp?token=three`);
    expect(downloads).toHaveBeenCalledTimes(2);

    // Storage's "no" for a photograph the reader may not see is JSON: handed on, not kept.
    const refused = `${storageSite}/chat/threads/t1/secret.webp`;
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        new Response('{"error":"InvalidJWT"}', {
          status: 400,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );
    expect((await ask(`${refused}?token=bad`)).status).toBe(400);
    expect([...kept.keys()]).not.toContain(refused);
  });
});

describe('lazy built assets in the service worker', () => {
  const OLD_CHUNK = `${origin}/assets/topic-page-AAAAAAAA.js`;
  const NEW_CHUNK = `${origin}/assets/topic-page-BBBBBBBB.js`;

  it('caches hashed assets on first fetch, replaces old builds, and never caches HTML fallbacks', async () => {
    kept.clear();
    kept.set(OLD_CHUNK, new Response('old', { headers: { 'content-type': 'text/javascript' } }));
    serve('new chunk', 'text/javascript');
    const first = await builtAsset({ request: new Request(NEW_CHUNK), url: new URL(NEW_CHUNK) });
    expect(await first.text()).toBe('new chunk');
    // Allow background cache.put + cleanup microtasks to settle.
    await new Promise((r) => setTimeout(r, 0));
    expect([...kept.keys()]).toEqual([NEW_CHUNK]);

    // Never caches text/html SPA fallback returned for a gone chunk.
    const GONE = `${origin}/assets/gone-CCCCCCCC.js`;
    serve('<!doctype html>', 'text/html; charset=utf-8');
    await builtAsset({ request: new Request(GONE), url: new URL(GONE) });
    await new Promise((r) => setTimeout(r, 0));
    expect([...kept.keys()]).not.toContain(GONE);
    expect(isAssetFile('/assets/data-12345678.json', 'application/json')).toBe(true);
    expect(isAssetFile('/assets/page-12345678.js', 'text/html')).toBe(false);
  });
});
