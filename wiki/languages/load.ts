import { hrefOf, type Page, SITE } from '../address';
import { isApart, type Own, type Share, shareOf } from './apart';
import { LANGUAGE_IDS, type LanguageId, languageIn, preferred } from './languages';
import { addWords, languageNow, setLanguage, type Words } from './words';

/** What every page says, and the names of countries and states. What one page says comes with it. */
const SHARED = import.meta.glob<Words>('./*/{ui,places,search}.json', { import: 'default' });
const CHOSEN = 'wiki-language';
/** In a page's HTML: its own words (written-pages.tsx). */
const OWN = /<script type="application\/json" id="words">(.*?)<\/script>/s;

const has = new Set<Page>();

/** Kept on the visitor's device only. */
export function choose(language: LanguageId) {
  try {
    localStorage.setItem(CHOSEN, language);
  } catch {
    // Not kept: the address still has the language.
  }
}
function chosen(): string | null {
  try {
    return localStorage.getItem(CHOSEN);
  } catch {
    return null;
  }
}

/**
 * Where an English address goes for a visitor who chose another language, or whose browser is in
 * one. An address with a language in it stays: somebody shared it, or a search engine found it.
 */
export function elsewhere({ pathname, search, hash }: Location): string | null {
  if (languageIn(pathname).language !== 'en') return null;
  const theirs = preferred([chosen() ?? '', ...navigator.languages].filter(Boolean));
  return theirs === 'en' ? null : `/${theirs}${pathname}${search}${hash}`;
}

/** The language of the address, ready before the first page is drawn. */
export async function startLanguage(page: Page) {
  const { language } = languageIn(window.location.pathname);
  if (language === 'en') return;
  const load = async (what: string) => (await SHARED[`./${language}/${what}.json`]?.()) ?? {};
  const [ui, places, search] = await Promise.all([load('ui'), load('places'), load('search')]);
  setLanguage(language, ui, places, search);
  const own = document.getElementById('words')?.textContent;
  if (own) {
    addWords(JSON.parse(own) as Words);
    has.add(page);
  } else await wordsFor(page);
}

/** What is asked of one of these files is often asked again, from one organization to the next. */
const shares = new Map<string, Promise<Share>>();
async function ownOf(page: Page): Promise<Own | undefined> {
  const file = shareOf(languageNow(), page);
  const share =
    shares.get(file) ??
    fetch(file).then((answer) => {
      if (!answer.ok) throw new Error(`${file}: ${answer.status}`);
      return answer.json() as Promise<Share>;
    });
  shares.set(file, share);
  try {
    return (await share)[page];
  } catch (error) {
    shares.delete(file);
    throw error;
  }
}

/**
 * Tells a search engine about a page that has no file of its own (apart.ts): what the others have
 * in their HTML (written-pages.tsx). An address that names no page is kept out.
 */
export async function introduce(page: Page) {
  const own = isApart(page) ? await ownOf(page).catch(() => undefined) : undefined;
  const add = (tag: 'meta' | 'link', named: Record<string, string>) => {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(named)) element.setAttribute(name, value);
    document.head.append(element);
  };
  if (!own || own.hidden) {
    add('meta', { name: 'robots', content: 'noindex' });
    return;
  }
  document.querySelector('meta[name="description"]')?.setAttribute('content', own.about);
  add('link', { rel: 'canonical', href: SITE + hrefOf(page) });
  for (const id of LANGUAGE_IDS)
    add('link', { rel: 'alternate', hreflang: id, href: SITE + hrefOf(page, '', id) });
}

/** The words of a page about to be shown. Null where there is nothing to wait for. */
export function wordsFor(page: Page): Promise<void> | null {
  if (languageNow() === 'en' || has.has(page)) return null;
  const words = isApart(page)
    ? ownOf(page).then((own) => own?.words)
    : fetch(hrefOf(page)).then(async (answer) => {
        const own = OWN.exec(await answer.text())?.[1];
        return own ? (JSON.parse(own) as Words) : undefined;
      });
  return words
    .then((own) => {
      if (own) addWords(own);
      has.add(page);
    })
    .catch(() => {
      // Without them the page is shown with its own words in English.
    });
}
