import { afterEach, describe, expect, it, vi } from 'vitest';
import worker, { type Env } from './worker';

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * The owner, 2026-11-21: the installed app showed Safari's "Response served by service worker
 * has redirections". Its worker asks for /index.html by that name, and the assets answered with
 * a 307 to /; Netlify had answered with the page.
 */
describe('the site on Cloudflare', () => {
  it('answers /index.html with the page itself, not a redirect', async () => {
    const asked: string[] = [];
    const env: Env = {
      ASSETS: {
        fetch: (request: Request) => {
          const path = new URL(request.url).pathname;
          asked.push(path);
          return Promise.resolve(
            path === '/index.html'
              ? new Response(null, { status: 307, headers: { location: '/' } })
              : new Response('<!doctype html>', { status: 200 }),
          );
        },
      },
    };
    const response = await worker.fetch(new Request('https://thesciclub.com/index.html'), env);
    expect(response.status).toBe(200);
    expect(asked).toEqual(['/']);
  });

  // 2026-12-04: a new build's files asked for a moment before they were everywhere came back as
  // the app's page, marked to be kept for a year, and Cloudflare kept them: blank screens.
  it('answers a file it does not have with a 404 kept nowhere, not the app’s page', async () => {
    const page = () =>
      new Response('<!doctype html>', {
        headers: {
          'content-type': 'text/html',
          'cache-control': 'public, max-age=31536000, immutable',
        },
      });
    const script = () =>
      new Response('export {}', { headers: { 'content-type': 'text/javascript' } });
    const env = (answer: () => Response): Env => ({
      ASSETS: { fetch: () => Promise.resolve(answer()) },
    });
    const ask = (path: string, answer: () => Response) =>
      worker.fetch(new Request(`https://thesciclub.com${path}`), env(answer));

    const missing = await ask('/assets/page-CdIPbr0M.js', page);
    expect(missing.status).toBe(404);
    expect(missing.headers.get('cache-control')).toBe('no-store');
    expect((await ask('/assets/index-CeGQ7EyS.css', page)).status).toBe(404);

    // A file it has, and a screen of the app, are answered as they were.
    expect((await ask('/assets/page-CdIPbr0M.js', script)).status).toBe(200);
    expect((await ask('/peers/somebody', page)).status).toBe(200);
  });

  it('answers /near with the visitor’s rough location, rounded and uncached', async () => {
    const env: Env = {
      ASSETS: { fetch: () => Promise.resolve(new Response('unused', { status: 500 })) },
    };
    const withCf = new Request('https://thesciclub.com/near');
    Object.assign(withCf, { cf: { latitude: '41.8781', longitude: '-87.6298' } });
    const located = await worker.fetch(withCf, env);
    expect(located.status).toBe(200);
    expect(located.headers.get('cache-control')).toBe('private, no-store');
    expect(located.headers.get('x-robots-tag')).toBe('noindex');
    expect(await located.json()).toEqual({ latitude: 41.9, longitude: -87.6 });

    const withoutCf = await worker.fetch(new Request('https://thesciclub.com/near'), env);
    expect(await withoutCf.json()).toEqual({ latitude: null, longitude: null });
  });

  // Open to anybody, so it must not become a way to fetch or read other addresses.
  it('opens only Google Maps short links, and passes on only a Google Maps address', async () => {
    const env: Env = { ASSETS: { fetch: () => Promise.resolve(new Response('unused')) } };
    let to = 'https://www.google.com/maps/place/Davis';
    const fetched = vi.fn(() =>
      Promise.resolve(new Response(null, { status: 302, headers: { location: to } })),
    );
    vi.stubGlobal('fetch', fetched);
    const ask = (link: string) =>
      worker.fetch(
        new Request(`https://thesciclub.com/maps-link?url=${encodeURIComponent(link)}`),
        env,
      );
    for (const link of [
      'http://169.254.169.254/latest',
      'https://evil.example/abcdef',
      'https://maps.app.goo.gl.evil.example/abcdef',
      'https://maps.app.goo.gl@evil.example/abcdef',
      'https://goo.gl/abcdef',
      'https://www.google.com/url?q=https://evil.example',
    ])
      expect((await ask(link)).status).toBe(400);
    expect(fetched).not.toHaveBeenCalled();

    const good = await ask('https://maps.app.goo.gl/5WehsTK1H9RUhdc6A?g_st=ic');
    expect(await good.json()).toEqual({ url: to });
    to = 'https://evil.example/maps';
    expect((await ask('https://maps.app.goo.gl/5WehsTK1H9RUhdc6A')).status).toBe(404);
  });
});
