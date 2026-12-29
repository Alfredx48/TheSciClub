import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { describeError } from '@/lib/describe-error';
import { gifToVideo } from '@/lib/gif-video';
import { preparePhoto, prepareThumb } from '@/lib/image';
import {
  findKeptPicture,
  forgetKeptPictures,
  forgetKeptPicturesFor,
  keptAddress,
  keptPictureUrl,
  sweepKeptPictures,
} from '@/lib/kept-pictures';
import { MediaReady } from '@/lib/media-ready';
import {
  findOnPhone,
  forgetAllOnPhone,
  forgetOnPhone,
  keepOnPhone,
  phonePictureUrl,
  sweepPhone,
} from '@/lib/phone-pictures';
import { photoBroke } from '@/lib/shared-reads';
import { isNative } from '@/lib/standalone';
import { getSupabase } from '@/lib/supabase';

/**
 * Photographs on a message or a post.
 *
 * Limits (the owner, 2026-09-21), each held twice so a bypassed client is still held:
 *
 *   fifty per message    here, and `cardinality(attachments) <= 50` on the row. It was four,
 *                        which members met (the owner, 2026-11-22: "Let people post as many
 *                        pictures as they want"); fifty is only a stop for a runaway client
 *   images only          here (`image/*`), and the bucket's allowed types
 *   50MB before reading  here: a runaway file only. Every photograph is shrunk before it goes
 *                        (bucket limit 2MB), so it was wrong to refuse a phone's 12MB one at
 *                        10MB, before shrinking it (app feedback, 2026-12-25)
 *   1,600px webp         `preparePhoto`: detail matters (a wound, a set-up). JPEG on iPhone,
 *                        which cannot write webp (image.ts); the old fallback broke phone uploads
 *
 * The bucket is private; there must never be a public URL (20260918200000). URLs are signed
 * under the member's token and cached for just under the time they are signed for.
 *
 * Upload first, then the row; if the row is refused, the files are deleted. A file surviving a
 * failed delete is still behind the read policy: bytes, not disclosure.
 */

export const CHAT_BUCKET: SignedBucket = 'chat';
export const MAX_ATTACHMENTS = 50;
export const MAX_ATTACHMENT_EDGE = 1600;
export const MAX_SOURCE_BYTES = 50 * 1024 * 1024;
/** A chat photograph's small copy: a tile in a topic or on Home, not the viewer. */
export const CHAT_THUMB_EDGE = 800;

/**
 * How long storage signs a URL for: a day. A face, a logo and a link card's picture since
 * 2026-12-02, a chat photograph since 2026-12-10. A phone may keep a picture only until its URL
 * runs out (storage sends no other cache time), and a URL signed again is a new address, so a
 * chat photograph signed for an hour was downloaded again every hour and every open: pictures were
 * 95% of the data the club sent, over the plan's 5 GB a month.
 */
const SIGNED_FOR_SECONDS: Record<SignedBucket, number> = {
  chat: 24 * 3600,
  photos: 24 * 3600,
  'link-previews': 24 * 3600,
};
/** Used for not quite that long, so nothing is drawn on its last minutes. */
const SPARE_MS = 10 * 60 * 1000;

export type AttachmentResult<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * Why these files cannot be attached, in a sentence, or null when they can.
 * Pure, so the composer's test can hold it to each limit.
 */
export function attachmentProblem(files: File[], alreadyAttached: number): string | null {
  if (files.length === 0) return null;
  if (alreadyAttached + files.length > MAX_ATTACHMENTS) {
    return `Up to ${MAX_ATTACHMENTS} photographs on one message.`;
  }
  for (const file of files) {
    if (!file.type.startsWith('image/')) {
      return `${file.name || 'That file'} is not a photograph. Photographs only — a video can be linked.`;
    }
    if (file.size > MAX_SOURCE_BYTES) {
      return `${file.name || 'That photograph'} is over 50MB. Try a smaller one.`;
    }
  }
  return null;
}

export function photosFromLibrary(chosen: FileList | null, remaining: number) {
  const selected = Array.from(chosen ?? []);
  const photos = selected.slice(0, remaining);
  return {
    photos,
    overflow: selected.length > photos.length ? 'Only the photos that fit were added.' : null,
  };
}

/** `threads/<thread_id>` or `rooms/<room_id>` — the folder the read policy checks. */
export function attachmentFolder(kind: 'thread' | 'room', id: string): string {
  return kind === 'thread' ? `threads/${id}` : `rooms/${id}`;
}

/** describeError handles the bucket's own errors; "refused" means not in the thread or room. */
const UPLOAD_REFUSAL = {
  attempt: 'The photograph did not upload.',
  refused: 'You cannot add a photograph here.',
};

/** How far a send's photographs are: the one going up now, from 1, and how many there are. */
export interface UploadProgress {
  current: number;
  total: number;
}

/**
 * Shrink and upload each file, in order. All or nothing: a failure part-way
 * removes what has already gone up and reports the failure.
 */
export async function uploadAttachments(
  files: File[],
  folder: string,
  /** The longest side to keep. A group's picture is only ever a small tile. */
  maxEdge: number = MAX_ATTACHMENT_EDGE,
  /** Told as each one starts, for the screen to say (sending-photos.tsx). */
  onProgress?: (progress: UploadProgress) => void,
): Promise<AttachmentResult<string[]>> {
  const storage = getSupabase().storage.from(CHAT_BUCKET);
  const uploaded: string[] = [];
  for (const [index, file] of files.entries()) {
    if (onProgress) {
      onProgress({ current: index + 1, total: files.length });
      // Shrinking a large photograph can hold the screen still for a second: let it say so first.
      if (index === 0) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    // Not for a group's picture (a smaller edge), which is drawn as a still.
    const moving =
      maxEdge === MAX_ATTACHMENT_EDGE && file.type === 'image/gif' ? await gifToVideo(file) : null;
    if (moving) {
      const path = `${folder}/${crypto.randomUUID()}.mp4`;
      // The first frame sits where a photograph's small copy would, so tiles draw it as one.
      const [{ error }] = await Promise.all([
        storage.upload(path, moving.video, { contentType: 'video/mp4', upsert: false }),
        storage
          .upload(thumbPath(path), moving.poster, {
            contentType: moving.poster.type,
            upsert: false,
          })
          .catch(() => null),
      ]);
      if (error) {
        await deleteAttachments([...uploaded, path]);
        return { ok: false, error: describeError(error, UPLOAD_REFUSAL) };
      }
      uploaded.push(path);
      continue;
    }
    let prepared: Awaited<ReturnType<typeof preparePhoto>>;
    try {
      prepared = await preparePhoto(file, maxEdge);
    } catch {
      // An iPhone can lose a draft's saved photograph: it shows, but cannot be read.
      await deleteAttachments(uploaded);
      return {
        ok: false,
        error: `${file.name || 'A photograph'} could not be read. Take it out and add it again.`,
      };
    }
    const { blob, ext } = prepared;
    const path = `${folder}/${crypto.randomUUID()}.${ext}`;
    // The small copy beside it, best effort: a tile draws the photograph without one.
    const thumb = await prepareThumb(blob, CHAT_THUMB_EDGE);
    const [{ error }] = await Promise.all([
      storage.upload(path, blob, { contentType: blob.type, upsert: false }),
      thumb
        ? storage
            .upload(thumbPath(path), thumb, { contentType: thumb.type, upsert: false })
            .catch(() => null)
        : null,
    ]);
    if (error) {
      // The refused one's copy may have gone up beside it.
      await deleteAttachments([...uploaded, path]);
      return { ok: false, error: describeError(error, UPLOAD_REFUSAL) };
    }
    uploaded.push(path);
  }
  return { ok: true, value: uploaded };
}

/** Best effort, and silent: the caller has already said what mattered. */
export async function deleteAttachments(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  try {
    await getSupabase()
      .storage.from(CHAT_BUCKET)
      .remove([...paths, ...paths.map(thumbPath)]);
  } catch {
    // Nothing to tell anybody. The file is still behind the read policy.
  }
}

/**
 * The buckets read through signed URLs, one cache for all. `photos` (faces, seeds, logos) from
 * HANDOFF.md "What Home is" step 6, part 2, via `usePhotoUrls` in src/lib/photos.ts.
 */
export type SignedBucket = 'chat' | 'photos' | 'link-previews';

/** Keyed by bucket and path: the same path in two buckets is two files. */
const signed = new Map<string, { url: string; until: number }>();
const cacheKey = (bucket: SignedBucket, path: string) => `${bucket}\n${path}`;

/**
 * Every bucket's URLs outlive a reload.
 *
 * A re-signed URL is a new URL, so the browser downloaded every face again (Peers reload 1,060ms
 * vs 580ms; HANDOFF.md, "Home, step 6"). `photos` is readable by every member anyway, and a link
 * card's picture is its page's public one (2026-12-02). A chat URL opens a private photo, so until
 * 2026-12-10 it stayed in memory; but the store app has no service worker to keep pictures, so
 * every open downloaded every chat photo again. It is kept on the member's own phone now, for its
 * day, like a face. All cleared on sign-out (account.tsx).
 */
const KEPT_KEYS: Partial<Record<SignedBucket, string>> = {
  chat: 'thesciclub.signed-chat',
  photos: 'thesciclub.signed-photos',
  'link-previews': 'thesciclub.signed-link-previews',
};

/** A small copy storage said is not there, remembered for its day (chat since 2026-12-10, so an old
 * photograph without one is not signed again on every open only to learn that). */
const KEPT_MISSING_KEYS: Partial<Record<SignedBucket, string>> = {
  chat: 'thesciclub.missing-chat',
  photos: 'thesciclub.missing-photos',
  'link-previews': 'thesciclub.missing-link-previews',
};

/** Small copies storage refused (not made yet); keyed by bucket+path -> expiry ms. */
const missingCopies = new Map<string, number>();

function restoreKept(bucket: SignedBucket, storedUnder: string): void {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(storedUnder);
  } catch {
    // Private mode, or storage blocked: faces are signed again, as before.
  }
  if (stored) {
    try {
      const now = Date.now();
      const kept = JSON.parse(stored) as Record<string, { url?: unknown; until?: unknown }>;
      for (const [path, hit] of Object.entries(kept)) {
        if (typeof hit.url === 'string' && typeof hit.until === 'number' && hit.until > now) {
          signed.set(cacheKey(bucket, path), { url: hit.url, until: hit.until });
        }
      }
    } catch {
      // Not ours, or damaged. Nothing restored; the next signing writes it again.
    }
  }
  const missingUnder = KEPT_MISSING_KEYS[bucket];
  if (!missingUnder) return;
  let storedMissing: string | null = null;
  try {
    storedMissing = localStorage.getItem(missingUnder);
  } catch {
    // Storage blocked.
  }
  if (!storedMissing) return;
  try {
    const now = Date.now();
    const kept = JSON.parse(storedMissing) as Record<string, unknown>;
    for (const [path, until] of Object.entries(kept)) {
      if (typeof until === 'number' && until > now) {
        missingCopies.set(cacheKey(bucket, path), until);
      }
    }
  } catch {
    // Damaged: missing copies will be discovered again.
  }
}

function saveKept(bucket: SignedBucket): void {
  const storedUnder = KEPT_KEYS[bucket];
  if (!storedUnder) return;
  const now = Date.now();
  const prefix = cacheKey(bucket, '');
  const kept: Record<string, { url: string; until: number }> = {};
  for (const [key, hit] of signed) {
    if (key.startsWith(prefix) && hit.until > now) kept[key.slice(prefix.length)] = hit;
  }
  try {
    localStorage.setItem(storedUnder, JSON.stringify(kept));
  } catch {
    // Storage full or blocked. The URLs still serve this page.
  }
  const missingUnder = KEPT_MISSING_KEYS[bucket];
  if (!missingUnder) return;
  const keptMissing: Record<string, number> = {};
  for (const [key, until] of missingCopies) {
    if (key.startsWith(prefix) && until > now) keptMissing[key.slice(prefix.length)] = until;
  }
  try {
    localStorage.setItem(missingUnder, JSON.stringify(keptMissing));
  } catch {
    // Storage full or blocked.
  }
}

for (const [bucket, storedUnder] of Object.entries(KEPT_KEYS)) {
  restoreKept(bucket as SignedBucket, storedUnder);
}

/**
 * A small copy's path: same folder, so the same storage rules cover it
 * (`u1/profile-1a2b.webp` → `u1/profile-1a2b.thumb.webp`).
 */
export function thumbPath(path: string): string {
  const dot = path.lastIndexOf('.');
  return dot > path.lastIndexOf('/')
    ? `${path.slice(0, dot)}.thumb${path.slice(dot)}`
    : `${path}.thumb`;
}

/** A face’s tiny copy, beside its small one (`u1/profile-1a2b.tiny.webp`). */
export function tinyPath(path: string): string {
  const dot = path.lastIndexOf('.');
  return dot > path.lastIndexOf('/')
    ? `${path.slice(0, dot)}.tiny${path.slice(dot)}`
    : `${path}.tiny`;
}

const isCopy = (path: string) => path.includes('.thumb.') || path.includes('.tiny.');
/** Photographs storage refused, each counted as broken once (a changed photo). */
const refusedPhotos = new Set<string>();

/**
 * A member's face (`<id>/profile-….webp`, `seed/<id>.webp`): the only photo another member can
 * change behind a kept read, so the only one worth re-reading members for.
 */
export function isMemberPhoto(path: string): boolean {
  const [folder, name, ...rest] = path.split('/');
  return (
    rest.length === 0 &&
    folder !== undefined &&
    name !== undefined &&
    (folder === 'seed' || (folder !== 'organizations' && name.startsWith('profile')))
  );
}

/** Whether storage has said this small copy is not there. */
export function copyMissing(bucket: SignedBucket, path: string): boolean {
  const until = missingCopies.get(cacheKey(bucket, path));
  return until !== undefined && until > Date.now();
}

/** For tests, and for a sign-out: nothing signed for one member serves the next. */
export function resetAttachmentUrls(): void {
  signed.clear();
  missingCopies.clear();
  refusedPhotos.clear();
  queued.clear();
  inFlight.clear();
  try {
    for (const storedUnder of Object.values(KEPT_KEYS)) localStorage.removeItem(storedUnder);
    for (const storedUnder of Object.values(KEPT_MISSING_KEYS))
      localStorage.removeItem(storedUnder);
    localStorage.removeItem(KEPT_SWEPT_AT);
  } catch {
    // Nothing was kept where storage is blocked.
  }
  // The pictures themselves, which the service worker keeps (src/lib/kept-pictures.ts), or the
  // store app (src/lib/phone-pictures.ts).
  void forgetKeptPictures();
  void forgetAllOnPhone();
  unkept.clear();
}

/**
 * Drop these paths' URLs, so the next ask signs again (or finds no file), and the pictures the
 * phone kept for them (a face changed, a photograph taken off a message).
 */
export function forgetSignedUrls(bucket: SignedBucket, paths: readonly string[]): void {
  for (const path of paths) {
    signed.delete(cacheKey(bucket, path));
    missingCopies.delete(cacheKey(bucket, path));
    unkept.delete(cacheKey(bucket, path));
  }
  saveKept(bucket);
  void forgetKeptPicturesFor(bucket, paths);
  void forgetOnPhone(paths.map((path) => cacheKey(bucket, path)));
}

/**
 * The photographs a message or a post had and has no longer: removed, or taken out by an edit.
 * Only items in both lists count; one gone from the list may only have scrolled out.
 */
export function picturesTakenOff(
  before: readonly { id: string; attachments: readonly string[] }[],
  after: readonly { id: string; attachments: readonly string[] }[],
): string[] {
  const now = new Map(after.map((item) => [item.id, new Set(item.attachments)]));
  const gone: string[] = [];
  for (const item of before) {
    const still = now.get(item.id);
    if (!still) continue;
    for (const path of item.attachments) if (!still.has(path)) gone.push(path);
  }
  return gone;
}

/** A chat's messages or posts as shown: a photograph taken off one leaves this device. */
export function useForgetTakenOff(
  items: readonly { id: string; attachments: readonly string[] }[],
): void {
  const before = useRef(items);
  useEffect(() => {
    const gone = picturesTakenOff(before.current, items);
    before.current = items;
    if (gone.length > 0) forgetSignedUrls(CHAT_BUCKET, [...gone, ...gone.map(thumbPath)]);
  }, [items]);
}

/** What the cache already holds for these paths, unexpired. */
function cachedUrls(bucket: SignedBucket, paths: readonly string[]): Map<string, string> {
  const now = Date.now();
  const out = new Map<string, string>();
  for (const path of paths) {
    const hit = signed.get(cacheKey(bucket, path));
    if (hit && hit.until > now) out.set(path, hit.url);
  }
  return out;
}

/**
 * Paths asked for before the next event-loop turn, signed in one `createSignedUrls` per bucket,
 * so a screen of faces is one round trip rather than one per face.
 */
const queued = new Map<SignedBucket, { paths: Set<string>; done: Promise<void> }>();
/** A path already being signed is waited on, not asked for twice. */
const inFlight = new Map<string, Promise<void>>();

/**
 * Coalesce sign requests per bucket over one animation frame so cards or
 * avatars mounting in waves across ticks produce one `createSignedUrls` call.
 * Falls back to a short timer if the tab is hidden or rAF is paused.
 */
function scheduleFlush(run: () => void): void {
  if (
    typeof window !== 'undefined' &&
    typeof window.requestAnimationFrame === 'function' &&
    document.visibilityState !== 'hidden'
  ) {
    let done = false;
    const fire = () => {
      if (done) return;
      done = true;
      window.clearTimeout(fallback);
      window.cancelAnimationFrame(frame);
      run();
    };
    const frame = window.requestAnimationFrame(fire);
    const fallback = window.setTimeout(fire, 50);
    return;
  }
  setTimeout(run, 0);
}

function enqueue(bucket: SignedBucket, paths: readonly string[]): Promise<void> {
  let batch = queued.get(bucket);
  if (!batch) {
    const fresh = { paths: new Set<string>(), done: Promise.resolve() };
    fresh.done = new Promise<void>((resolve) => {
      scheduleFlush(() => {
        queued.delete(bucket);
        void sign(bucket, [...fresh.paths]).finally(resolve);
      });
    });
    queued.set(bucket, fresh);
    batch = fresh;
  }
  for (const path of paths) {
    batch.paths.add(path);
    inFlight.set(cacheKey(bucket, path), batch.done);
  }
  return batch.done;
}

async function sign(bucket: SignedBucket, paths: string[]): Promise<void> {
  const now = Date.now();
  try {
    const { data } = await getSupabase()
      .storage.from(bucket)
      .createSignedUrls(paths, SIGNED_FOR_SECONDS[bucket]);
    for (const row of data ?? []) {
      // A refused path has no URL and is not drawn, as if deleted.
      if (row.signedUrl && row.path) {
        signed.set(cacheKey(bucket, row.path), {
          url: row.signedUrl,
          until: now + SIGNED_FOR_SECONDS[bucket] * 1000 - SPARE_MS,
        });
      } else if (row.path && isCopy(row.path)) {
        missingCopies.set(
          cacheKey(bucket, row.path),
          now + SIGNED_FOR_SECONDS[bucket] * 1000 - SPARE_MS,
        );
      } else if (
        row.path &&
        bucket === 'photos' &&
        isMemberPhoto(row.path) &&
        !refusedPhotos.has(row.path)
      ) {
        // Likely another member's old file, deleted by a change: read again.
        refusedPhotos.add(row.path);
        signed.delete(cacheKey(bucket, row.path));
        photoBroke();
      }
    }
  } catch {
    // Offline or failed: initials or the tile are drawn; the next ask tries again.
  } finally {
    for (const path of paths) inFlight.delete(cacheKey(bucket, path));
  }
  saveKept(bucket);
}

async function signUrls(bucket: SignedBucket, paths: string[]): Promise<Map<string, string>> {
  const now = Date.now();
  const waits = new Set<Promise<void>>();
  const missing: string[] = [];
  for (const path of paths) {
    const key = cacheKey(bucket, path);
    const hit = signed.get(key);
    const refusedUntil = missingCopies.get(key);
    if ((hit && hit.until > now) || (refusedUntil !== undefined && refusedUntil > now)) continue;
    const pending = inFlight.get(key);
    if (pending) waits.add(pending);
    else missing.push(path);
  }
  if (missing.length > 0) waits.add(enqueue(bucket, missing));
  await Promise.all(waits);
  return cachedUrls(bucket, paths);
}

const NONE = new Map<string, string>();

/** Pictures the store app could not keep (a download refused): drawn from their signed URL. */
const unkept = new Set<string>();
/** Told when a kept copy would not draw, so the screens showing it look again. */
const redrawers = new Set<(failed: ReadonlySet<string>) => void>();
let sweepStarted = false;

/**
 * A copy this device kept would not draw: let it go, and draw these paths from their signed URLs
 * for the rest of this page's life. The file itself is fine, so nothing else is read again.
 */
export function drawFromStorage(bucket: SignedBucket, paths: readonly string[]): void {
  const failed = new Set(paths.map((path) => cacheKey(bucket, path)));
  for (const key of failed) unkept.add(key);
  void forgetKeptPicturesFor(bucket, paths);
  void forgetOnPhone([...failed]);
  for (const redraw of redrawers) redraw(failed);
}

/**
 * Asks storage again for pictures this device keeps, a hundred at a time; answers those it
 * refused. Refreshes their signed URLs on the way. Nothing is answered for a bucket it could not
 * ask (offline), so nothing is dropped for that.
 */
async function refusedByStorage(keys: string[]): Promise<string[]> {
  const byBucket = new Map<SignedBucket, string[]>();
  for (const key of keys) {
    const [bucket, path] = key.split('\n') as [SignedBucket, string | undefined];
    if (!path || !(bucket in SIGNED_FOR_SECONDS)) continue;
    byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), path]);
  }
  const refused: string[] = [];
  for (const [bucket, paths] of byBucket) {
    for (let at = 0; at < paths.length; at += 100) {
      const now = Date.now();
      const { data, error } = await getSupabase()
        .storage.from(bucket)
        .createSignedUrls(paths.slice(at, at + 100), SIGNED_FOR_SECONDS[bucket]);
      if (error) continue;
      for (const row of data) {
        if (!row.path) continue;
        if (row.signedUrl) {
          signed.set(cacheKey(bucket, row.path), {
            url: row.signedUrl,
            until: now + SIGNED_FOR_SECONDS[bucket] * 1000 - SPARE_MS,
          });
        } else {
          refused.push(cacheKey(bucket, row.path));
        }
      }
    }
    saveKept(bucket);
  }
  return refused;
}

/** This device's kept copy of a path, if this page has drawn it already. */
function keptNow(native: boolean, bucket: SignedBucket, path: string): string | undefined {
  const at = cacheKey(bucket, path);
  return native ? phonePictureUrl(at) : keptPictureUrl(at);
}

/**
 * What to draw for each path: the kept copy where there is one; otherwise its signed URL — on the
 * website, whose service worker downloads and keeps it, but in the store app only for a picture
 * that could not be kept, so no <img> downloads a picture the page is already downloading.
 */
function toDraw(
  native: boolean,
  bucket: SignedBucket,
  paths: readonly string[],
  urls: Map<string, string>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const path of paths) {
    const kept = keptNow(native, bucket, path);
    const url = urls.get(path);
    if (kept) out.set(path, kept);
    else if (url && (!native || unkept.has(cacheKey(bucket, path)))) out.set(path, url);
  }
  return out;
}

const KEPT_SWEPT_AT = 'thesciclub.kept-swept';

/** Whether the website's once-a-day check is due; marks it done if so. */
function webSweepDue(now = Date.now()): boolean {
  try {
    if (now - Number(localStorage.getItem(KEPT_SWEPT_AT) ?? 0) < 24 * 3600 * 1000) return false;
    localStorage.setItem(KEPT_SWEPT_AT, String(now));
    return true;
  } catch {
    return false;
  }
}

/** The once-a-day check of what this device keeps, ten seconds after the first pictures. */
function startSweep(native: boolean): void {
  if (sweepStarted) return;
  sweepStarted = true;
  setTimeout(() => {
    if (native) void sweepPhone(refusedByStorage);
    else if (webSweepDue()) void sweepKeptPictures(refusedByStorage);
  }, 10_000);
}

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '';

/**
 * URLs to draw the paths given with, as they arrive; a path with none is absent.
 *
 * A picture this device keeps (the website's service worker, src/lib/kept-pictures.ts; the store
 * app's own store, src/lib/phone-pictures.ts) is drawn straight from it, without asking storage
 * to sign it first (the owner, 2026-12-10: the member has seen it already, and waiting on the slow
 * database held the screen up). Only what is not kept is signed, to be downloaded once. Cached
 * signed URLs are there on the first render, so a face does not blink to its initials.
 *
 * `keep` false only signs, and draws what is kept already: for a screen that warms URLs for
 * another, and for photographs still far off screen, which the store app does not download
 * before they are near.
 */
export function useAttachmentUrls(
  paths: readonly string[],
  bucket: SignedBucket = CHAT_BUCKET,
  { keep = true }: { keep?: boolean } = {},
): Map<string, string> {
  // Keyed on the paths themselves: the array is a new identity every render.
  const key = useContext(MediaReady) ? paths.join('\n') : '';
  const native = isNative();
  const [arrived, setArrived] = useState<{ key: string; urls: Map<string, string> }>(() => ({
    key,
    urls: key ? cachedUrls(bucket, key.split('\n')) : NONE,
  }));
  /** Bumped as kept pictures become ready, so they are drawn as they come. */
  const [ready, setReady] = useState(0);
  /** Bumped when a kept copy of one of these would not draw, so they are signed. */
  const [round, setRound] = useState(0);

  const urls = !key
    ? NONE
    : arrived.key === key
      ? arrived.urls
      : cachedUrls(bucket, key.split('\n'));
  // biome-ignore lint/correctness/useExhaustiveDependencies: `ready` and `round` are the signals to look again.
  const drawing = useMemo(
    () => (key ? toDraw(native, bucket, key.split('\n'), urls) : NONE),
    [native, bucket, key, urls, ready, round],
  );
  /** What is on the screen now, for the look below to compare with. */
  const onScreen = useRef(drawing);
  useEffect(() => {
    onScreen.current = drawing;
  }, [drawing]);

  useEffect(() => {
    if (!key) return;
    const mine = key.split('\n').map((path) => cacheKey(bucket, path));
    const redraw = (failed: ReadonlySet<string>) => {
      if (mine.some((at) => failed.has(at))) setRound((n) => n + 1);
    };
    redrawers.add(redraw);
    return () => {
      redrawers.delete(redraw);
    };
  }, [key, bucket]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` is the signal to ask again.
  useEffect(() => {
    if (!key) return;
    // Asked after each await, as a call: a plain flag reads to the linter as never changing.
    const life = { live: true };
    const gone = () => !life.live;
    const all = key.split('\n');
    void (async () => {
      startSweep(native);
      // Kept since this was drawn (another card's download): nothing below would tell it.
      const late = all.some((path) => {
        const kept = keptNow(native, bucket, path);
        return kept !== undefined && onScreen.current.get(path) !== kept;
      });
      if (late) setReady((n) => n + 1);
      // 1. What this device keeps, looked up on the device. The website needs no lookup for a
      //    path with a signed URL still good: its worker answers that URL from the kept copy.
      const signedNow = cachedUrls(bucket, all);
      const look = all.filter(
        (path) =>
          !keptNow(native, bucket, path) &&
          !unkept.has(cacheKey(bucket, path)) &&
          (native || !signedNow.has(path)),
      );
      const found = await Promise.all(
        look.map((path) =>
          native
            ? findOnPhone(cacheKey(bucket, path))
            : findKeptPicture(cacheKey(bucket, path), keptAddress(SUPABASE_URL, bucket, path)),
        ),
      );
      if (gone()) return;
      if (found.some(Boolean)) setReady((n) => n + 1);
      // 2. The rest are signed, to be downloaded (and kept) once.
      const rest = all.filter((path) => !keptNow(native, bucket, path));
      if (rest.length === 0) return;
      const urls = await signUrls(bucket, rest);
      if (gone()) return;
      setArrived({ key, urls });
      if (!native || !keep) return;
      for (const [path, url] of urls) {
        const at = cacheKey(bucket, path);
        if (phonePictureUrl(at) || unkept.has(at)) continue;
        void keepOnPhone(at, url).then((kept) => {
          if (!kept) unkept.add(at);
          if (!gone()) setReady((n) => n + 1);
        });
      }
    })();
    return () => {
      life.live = false;
    };
  }, [key, bucket, native, keep, round]);

  return drawing;
}

/**
 * Each photograph's small copy, signed on its own. A photograph with no copy
 * (uploaded before copies were made) falls back to signing the photograph
 * itself once storage refuses the copy; `full` holds those fallback URLs.
 * Callers that open a full-size viewer sign the photograph when it opens.
 */
export function useSmallCopies(
  paths: readonly string[],
  bucket: SignedBucket = CHAT_BUCKET,
  options: { keep?: boolean } = {},
): { small: Map<string, string>; full: Map<string, string> } {
  const thumbs = useAttachmentUrls(
    paths.map((path) => thumbPath(path)),
    bucket,
    options,
  );
  const withoutThumb = paths.filter((path) => copyMissing(bucket, thumbPath(path)));
  const full = useAttachmentUrls(withoutThumb, bucket, options);
  const small = new Map<string, string>();
  for (const path of paths) {
    const copy = thumbPath(path);
    const url = thumbs.get(copy) ?? (copyMissing(bucket, copy) ? full.get(path) : undefined);
    if (url) small.set(path, url);
  }
  return { small, full };
}

/**
 * Each photograph’s tiny copy, for a face drawn as a tile. Only the tiny copy is
 * signed up front; a photograph with no tiny copy yet (uploaded before 2026-12-02
 * and not remade) falls back to signing its small copy, and one with neither to
 * the photograph itself.
 */
export function useTinyCopies(
  paths: readonly string[],
  bucket: SignedBucket = CHAT_BUCKET,
  options: { keep?: boolean } = {},
): Map<string, string> {
  const tinies = useAttachmentUrls(
    paths.map((path) => tinyPath(path)),
    bucket,
    options,
  );
  const withoutTiny = paths.filter((path) => copyMissing(bucket, tinyPath(path)));
  const thumbs = useAttachmentUrls(
    withoutTiny.map((path) => thumbPath(path)),
    bucket,
    options,
  );
  const neither = withoutTiny.filter((path) => copyMissing(bucket, thumbPath(path)));
  const photographs = useAttachmentUrls(neither, bucket, options);
  const tiny = new Map<string, string>();
  for (const path of paths) {
    const url =
      tinies.get(tinyPath(path)) ??
      (copyMissing(bucket, tinyPath(path)) ? thumbs.get(thumbPath(path)) : undefined) ??
      photographs.get(path);
    if (url) tiny.set(path, url);
  }
  return tiny;
}
