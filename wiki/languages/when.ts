const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAY = `(${DAYS.join('|')})s?`;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const DATE = new RegExp(String.raw`\b(${MONTHS.join('|')}) (\d{1,2}), (\d{4})\b`, 'g');
/** Stands for a date while the words around it are looked up. */
const A_DATE = '\uE000';
const HOUR = String.raw`(\d{1,2})(?::(\d\d))?`;
const TIMES = new RegExp(
  String.raw`\b${HOUR}(?: (am|pm))? to (?:${HOUR} (am|pm)|(noon|midnight))|\b${HOUR} (am|pm)|\b(noon|midnight)\b`,
  'g',
);
const IS_WHEN = new RegExp(String.raw`\b${DAY}\b|\b\d{1,2}(?::\d\d)? (?:am|pm)\b`);

const clock = (hour: string, minutes = '00', half?: string) =>
  `${(Number(hour) % 12) + (half === 'pm' ? 12 : 0)}:${minutes}`;
const named = (word: string) => (word === 'noon' ? '12:00' : '24:00');

/** "5 to 6:30 pm" is "17:00–18:30". */
function inHours(text: string): string {
  return text.replace(TIMES, (...found) => {
    const [, from, fromMinutes, fromHalf, to, toMinutes, toHalf, toWord, at, atMinutes, half] =
      found as (string | undefined)[];
    if (at) return clock(at, atMinutes, half);
    if (!from) return named(found[0]);
    // "11 to 1 pm" begins in the morning, "5 to 6 pm" does not.
    const crosses =
      toWord !== undefined ||
      (Number(from) % 12) * 60 + Number(fromMinutes ?? 0) >
        (Number(to) % 12) * 60 + Number(toMinutes ?? 0);
    const other = toHalf === 'pm' ? 'am' : 'pm';
    const start = clock(
      from,
      fromMinutes,
      fromHalf ?? (toWord ? (toWord === 'noon' ? 'am' : 'pm') : crosses ? other : toHalf),
    );
    return `${start}–${to ? clock(to, toMinutes, toHalf) : named(String(toWord))}`;
  });
}

/**
 * When a group meets: "Rugby: Tuesdays and Fridays, 6 to 8 pm, except school holidays". The days
 * and the hours need no translation of their own, and the words between them are looked up. Null
 * where one of those is not known.
 */
export function whenIn(
  text: string,
  {
    locale,
    and,
    wordsOf,
  }: { locale: string; and: string; wordsOf: (text: string) => string | null },
): string | null {
  if (!IS_WHEN.test(text)) return null;
  const format = new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' });
  // January 5, 2026, is a Monday.
  const dayNames = DAYS.map((_, n) => format.format(Date.UTC(2026, 0, 5 + n)));
  const written = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' });
  const dates: string[] = [];
  const undated = text.replace(DATE, (_, month: string, day: string, year: string) => {
    dates.push(written.format(Date.UTC(Number(year), MONTHS.indexOf(month), Number(day))));
    return A_DATE;
  });
  const days = inHours(undated)
    .replace(new RegExp(String.raw`\b${DAY} to ${DAY}\b`, 'g'), '$1–$2')
    .replace(/,? and (?=\d|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day)/g, ` ${and} `);
  const unknown: string[] = [];
  const words = days
    .split(new RegExp(String.raw`(\b${DAY}\b|\d[\d:–]*|[;,.:()–] ?)`))
    // Each day is in there twice, the second time by itself.
    .filter((_, n) => n % 3 !== 2)
    .map((part) => {
      const [, before = '', core = '', after = ''] = /^(\s*)(.*?)(\s*)$/s.exec(part) ?? [];
      const day = DAYS.indexOf(core.replace(/s$/, ''));
      if (day >= 0) return `${before}${dayNames[day] ?? ''}${after}`;
      if (!/\p{L}/u.test(core) || core === and) return part;
      const found = wordsOf(core);
      if (found === null) unknown.push(core);
      return `${before}${found ?? ''}${after}`;
    })
    .join('');
  // As a sentence begins, also after a full stop.
  return unknown.length === 0
    ? words
        .replaceAll(
          /(^|\. )(\p{Ll})/gu,
          (_, before: string, first: string) => before + first.toLocaleUpperCase(locale),
        )
        .replaceAll(A_DATE, () => dates.shift() ?? '')
    : null;
}
