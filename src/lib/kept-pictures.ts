/**
 * Pictures a phone keeps once it has downloaded them (2026-12-02).
 *
 * A face, a chat photograph and a link card's picture are read through signed URLs
 * (src/lib/chat/attachments.ts), and a URL signed again is a new address, so the browser's own
 * cache never knew the picture and downloaded it again: a week of logs had about 560 pictures
 * downloaded 11,600 times, a hundred of them 200 times each. The service worker (src/sw.ts) now
 * keeps each picture under its address without the signature and answers the next ask from there.
 *
 * Since 2026-12-10 the page draws a kept picture straight from here (`findKeptPicture`), without
 * asking storage to sign it first: the member has seen it already, and waiting on the slow
 * database only held the screen up (the owner). Once a day storage is asked again about what is
 * kept, and a picture it now refuses (access lost, file gone) leaves (`sweepKeptPictures`). The
 * copy is cleared when they sign out, like the kept URLs.
 *
 * Kept until it changes, with no limit of time (2026-12-02): a changed or
 * removed picture is a new file name or none on its row, which the page reads again when it is
 * shown (shared-reads.ts), so the old copy is simply never asked for and leaves when newer
 * pictures push it out.
 *
 * A picture the page sees taken off a message or a post, or a face changed, is let go at once
 * (`forgetKeptPicturesFor`, 2026-12-10).
 *
 * The store app has no service worker (its files are in the app); it keeps pictures itself
 * (src/lib/phone-pictures.ts).
 */
export const PICTURE_CACHE = 'club:pictures';
/** About 50 MB at the sizes the club stores; the oldest go first. */
export const MAX_KEPT_PICTURES = 600;

const SIGNED = /^\/storage\/v1\/object\/sign\/(?:chat|photos|link-previews)\/./;

/** A signed picture's address without its signature; null for anything else. */
export function pictureKey(url: URL): string | null {
  return SIGNED.test(url.pathname) ? `${url.origin}${url.pathname}` : null;
}

const NAMED = /^\/storage\/v1\/object\/sign\/(chat|photos|link-previews)\/(.+)$/;

/** "bucket\npath" -> a blob: URL the page made from a kept picture, for this page's life. */
const drawn = new Map<string, string>();
/** Bumped on sign-out, so a lookup that finishes afterwards draws nothing. */
let generation = 0;

/** Where the service worker keeps a picture: its signed address without the signature. */
export function keptAddress(supabaseUrl: string, bucket: string, path: string): string {
  return `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/sign/${bucket}/${encodeURI(path)}`;
}

/** The kept picture's URL, if this page has drawn it already: there on the first render. */
export function keptPictureUrl(key: string): string | undefined {
  return drawn.get(key);
}

/** The kept copy's URL (`key` is "bucket\npath"), or null if the worker has not kept it. */
export async function findKeptPicture(key: string, address: string): Promise<string | null> {
  const ready = drawn.get(key);
  if (ready) return ready;
  const started = generation;
  try {
    const kept = await (await caches.open(PICTURE_CACHE)).match(address);
    if (!kept || started !== generation) return null;
    const blob = await kept.blob();
    if (started !== generation) return null;
    const url = drawn.get(key) ?? URL.createObjectURL(blob);
    drawn.set(key, url);
    return url;
  } catch {
    // No cache storage here (the store app, a test, a blocked browser): nothing was kept.
    return null;
  }
}

function letGo(keys: Iterable<string>): void {
  for (const key of keys) {
    const url = drawn.get(key);
    if (url) URL.revokeObjectURL(url);
    drawn.delete(key);
  }
}

/** Sign-out: nothing one member downloaded is left for the next on this phone. */
export async function forgetKeptPictures(): Promise<void> {
  generation += 1;
  letGo([...drawn.keys()]);
  try {
    await caches.delete(PICTURE_CACHE);
  } catch {
    // No cache storage here (the store app, a test, a blocked browser): nothing was kept.
  }
}

/** The kept pictures, as "bucket\npath" and the request each is kept under. */
async function keptRequests(cache: Cache): Promise<Map<string, Request>> {
  const out = new Map<string, Request>();
  for (const request of await cache.keys()) {
    const named = NAMED.exec(decodeURI(new URL(request.url).pathname));
    if (named) out.set(`${named[1]}\n${named[2]}`, request);
  }
  return out;
}

/** These pictures leave the website's copy (taken off a message, a face changed). */
export async function forgetKeptPicturesFor(
  bucket: string,
  paths: readonly string[],
): Promise<void> {
  if (paths.length === 0) return;
  const keys = new Set(paths.map((path) => `${bucket}\n${path}`));
  letGo(keys);
  try {
    const cache = await caches.open(PICTURE_CACHE);
    for (const [key, request] of await keptRequests(cache)) {
      if (keys.has(key)) await cache.delete(request);
    }
  } catch {
    // No cache storage here: nothing was kept.
  }
}

/**
 * Ask storage again about every kept picture, and let go of those it now refuses (once a day:
 * src/lib/chat/attachments.ts).
 * `refused` answers nothing when it could not ask (offline), so nothing is dropped for that.
 */
export async function sweepKeptPictures(
  refused: (keys: string[]) => Promise<string[]>,
): Promise<void> {
  const started = generation;
  try {
    const cache = await caches.open(PICTURE_CACHE);
    const kept = await keptRequests(cache);
    if (kept.size === 0) return;
    const gone = await refused([...kept.keys()]).catch(() => []);
    if (started !== generation) return;
    letGo(gone);
    for (const key of gone) {
      const request = kept.get(key);
      if (request) await cache.delete(request);
    }
  } catch {
    // No cache storage here: nothing was kept.
  }
}
