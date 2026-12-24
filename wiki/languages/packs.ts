import { type LanguageId, languageIn } from './languages';

/**
 * Cloudflare holds 20,000 files, and a language has thousands of pages. So those of the other
 * languages are put many to a file, each compressed by itself, and the Worker
 * (cloudflare/wiki/worker.ts) hands out the one that is asked for. English is a file per page.
 *
 * A pack is the length of its list, the list (where each page begins, and how long it is), and
 * the pages.
 */
const PACKS = 256;
const HEAD = 4;

type List = Readonly<Record<string, readonly [from: number, length: number]>>;

/** The pack a page is in, by its address without the language, such as `/org/borp`. */
export function packOf(language: LanguageId, rest: string): string {
  let hash = 0;
  for (const letter of rest) hash = (hash * 31 + (letter.codePointAt(0) ?? 0)) % 1_000_003;
  return `/packs/${language}/${hash % PACKS}.bin`;
}

export function packed(pages: ReadonlyMap<string, Uint8Array>): Uint8Array {
  let from = 0;
  const list: Record<string, readonly [number, number]> = {};
  for (const [rest, { length }] of pages) {
    list[rest] = [from, length];
    from += length;
  }
  const words = new TextEncoder().encode(JSON.stringify(list));
  const pack = new Uint8Array(HEAD + words.length + from);
  new DataView(pack.buffer).setUint32(0, words.length);
  pack.set(words, HEAD);
  let at = HEAD + words.length;
  for (const page of pages.values()) {
    pack.set(page, at);
    at += page.length;
  }
  return pack;
}

export function pageIn(pack: ArrayBuffer, rest: string): Uint8Array<ArrayBuffer> | null {
  const length = new DataView(pack).getUint32(0);
  const list = JSON.parse(new TextDecoder().decode(new Uint8Array(pack, HEAD, length))) as List;
  const place = Object.hasOwn(list, rest) ? list[rest] : undefined;
  return place ? new Uint8Array(pack, HEAD + length + place[0], place[1]) : null;
}

/** The one address of a page: `/pl/` for the front page, and no ending or slash on the others. */
export function tidy(pathname: string): string {
  const { language, rest } = languageIn(pathname);
  const page = rest.replace(/(?:\/index)?(?:\.html)?\/*$/, '');
  return `/${language}${page || '/'}`;
}
