/**
 * Pictures the store app keeps on the phone (2026-12-10).
 *
 * The website keeps faces, chat photographs and link cards' pictures in its service worker,
 * under each picture's name rather than its signed URL (src/lib/kept-pictures.ts). The store app
 * has no service worker, and its web view keeps a picture only under the URL it was fetched
 * with, so every newly signed URL meant the whole picture again: iPhones were 82% of the
 * pictures the club sent, and pictures 95% of all it sent, over the plan's 5 GB a month.
 *
 * So in the store app the page keeps each picture itself, in IndexedDB, under its bucket and
 * path, and draws it from a `blob:` URL. A kept picture is drawn at once, without asking storage
 * first (the owner, 2026-12-10: the member has seen it already, and waiting on the slow database
 * to sign it again only held the screen up); only a picture not kept yet is signed, to download
 * it. A kept picture leaves:
 *
 *   - on sign-out, with everything (`forgetAllOnPhone`);
 *   - when storage refuses it at the daily check (`sweepPhone`): the member lost access, left
 *     the chat or the club, or the file is gone;
 *   - when the app sees it taken off a message or a post, or a face changed (`forgetOnPhone`);
 *   - when it has not been shown for two weeks, or the oldest-shown beyond 600.
 */

const DB_NAME = 'club-pictures';
const STORE = 'pictures';
/** About 50 MB at the sizes the club stores, as on the website. */
export const PHONE_PICTURES_MAX = 600;
/** A picture not shown for this long is let go (a removed message's, say). */
export const UNSEEN_FOR_MS = 14 * 24 * 3600 * 1000;
/** `shown` is written again at most this often, not on every draw. */
const SHOWN_EVERY_MS = 24 * 3600 * 1000;
const SWEPT_AT = 'thesciclub.pictures-swept';

interface Kept {
  blob: Blob;
  shown: number;
}

/** How long a picture waits on the phone's own storage before it is downloaded instead. */
const PHONE_ANSWERS_MS = 3000;

/** key -> blob URL, for this run of the app. */
const local = new Map<string, string>();
const pending = new Map<string, { work: Promise<string | null>; download: boolean }>();
/** Bumped on sign-out, so a download that finishes afterwards is not kept or shown. */
let generation = 0;
let opening: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE);
      };
      request.onsuccess = () => {
        resolve(request.result);
      };
      request.onerror = () => {
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });
  return opening;
}

function run<T>(
  db: IDBDatabase,
  mode: IDBTransactionMode,
  act: (store: IDBObjectStore) => IDBRequest<T> | undefined,
): Promise<T | undefined> {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, mode);
      const request = act(tx.objectStore(STORE));
      tx.oncomplete = () => {
        resolve(request?.result);
      };
      tx.onerror = () => {
        resolve(undefined);
      };
      tx.onabort = () => {
        resolve(undefined);
      };
    } catch {
      resolve(undefined);
    }
  });
}

/** What the phone's storage answers, or undefined if it has stalled (iPhones' can). */
function inTime<T>(answer: Promise<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, PHONE_ANSWERS_MS, undefined);
    void answer.then((value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
}

/** The kept picture's URL, if this run has drawn it already: there on the first render. */
export function phonePictureUrl(key: string): string | undefined {
  return local.get(key);
}

/** The kept copy's URL, or null: looks on the phone only, never asks storage. */
export function findOnPhone(key: string): Promise<string | null> {
  return keepOnPhone(key, '', false);
}

/**
 * A URL on the phone for the picture behind `signedUrl`: the kept copy, or the picture
 * downloaded once and kept. Null if it is not kept and `download` is false, or if it could not be
 * kept (the caller then draws the signed URL).
 */
export function keepOnPhone(
  key: string,
  signedUrl: string,
  download = true,
): Promise<string | null> {
  const ready = local.get(key);
  if (ready) return Promise.resolve(ready);
  const waiting = pending.get(key);
  if (waiting) {
    // A look that would not download is followed by one that will, if this one must.
    return download && !waiting.download
      ? waiting.work.then((url) => url ?? keepOnPhone(key, signedUrl, true))
      : waiting.work;
  }
  const started = generation;
  const work = (async (): Promise<string | null> => {
    const db = await inTime(open());
    if (!db) return null;
    const now = Date.now();
    const kept = await inTime(run<Kept | undefined>(db, 'readonly', (s) => s.get(key)));
    let blob = kept?.blob;
    if (blob && kept && now - kept.shown > SHOWN_EVERY_MS) {
      void run(db, 'readwrite', (s) => s.put({ blob: kept.blob, shown: now }, key));
    }
    if (!blob) {
      if (!download) return null;
      const response = await fetch(signedUrl, { credentials: 'omit' });
      const type = response.headers.get('content-type') ?? '';
      // A refusal or anything that is not a picture is never kept.
      if (response.status !== 200 || !type.startsWith('image/')) return null;
      blob = await response.blob();
      if (started !== generation) return null;
      // Not waited for: the picture is here to draw, and a slow save kept it off the screen
      // (2026-12-19). A sign-out's clearing is queued after it, so nothing is left behind.
      const downloaded = blob;
      void run(db, 'readwrite', (s) => s.put({ blob: downloaded, shown: now }, key));
    }
    if (started !== generation) return null;
    const url = URL.createObjectURL(blob);
    local.set(key, url);
    return url;
  })()
    .catch(() => null)
    .finally(() => {
      if (pending.get(key)?.work === work) pending.delete(key);
    });
  pending.set(key, { work, download });
  return work;
}

/** These pictures leave the phone (taken off a message, a face changed). */
export async function forgetOnPhone(keys: readonly string[]): Promise<void> {
  for (const key of keys) {
    const url = local.get(key);
    if (url) URL.revokeObjectURL(url);
    local.delete(key);
  }
  const db = await open();
  if (!db) return;
  await run(db, 'readwrite', (s) => {
    for (const key of keys) s.delete(key);
    return undefined;
  });
}

/** Sign-out: nothing one member downloaded is left for the next on this phone. */
export async function forgetAllOnPhone(): Promise<void> {
  generation += 1;
  for (const url of local.values()) URL.revokeObjectURL(url);
  local.clear();
  pending.clear();
  try {
    localStorage.removeItem(SWEPT_AT);
  } catch {
    // Storage blocked: the next sweep simply comes a day early.
  }
  const db = await open();
  if (!db) return;
  await run(db, 'readwrite', (s) => s.clear());
}

/**
 * Once a day: let go what has not been shown for two weeks and the oldest beyond the limit, then
 * ask storage again for the rest. `refused` signs the keys and answers those storage would not
 * sign; it answers nothing when it could not ask (offline), so nothing is dropped for that.
 */
export async function sweepPhone(
  refused: (keys: string[]) => Promise<string[]>,
  now = Date.now(),
): Promise<void> {
  try {
    const last = Number(localStorage.getItem(SWEPT_AT) ?? 0);
    if (now - last < 24 * 3600 * 1000) return;
    localStorage.setItem(SWEPT_AT, String(now));
  } catch {
    return;
  }
  const db = await open();
  if (!db) return;
  const started = generation;
  const shown = new Map<string, number>();
  await run(db, 'readonly', (s) => {
    const cursor = s.openCursor();
    cursor.onsuccess = () => {
      const at = cursor.result;
      if (!at) return;
      if (typeof at.key === 'string') shown.set(at.key, (at.value as Kept).shown);
      at.continue();
    };
    return undefined;
  });
  const newestFirst = [...shown].sort((a, b) => b[1] - a[1]);
  const drop = newestFirst
    .filter(([, at], index) => now - at > UNSEEN_FOR_MS || index >= PHONE_PICTURES_MAX)
    .map(([key]) => key);
  const leaving = new Set(drop);
  const rest = newestFirst.map(([key]) => key).filter((key) => !leaving.has(key));
  const gone = rest.length > 0 ? await refused(rest).catch(() => []) : [];
  if (started !== generation) return;
  const all = [...drop, ...gone];
  if (all.length > 0) await forgetOnPhone(all);
}

/** For tests: as if the app had just started. */
export function resetPhonePicturesForTests(): void {
  for (const url of local.values()) URL.revokeObjectURL(url);
  local.clear();
  pending.clear();
  opening = null;
}
