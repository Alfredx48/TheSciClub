export type LanguageId = 'en' | 'de' | 'el' | 'es' | 'fr' | 'it' | 'nl' | 'pl' | 'pt' | 'ru';

interface Language {
  name: string;
  locale: string;
  and: string;
  /** Nouns have a capital letter in the middle of a sentence too. */
  capitals: boolean;
  /** Words that may not stand at the end of a line. */
  held?: RegExp;
}

/** The languages of the wiki. English is at `/`, each of the others under its own name, such as `/fr/`. */
export const LANGUAGES: Readonly<Record<LanguageId, Language>> = {
  en: { name: 'English', locale: 'en-US', and: 'and', capitals: false },
  de: { name: 'Deutsch', locale: 'de-DE', and: 'und', capitals: true },
  el: { name: 'Ελληνικά', locale: 'el-GR', and: 'και', capitals: false },
  es: { name: 'Español', locale: 'es-ES', and: 'y', capitals: false },
  fr: { name: 'Français', locale: 'fr-FR', and: 'et', capitals: false },
  it: { name: 'Italiano', locale: 'it-IT', and: 'e', capitals: false },
  nl: { name: 'Nederlands', locale: 'nl-NL', and: 'en', capitals: false },
  pl: {
    name: 'Polski',
    locale: 'pl-PL',
    and: 'i',
    capitals: false,
    held: /(?<=^|[\s(„])([aiouwz]) /gi,
  },
  pt: { name: 'Português', locale: 'pt-PT', and: 'e', capitals: false },
  ru: {
    name: 'Русский',
    locale: 'ru-RU',
    and: 'и',
    capitals: false,
    held: /(?<=^|[\s(„«])([авикосу]|во|до|за|из|ко|на|не|но|об|от|по|со) /gi,
  },
};
export const LANGUAGE_IDS = Object.keys(LANGUAGES) as LanguageId[];

export const isLanguage = (id: string | null | undefined): id is LanguageId =>
  id !== null && id !== undefined && Object.hasOwn(LANGUAGES, id);

/** The language in an address, and the rest of the address. */
export function languageIn(pathname: string): { language: LanguageId; rest: string } {
  const [, first = '', ...others] = pathname.split('/');
  return first !== 'en' && isLanguage(first)
    ? { language: first, rest: `/${others.join('/')}` }
    : { language: 'en', rest: pathname };
}

/** The first of the visitor's own languages that the wiki has. */
export const preferred = (theirs: readonly string[]): LanguageId =>
  theirs.map((one) => one.toLowerCase().split('-')[0]).find(isLanguage) ?? 'en';
