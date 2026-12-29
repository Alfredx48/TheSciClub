import type { Page } from '../address';
import { LANGUAGE_IDS, type LanguageId } from './languages';
import type { Words } from './words';

/**
 * Cloudflare holds 20,000 files for nothing, and hands them out without counting; whatever runs
 * code there is counted. A language has thousands of pages, so in the languages other than English
 * those of these kinds have no file each. Their addresses all open the language's one page.html
 * (public/_redirects and what `rewrites` adds to it), and the browser draws the page from the words
 * it finds in `shareOf` (load.ts).
 */
const APART: readonly string[] = ['org', 'item', 'maker'];
const kindOf = (page: Page) => page.split('=')[0] ?? '';
export const isApart = (page: Page): boolean => APART.includes(kindOf(page));

/** What such a page has of its own in a language. */
export interface Own {
  words: Words;
  /** For search engines. */
  about: string;
  /** Not for search engines. */
  hidden?: true;
}
export type Share = Readonly<Partial<Record<Page, Own>>>;

/** Few enough files, each small enough to wait for on a phone. */
const SHARES = 128;

/** The file with a page's words, which it shares with some others. */
export function shareOf(language: LanguageId, page: Page): string {
  let hash = 0;
  for (const letter of page) hash = (hash * 31 + (letter.codePointAt(0) ?? 0)) % 1_000_003;
  return `/words/${language}/${hash % SHARES}.json`;
}

/** The one file for all of them. */
export const PAGE = 'page';

/** For Cloudflare's _redirects: 200 keeps the address, and answers with the other file. */
export const rewrites = (): string =>
  LANGUAGE_IDS.filter((id) => id !== 'en')
    .flatMap((id) => APART.map((kind) => `/${id}/${kind}/* /${id}/${PAGE} 200\n`))
    .join('');
