/**
 * Parts of the app that the phone kept as the site's page (2026-12-04). A part of the app asked
 * for a moment after a release, before Cloudflare had it everywhere, came back as the app's start
 * page instead, marked to be kept for a year. The phone kept it, and every screen that needs
 * that part stays blank: reloading brings the same wrong copy back.
 *
 * When a part fails to load (main.tsx, vite:preloadError), this looks through the copies the
 * phone kept (the installed app's own store, then the browser's) for a script or style that is
 * a page, so Admin › Crashes says plainly that this happened, which part was being loaded, and
 * which files were kept wrong and where.
 */

import { noteError, sendAppErrorsNow } from '@/lib/app-errors';

const FILE = /\/assets\/[^/?#]+\.(?:js|css)$/;
const MOST = 400;

export const FILE_AS_PAGE = 'A part of the app was kept as the site’s page';

/** The script or style named in a failed load's message (Chrome and Firefox name it; Safari does not). */
export function fileIn(message: string, origin: string): string | null {
  const match = /(?:https?:\/\/[^\s'"]+)?\/assets\/[^\s'"?#]+\.(?:js|css)/.exec(message);
  if (!match) return null;
  try {
    return new URL(match[0], origin).pathname;
  } catch {
    return null;
  }
}

function isPage(response: Response | undefined | null): boolean {
  return (response?.headers.get('content-type') ?? '').startsWith('text/html');
}

/** Where the phone kept the wrong copy. */
export type KeptIn = 'installed app' | 'browser';

export interface KeptAsPage {
  path: string;
  in: KeptIn;
}

/** The app's scripts and styles kept as a page, and where each was kept. */
export async function filesKeptAsPages(named: string | null): Promise<KeptAsPage[]> {
  const origin = window.location.origin;
  const paths = new Set<string>(named ? [named] : []);
  const bad: KeptAsPage[] = [];

  // The installed app's store (sw.ts precaches every script and style of its release).
  if (typeof caches !== 'undefined') {
    for (const name of await caches.keys()) {
      if (!name.startsWith('workbox-precache')) continue;
      const cache = await caches.open(name);
      for (const request of (await cache.keys()).slice(0, MOST)) {
        const url = new URL(request.url);
        if (url.origin !== origin || !FILE.test(url.pathname)) continue;
        paths.add(url.pathname);
        if (isPage(await cache.match(request))) {
          bad.push({ path: url.pathname, in: 'installed app' });
        }
      }
    }
  }

  // The browser's own copy, asked without going to the network.
  for (const path of paths) {
    if (bad.some((kept) => kept.path === path)) continue;
    const kept = await fetch(path, { cache: 'only-if-cached', mode: 'same-origin' }).catch(
      () => null,
    );
    if (isPage(kept)) bad.push({ path, in: 'browser' });
  }
  return bad.sort((a, b) => a.path.localeCompare(b.path));
}

let looked = false;

/**
 * Once a load: look for kept pages and, if any, send that crash at once (the app reloads next).
 * Its place in Admin › Crashes is the part that failed to load (or, when Safari does not name
 * it, the first file kept wrong); the screen, release and device are added as for any crash.
 * Gives up after `ms`, so a slow phone still reloads.
 */
export function reportFilesKeptAsPages(failure: unknown, ms = 2000): Promise<void> {
  if (looked) return Promise.resolve();
  looked = true;
  const origin = window.location.origin;
  const message =
    failure instanceof Error ? failure.message : typeof failure === 'string' ? failure : '';
  const failed = fileIn(message, origin);
  const report = filesKeptAsPages(failed)
    .then(async (kept) => {
      if (kept.length === 0) return;
      const place = failed ?? kept[0]?.path;
      noteError(
        'error',
        new Error(fileAsPageMessage(failed, kept)),
        place ? origin + place : undefined,
      );
      await sendAppErrorsNow();
    })
    .catch(() => undefined);
  return Promise.race([report, new Promise<void>((done) => setTimeout(done, ms))]);
}

/** For tests. */
export function resetFilesAsPages(): void {
  looked = false;
}

const KEPT_IN: Record<KeptIn, string> = {
  'installed app': 'in the installed app’s store',
  browser: 'in the browser’s copy',
};

/**
 * The crash's message: what happened, which part was being loaded, then each wrong copy and
 * where it was kept (the first five, and how many more).
 */
export function fileAsPageMessage(failed: string | null, kept: KeptAsPage[]): string {
  const loading = failed ? ` while loading ${failed}` : '';
  const files = kept
    .slice(0, 5)
    .map((file) => `${file.path} (${KEPT_IN[file.in]})`)
    .join(', ');
  const more = kept.length > 5 ? ` and ${kept.length - 5} more` : '';
  return `${FILE_AS_PAGE}${loading}: ${files}${more}`;
}
