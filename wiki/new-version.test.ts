import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import file from './public/new-version.js?raw';

/** The file itself, as a page runs it, with a page's scripts that are there from the given look on. */
function open(goodFrom: number) {
  const script = document.createElement('script');
  script.src = 'https://wiki.test/assets/index-old.js';
  let heard: ((event: { target: unknown }) => void) | undefined;
  let looks = 0;
  const reload = vi.fn();
  const fetched = (address: string) => {
    if (address.startsWith('https:')) {
      looks += 1;
      const text = '<script type="module" src="/assets/index-new.js"></script>';
      return Promise.resolve({ text: () => Promise.resolve(text) });
    }
    const headers = new Headers({ 'Content-Type': 'text/javascript' });
    return Promise.resolve({ ok: looks >= goodFrom, headers });
  };
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- our own file, given a page of ours
  const run = new Function('location', 'fetch', 'addEventListener', file) as (
    ...given: unknown[]
  ) => void;
  run(
    { href: 'https://wiki.test/sport/rowing', origin: 'https://wiki.test', reload },
    fetched,
    (_: string, listener: typeof heard) => {
      heard = listener;
    },
  );
  heard?.({ target: script });
  return reload;
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
});
afterEach(() => vi.useRealTimers());

it('loads a page whose scripts are gone again once the new ones are there, and only once', async () => {
  const early = open(3);
  await vi.advanceTimersByTimeAsync(6_000);
  expect(early).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(300_000);
  expect(early).toHaveBeenCalledTimes(1);

  // The page it loaded is broken as well: it is left as it is.
  sessionStorage.setItem('wiki-reloaded', String(Date.now()));
  const again = open(0);
  await vi.advanceTimersByTimeAsync(300_000);
  expect(again).not.toHaveBeenCalled();
});
