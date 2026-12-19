import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  forgetAllOnPhone,
  keepOnPhone,
  resetPhonePicturesForTests,
  sweepPhone,
  UNSEEN_FOR_MS,
} from '@/lib/phone-pictures';

/**
 * The store app's own copies (src/lib/phone-pictures.ts): each picture downloaded once, kept
 * across starts, and gone on sign-out or when storage refuses it.
 */

const picture = () =>
  new Response(new Blob([new Uint8Array([1, 2, 3])], { type: 'image/webp' }), {
    status: 200,
    headers: { 'content-type': 'image/webp' },
  });
let made = 0;

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(picture())),
  );
  URL.createObjectURL = vi.fn(() => `blob:kept-${++made}`);
  URL.revokeObjectURL = vi.fn();
  resetPhonePicturesForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const A = 'chat\nthreads/t/a.thumb.webp';
const B = 'photos\nu1/profile-1.tiny.webp';

it('downloads a picture once and draws it from the phone after the app starts again', async () => {
  expect(await keepOnPhone(A, 'https://storage/sign/a?token=1', false)).toBeNull();
  expect(fetch).not.toHaveBeenCalled();

  expect(await keepOnPhone(A, 'https://storage/sign/a?token=1')).toMatch(/^blob:/);
  expect(fetch).toHaveBeenCalledTimes(1);

  resetPhonePicturesForTests();
  // A new signature is a new URL; the picture is the same, and is not downloaded again.
  expect(await keepOnPhone(A, 'https://storage/sign/a?token=2', false)).toMatch(/^blob:/);
  expect(await keepOnPhone(A, 'https://storage/sign/a?token=3')).toMatch(/^blob:/);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('keeps nothing storage refused', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(new Response('no', { status: 400 }));
  expect(await keepOnPhone(A, 'https://storage/sign/a')).toBeNull();
  expect(await keepOnPhone(A, 'https://storage/sign/a', false)).toBeNull();
});

it('leaves nothing for the next member on sign-out, nor a download that finishes after it', async () => {
  await keepOnPhone(A, 'https://storage/sign/a');
  let finish: (response: Response) => void = () => undefined;
  vi.mocked(fetch).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const late = keepOnPhone(B, 'https://storage/sign/b');
  await forgetAllOnPhone();
  finish(picture());
  expect(await late).toBeNull();

  resetPhonePicturesForTests();
  expect(await keepOnPhone(A, 'https://storage/sign/a', false)).toBeNull();
  expect(await keepOnPhone(B, 'https://storage/sign/b', false)).toBeNull();
});

it('once a day, lets go of what storage now refuses and what has not been shown for two weeks', async () => {
  const start = Date.now();
  await keepOnPhone(A, 'https://storage/sign/a');
  await keepOnPhone(B, 'https://storage/sign/b');
  const asked: string[][] = [];

  // Two days on: both are asked about again; storage refuses B (left the chat, file gone).
  await sweepPhone(
    (keys) => {
      asked.push(keys);
      return Promise.resolve(keys.filter((key) => key === B));
    },
    start + 2 * 24 * 3600 * 1000,
  );
  expect(asked.map((keys) => [...keys].sort())).toEqual([[A, B].sort()]);
  resetPhonePicturesForTests();
  expect(await keepOnPhone(B, 'https://storage/sign/b', false)).toBeNull();
  expect(await keepOnPhone(A, 'https://storage/sign/a', false)).toMatch(/^blob:/);

  // Not again the same day.
  await sweepPhone((keys) => Promise.resolve(keys), start + 2 * 24 * 3600 * 1000 + 1000);
  resetPhonePicturesForTests();
  expect(await keepOnPhone(A, 'https://storage/sign/a', false)).toMatch(/^blob:/);

  // Unseen for over two weeks (a removed message's photo): gone without asking.
  const later = start + 4 * 24 * 3600 * 1000 + UNSEEN_FOR_MS;
  await sweepPhone(() => Promise.resolve([]), later);
  resetPhonePicturesForTests();
  expect(await keepOnPhone(A, 'https://storage/sign/a', false)).toBeNull();
});

// Home and Peers in the iPhone app, 2026-12-18 and 19: pictures downloaded, yet not drawn until
// the app was opened again.
it('draws a downloaded picture without waiting for the phone to finish saving it', async () => {
  const request = (result: unknown) => {
    const made: { result: unknown; onsuccess?: () => void } = { result };
    queueMicrotask(() => made.onsuccess?.());
    return made;
  };
  const transaction = (_: string, mode: string) => {
    const tx: { oncomplete?: () => void; objectStore: () => unknown } = {
      objectStore: () => ({ get: () => ({ result: undefined }), put: () => ({}) }),
    };
    // A look answers; a write never does.
    if (mode === 'readonly') queueMicrotask(() => tx.oncomplete?.());
    return tx;
  };
  vi.stubGlobal('indexedDB', { open: () => request({ transaction }) });

  const drawn = await Promise.race([
    keepOnPhone(A, 'https://storage/sign/a'),
    new Promise((resolve) => {
      setTimeout(resolve, 200, 'still waiting');
    }),
  ]);
  expect(drawn).toMatch(/^blob:/);
});
