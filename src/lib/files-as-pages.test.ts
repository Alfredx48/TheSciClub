import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetAppErrors, startAppErrors } from '@/lib/app-errors';
import { reportFilesKeptAsPages, resetFilesAsPages } from '@/lib/files-as-pages';

afterEach(() => {
  resetAppErrors();
  resetFilesAsPages();
  vi.unstubAllGlobals();
});

const page = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });
const script = () => new Response('export {}', { headers: { 'content-type': 'text/javascript' } });

// 2026-12-04: parts of the app asked for just after a release came back as the site's page, kept
// for a year, and the screens needing them were blank. Admin › Crashes must say so, by file.
describe('a part of the app kept as the site’s page', () => {
  it('is reported once, by name, from the installed app’s store and the browser’s copy', async () => {
    const origin = window.location.origin;
    const stored: Record<string, () => Response> = {
      [`${origin}/assets/home-Ab1.js`]: page,
      [`${origin}/assets/peers-Cd2.js`]: script,
      [`${origin}/assets/index-Ef3.css`]: script,
    };
    vi.stubGlobal('caches', {
      keys: () => Promise.resolve(['workbox-precache-v2-x', 'other']),
      open: () =>
        Promise.resolve({
          keys: () => Promise.resolve(Object.keys(stored).map((url) => new Request(url))),
          match: (request: Request) => Promise.resolve(stored[request.url]?.()),
        }),
    });
    // The browser's copy: only the file named in the failure is a page there.
    const asked: string[] = [];
    vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
      asked.push(`${path} ${init.cache}`);
      return Promise.resolve(path === '/assets/chat-Gh4.js' ? page() : script());
    });
    const sent: { message: string; source: string | null }[][] = [];
    startAppErrors((errors) => {
      sent.push(errors);
      return Promise.resolve();
    });

    const failure = new TypeError(
      `Failed to fetch dynamically imported module: ${origin}/assets/chat-Gh4.js`,
    );
    await reportFilesKeptAsPages(failure);
    await reportFilesKeptAsPages(failure);

    expect(sent).toHaveLength(1);
    // What was being loaded, and where each wrong copy was kept.
    expect(sent[0]?.[0]?.message).toBe(
      'Error: A part of the app was kept as the site’s page while loading /assets/chat-Gh4.js: ' +
        '/assets/chat-Gh4.js (in the browser’s copy), ' +
        '/assets/home-Ab1.js (in the installed app’s store)',
    );
    expect(sent[0]?.[0]?.source).toBe('assets/chat-Gh4.js');
    // Never from the network: only what the phone already kept.
    expect(asked.every((line) => line.endsWith('only-if-cached'))).toBe(true);
  });
});
