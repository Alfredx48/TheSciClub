import { localeNow } from './languages/words';

/** Days as YYYY-MM-DD, compared as words, so no time zone can move one. */

/** Today where the reader is. */
export function today(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

const at = (day: string) => new Date(`${day}T12:00:00Z`);
const words = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(localeNow(), { timeZone: 'UTC', ...options });

/** In French the first of a month is "1er janvier", which browsers write as "1 janvier". */
const withFirst = (date: string) =>
  localeNow().startsWith('fr') ? date.replace(/(?<!\d)1(?=\s?[–\p{Ll}])/gu, '1er') : date;

export const dayWords = (day: string): string =>
  withFirst(words({ month: 'long', day: 'numeric', year: 'numeric' }).format(at(day)));

/**
 * "February 25 – 28, 2027". Browsers differ in how thin the spaces around the dash are, and the
 * page must come out as it was written at build time.
 */
export const rangeWords = (from: string, to: string): string =>
  withFirst(
    words({ month: 'long', day: 'numeric', year: 'numeric' })
      .formatRange(at(from), at(to))
      .replace(/\s/g, ' ')
      // Browsers write an Italian range as "01–06 febbraio".
      .replace(/(?<!\d)0(?=\d)/g, ''),
  );

/** As a heading: many languages write their months small. */
export const monthAndYear = (day: string): string =>
  words({ month: 'long', year: 'numeric' })
    .format(at(day))
    .replace(/^\p{Ll}/u, (first) => first.toUpperCase());

export const monthOf = (day: string): string => words({ month: 'short' }).format(at(day));
/** Its first letter, where there is no room for more. */
export const monthLetter = (day: string): string => words({ month: 'narrow' }).format(at(day));
export const dayOf = (day: string): string => words({ day: 'numeric' }).format(at(day));

/** In English, as the other texts are: languages/when.ts writes days and hours in the others. */
export const weekdayWords = (day: string): string =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' }).format(at(day));
/** "18:30" as "6:30 pm". */
export function clockWords(time: string): string {
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  const minutes = minute ? `:${String(minute).padStart(2, '0')}` : '';
  return `${hour % 12 || 12}${minutes} ${hour < 12 ? 'am' : 'pm'}`;
}
export const shortDay = (day: string): string =>
  words({ month: 'short', day: 'numeric' }).format(at(day));

export interface Window {
  opens: string;
  closes: string;
}

/** The window that is open now, or else the next one to open. */
export function nextWindow(
  windows: readonly Window[],
  day: string,
): (Window & { open: boolean }) | null {
  const [next] = windows
    .filter(({ closes }) => closes >= day)
    .toSorted((a, b) => a.opens.localeCompare(b.opens));
  return next ? { ...next, open: next.opens <= day } : null;
}

/** Times of day written one way, "10 am to 2 pm", however they were typed: "10AM", "6-9 PM". */
export const timeWords = (text: string): string =>
  text
    .replace(
      /(\d)\s?([AaPp])(?:\.[Mm]\.|[Mm]\b)/g,
      (_, digit: string, half: string) => `${digit} ${half.toLowerCase()}m`,
    )
    .replace(
      /\b(\d{1,2}(?::\d\d)?)(\s[ap]m)?\s?[-–]\s?((?!00)\d{1,2}(?::\d\d)?\s[ap]m)\b/g,
      '$1$2 to $3',
    );
