import { createElement, Fragment, isValidElement, type ReactNode } from 'react';
import { LANGUAGES, type LanguageId } from './languages';
import { whenIn } from './when';

/**
 * The wiki in other languages (README.md). Its pages and data are written in English, and every
 * text is looked up by its English words as it is put on the page (jsx-runtime.ts). What has no
 * translation yet, or was changed since, shows in English.
 *
 * In a key, `{n}` stands for a number, `{p}` for a price, `{d}` for a website, `{x}` for any words,
 * which are looked up themselves, and `<0>` for a link or other element inside the text. A translation can move them.
 */
export type Translation = string | Readonly<Partial<Record<Intl.LDMLPluralRule, string>>>;
export type Words = Readonly<Record<string, Translation>>;

interface Pattern {
  key: string;
  is: RegExp;
  /** The longest piece of plain text in it: without that there is no need to try. */
  has: string;
  holes: readonly string[];
  to: Translation;
}

let language: LanguageId = 'en';
let entries = new Map<string, Translation>();
let patterns: Pattern[] = [];
let places = new Map<string, string>();
/** What people type, and its name in English, the longest first. */
let searched: (readonly [string, string])[] = [];
let known = new Map<string, string | null>();
/** Set at build time, to learn what a page uses and what it lacks. */
let watch: { used: Set<string>; missed: Set<string> } | null = null;

const HOLE = /\{([npdx])\}/g;
const HOLES: Readonly<Record<string, string>> = {
  n: String.raw`(\d(?:[\d.,\u00a0\u202f]*\d)?)`,
  p: String.raw`((?:US|CA|A|NZ)?[$€£¥]\s?\d(?:[\d.,]*\d)?|\d(?:[\d.,\u00a0\u202f]*\d)?[\u00a0\u202f\s]?(?:[$€£¥]|zł|kr|CHF)[A-Z]{0,2})`,
  d: String.raw`((?:[\w-]+\.)+[a-z]{2,}(?:/\S*)?)`,
  x: '(.+?)',
};
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

function patternOf(key: string, to: Translation): Pattern {
  const parts = key.split(HOLE);
  const holes = parts.filter((_, n) => n % 2 === 1);
  const text = parts.filter((_, n) => n % 2 === 0);
  return {
    key,
    is: new RegExp(
      `^${parts.map((part, n) => (n % 2 === 1 ? HOLES[part] : escaped(part))).join('')}$`,
      's',
    ),
    has: text.toSorted((a, b) => b.length - a.length)[0] ?? '',
    holes,
    to,
  };
}

export const languageNow = (): LanguageId => language;
/** For dates and numbers. */
export const localeNow = (): string => LANGUAGES[language].locale;

export function setLanguage(
  next: LanguageId,
  words: Words = {},
  named: Words = {},
  search: Words = {},
) {
  language = next;
  entries = new Map();
  patterns = [];
  places = new Map(Object.entries(named).map(([name, to]) => [name, formOf(to)]));
  searched = [
    ...Object.entries(search).map(([theirs, english]) => [plain(theirs), formOf(english)] as const),
    ...[...places].map(([english, theirs]) => [plain(theirs), english] as const),
  ]
    .filter(([theirs, english]) => theirs !== plain(english))
    .toSorted(([a], [b]) => b.length - a.length);
  addWords(words);
}

/** In small letters, without accents and signs. */
export const plain = (words: string) =>
  words
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
    .toLowerCase()
    .trim();

/** What somebody searches for, with the sports, equipment and countries by their English names. */
export function inEnglish(asked: string): string {
  if (searched.length === 0) return asked;
  let words = ` ${plain(asked)} `;
  for (const [theirs, english] of searched) words = words.replace(` ${theirs} `, ` ${english} `);
  return words.trim();
}

/** More of the same language: what one page says, besides what they all do. */
export function addWords(words: Words) {
  for (const [key, to] of Object.entries(words)) {
    if (entries.has(key)) continue;
    entries.set(key, to);
    if (key.search(HOLE) >= 0) patterns.push(patternOf(key, to));
  }
  // The most particular first.
  patterns.sort((a, b) => b.has.length - a.has.length);
  known = new Map();
}

export function watching(next: typeof watch) {
  watch = next;
  known = new Map();
}

/** Begins with a small letter, and is no month with its year. */
const IN_A_SENTENCE = /^\p{Ll}(?!.*\d{4}$)/u;

const numberIn = (text: string) => Number(text.replace(/[^\d.]/g, ''));
const money = (text: string) => {
  const dollars = /^\$\s?([\d,]+)$/.exec(text)?.[1];
  return dollars
    ? numberIn(dollars)
        .toLocaleString(localeNow(), {
          style: 'currency',
          currency: 'USD',
          maximumFractionDigits: 0,
        })
        // French, Spanish and Portuguese say whose dollars. The texts just write "$".
        .replace(/US\$|\$US/, '$')
    : text;
};
/** "1,234" and "1.5", as the data and the pages write them. */
const count = (text: string) =>
  /^\d{1,3}(,\d{3})+$/.test(text)
    ? numberIn(text).toLocaleString(localeNow())
    : /^\d+\.\d+$/.test(text)
      ? text.replace('.', (1.5).toLocaleString(localeNow()).charAt(1))
      : text;

const formOf = (to: Translation, n = 1): string =>
  typeof to === 'string'
    ? to
    : (to[new Intl.PluralRules(localeNow()).select(n)] ?? to.other ?? Object.values(to)[0] ?? '');

function byPattern(text: string): string | null {
  for (const { key, is, has, holes, to } of patterns) {
    if (!text.includes(has)) continue;
    const found = is.exec(text)?.slice(1);
    if (!found) continue;
    // Words of a sentence and not a name: half of a sentence is not translated by itself.
    if (found.some((words, n) => holes[n] === 'x' && IN_A_SENTENCE.test(words) && !lookUp(words)))
      continue;
    watch?.used.add(key);
    const first = found[holes.indexOf('n')];
    const filled = found.map((words, n) =>
      holes[n] === 'x'
        ? translate(words)
        : holes[n] === 'p'
          ? money(words)
          : holes[n] === 'n'
            ? count(words)
            : words,
    );
    let next = 0;
    // `{1}` names the second of them, where the order is another one.
    return formOf(to, first ? numberIn(first) : 1).replace(
      /\{(?:[npdx]|(\d))\}/g,
      (_, which?: string) => filled[which ? Number(which) : next++] ?? '',
    );
  }
  return null;
}

/** "Denver, Colorado": the town stays, and the state or the country has another name. */
function byPlace(text: string): string | null {
  const parts = text.split(', ');
  let n = parts.length;
  while (n > 0 && places.has(parts[n - 1] ?? '')) n--;
  return n === parts.length
    ? null
    : parts.map((part, i) => (i < n ? part : places.get(part))).join(', ');
}

/** Two or more that are known: "Boccia, track and field and swimming". */
function byPieces(text: string): string | null {
  for (const between of ['; ', ' · ', ', ']) {
    if (!text.includes(between)) continue;
    const pieces = text.split(between).map(lookUp);
    if (pieces.every((piece) => piece !== null)) return pieces.join(between);
  }
  // The "and" may be part of a name: each is tried as the one between two names.
  for (const { index } of text.matchAll(/ and /g)) {
    const last = lookUp(text.slice(index + 5));
    const before = last === null ? null : lookUp(text.slice(0, index));
    if (before !== null) return `${before} ${LANGUAGES[language].and} ${last}`;
  }
  return null;
}

const lowered = (text: string) => text.charAt(0).toLocaleLowerCase() + text.slice(1);
const raised = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

function exactly(text: string): string | null {
  const to = entries.get(text);
  if (to === undefined) return null;
  watch?.used.add(text);
  return formOf(to);
}

/** The translation of these words, or null where there is none. */
function lookUp(text: string): string | null {
  // At build time each page learns its own words, so nothing is remembered from the last one.
  const before = watch ? undefined : known.get(text);
  if (before !== undefined) return before;
  let found = exactly(text);
  if (found === null && raised(text) !== text) {
    // Named in the middle of a sentence. German writes its nouns the same way there.
    const named = exactly(raised(text));
    found = named !== null && !LANGUAGES[language].capitals ? lowered(named) : named;
  }
  if (found === null && lowered(text) !== text) {
    const named = exactly(lowered(text));
    found = named === null ? null : raised(named);
  }
  const { locale, and } = LANGUAGES[language];
  found ??=
    byPattern(text) ??
    byPlace(text) ??
    whenIn(text, { locale, and, wordsOf: (part) => exactly(`(when) ${part}`) ?? lookUp(part) }) ??
    byPieces(text);
  const { held } = LANGUAGES[language];
  if (held) found = found?.replace(held, '$1\u00a0') ?? null;
  known.set(text, found);
  return found;
}

const HAS_WORDS = /\p{L}{2}/u;

/** These words in the language of the page. */
export function translate(text: string): string {
  if (language === 'en') return text;
  if (!HAS_WORDS.test(text)) return money(count(text));
  const [, before = '', core = '', after = ''] = /^(\s*)(.*?)(\s*)$/s.exec(text) ?? [];
  const found = lookUp(core.replace(/\s+/g, ' '));
  if (found === null) watch?.missed.add(core.replace(/\s+/g, ' '));
  return found === null ? text : `${before}${found}${after}`;
}

type Piece = string | number | Exclude<ReactNode, string | number>;
const isText = (piece: ReactNode): piece is string | number =>
  typeof piece === 'string' || typeof piece === 'number';
const isNothing = (piece: Piece) =>
  piece === null || piece === undefined || typeof piece === 'boolean';

/** One piece by itself. Punctuation before it, as in ". Bring a helper", stays. */
function alone(piece: string | number): string {
  const text = String(piece);
  const mark = /^[\s.,:;·(–-]+/.exec(text)?.[0] ?? '';
  return mark + translate(text.slice(mark.length));
}

/**
 * What an element has in it. Texts beside each other are one text, with the elements among them
 * as `<0>`, so that a sentence with a link in it is translated as a sentence.
 */
export function translated(children: ReactNode): ReactNode {
  if (language === 'en') return children;
  if (typeof children === 'string') return translate(children);
  if (!Array.isArray(children)) return children;
  const pieces: readonly Piece[] = children;
  if (!pieces.some((piece) => typeof piece === 'string' && HAS_WORDS.test(piece))) return pieces;

  const kept = pieces.map((piece, n): ReactNode => {
    if (isText(piece) || isNothing(piece)) return piece;
    // Keys, so that each stays itself wherever the translation puts it.
    const inner = Array.isArray(piece) ? translated(piece as ReactNode) : piece;
    return createElement(Fragment, { key: isValidElement(piece) ? `e${n}` : `l${n}` }, inner);
  });
  // Elements before and after all of the words are not part of the sentence.
  const texts = pieces.flatMap((piece, n) => (isText(piece) && String(piece).trim() ? [n] : []));
  const from = texts[0] ?? 0;
  const to = (texts.at(-1) ?? 0) + 1;
  const inside: ReactNode[] = [];
  const sentence = pieces
    .slice(from, to)
    .map((piece, n) => {
      if (isNothing(piece)) return '';
      if (isText(piece)) return String(piece);
      inside.push(kept[from + n]);
      return `<${inside.length - 1}>`;
    })
    .join('');
  const [, before = '', core = '', after = ''] = /^(\s*)(.*?)(\s*)$/s.exec(sentence) ?? [];
  const key = core.replace(/\s+/g, ' ');
  const found = lookUp(key);
  const middle: ReactNode[] =
    found === null
      ? kept.slice(from, to).map((piece) => (isText(piece) ? alone(piece) : piece))
      : [
          before,
          ...found.split(/<(\d)>/).map((part, n) => (n % 2 === 1 ? inside[Number(part)] : part)),
          after,
        ].filter((part) => part !== '');
  if (found === null && texts.length > 1) watch?.missed.add(key);
  return [...kept.slice(0, from), ...middle, ...kept.slice(to)];
}
