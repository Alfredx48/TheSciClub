/**
 * Pictures a phone keeps once it has downloaded them (2026-12-02).
 *
 * A face, a chat photograph and a link card's picture are read through signed URLs
 * (src/lib/chat/attachments.ts), and a URL signed again is a new address, so the browser's own
 * cache never knew the picture and downloaded it again: a week of logs had about 560 pictures
 * downloaded 11,600 times, a hundred of them 200 times each. The service worker (src/sw.ts) now
 * keeps each picture under its address without the signature and answers the next ask from there.
 *
 * Who may see a picture is unchanged. The page still has to be signed a URL before it draws
 * anything, so a picture the club no longer shows a member is not drawn from here either; the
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

/** Sign-out: nothing one member downloaded is left for the next on this phone. */
export async function forgetKeptPictures(): Promise<void> {
  try {
    await caches.delete(PICTURE_CACHE);
  } catch {
    // No cache storage here (the store app, a test, a blocked browser): nothing was kept.
  }
}

/** These pictures leave the website's copy (taken off a message, a face changed). */
export async function forgetKeptPicturesFor(
  bucket: string,
  paths: readonly string[],
): Promise<void> {
  if (paths.length === 0) return;
  try {
    const cache = await caches.open(PICTURE_CACHE);
    const names = new Set(paths.map((path) => `/storage/v1/object/sign/${bucket}/${path}`));
    for (const request of await cache.keys()) {
      if (names.has(decodeURI(new URL(request.url).pathname))) await cache.delete(request);
    }
  } catch {
    // No cache storage here: nothing was kept.
  }
}
