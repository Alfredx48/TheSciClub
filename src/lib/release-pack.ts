/**
 * A new release in one download (2026-12-24). Every release renames nearly every script and
 * style, and Workbox fetches them one after another: about 200 round trips, 36 s on 4g and two
 * minutes on a slow connection. The build also writes them all into one file (release-pack.ts
 * at the top of the repository); this puts them in the worker's cache as they arrive.
 *
 * Only ever a head start. Workbox then goes through its own list as it always has, finds what
 * is here and fetches what is not, so whatever goes wrong with the pack costs only its speed.
 * That holds because of three rules:
 *
 * - A file is kept only if its hash is the one the build wrote down, under the list whose own
 *   hash is in the pack's name, which this worker carries.
 * - A release's pack is begun once. A phone that stops the worker part-way, each time, would
 *   otherwise start the same download again and never finish; the next try goes file by file
 *   and keeps what each try brings.
 * - Nothing here waits for ever: a connection that goes quiet gives up.
 */

export const RELEASE_PACK = /^assets\/release-([0-9a-f]{64})\.txt$/;
/** The address of the last pack begun. Nothing else is in it. */
export const PACK_CACHE = 'club:release-pack';
/** Fewer files missing than this are quicker, and smaller, on their own. */
export const WORTH_A_PACK = 20;
/** With nothing arriving for this long, the pack is given up. */
export const QUIET_MS = 20_000;
/** The list is about 25 kB. Not this size, it is not a list. */
const MAX_LIST = 1_000_000;

type PackedFile = [url: string, type: string, bytes: number, sha256: string];

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The next `count` bytes of the stream, however it was cut up on the way. */
function byteReader(next: () => Promise<Uint8Array<ArrayBuffer> | undefined>) {
  let chunks: Uint8Array<ArrayBuffer>[] = [];
  let held = 0;
  return async (count: number): Promise<Uint8Array<ArrayBuffer>> => {
    while (held < count) {
      const chunk = await next();
      if (!chunk) throw new Error('The release pack ended early');
      chunks.push(chunk);
      held += chunk.length;
    }
    let all = chunks[0] ?? new Uint8Array(0);
    if (chunks.length > 1) {
      all = new Uint8Array(held);
      let at = 0;
      for (const chunk of chunks) {
        all.set(chunk, at);
        at += chunk.length;
      }
    }
    chunks = [all.subarray(count)];
    held -= count;
    return all.subarray(0, count);
  };
}

/**
 * Puts the files of `pack` that `cacheName` lacks into it. `files` are the addresses the
 * precache list has for them. Throws when the pack is no good; what was kept by then is right.
 */
export async function unpackRelease(
  pack: string,
  files: string[],
  cacheName: string,
): Promise<void> {
  const listHash = RELEASE_PACK.exec(pack)?.[1];
  const href = (url: string) => new URL(url, self.location.href).href;
  const begun = await caches.open(PACK_CACHE);
  if (!listHash || (await begun.match(href(pack)))) return;

  const kept = new Set((await (await caches.open(cacheName)).keys()).map(({ url }) => url));
  const missing = new Set(files.map(href).filter((url) => !kept.has(url)));
  if (missing.size < WORTH_A_PACK) return;

  const stop = new AbortController();
  const orQuiet = async <T>(work: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const quiet = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('The release pack went quiet'));
      }, QUIET_MS);
    });
    try {
      return await Promise.race([work, quiet]);
    } finally {
      clearTimeout(timer);
    }
  };

  try {
    // Not kept by the browser as well: its files are about to be. Low, so that a screen opened
    // meanwhile goes first where the server heeds it.
    const response = await orQuiet(
      fetch(href(pack), { cache: 'no-store', priority: 'low', signal: stop.signal }),
    );
    if (!response.ok || !response.body) return;
    for (const old of await begun.keys()) await begun.delete(old);
    await begun.put(href(pack), new Response(''));

    const reader = response.body.getReader();
    const take = byteReader(async () => (await orQuiet(reader.read())).value);
    const length = Number(new TextDecoder().decode(await take(8)));
    if (!(length > 0 && length < MAX_LIST)) throw new Error('Not a release pack');
    const list = await take(length);
    if ((await sha256(list)) !== listHash) throw new Error('Not this release’s pack');

    for (const [url, type, bytes, hash] of JSON.parse(
      new TextDecoder().decode(list),
    ) as PackedFile[]) {
      const body = await take(bytes);
      if (!missing.has(href(url))) continue;
      if ((await sha256(body)) !== hash) throw new Error('A file in the release pack is damaged');
      // Opened each time, as Workbox does: stay-current.ts may have emptied it meanwhile.
      const cache = await caches.open(cacheName);
      await cache.put(href(url), new Response(body, { headers: { 'content-type': type } }));
    }
  } finally {
    stop.abort();
  }
}
