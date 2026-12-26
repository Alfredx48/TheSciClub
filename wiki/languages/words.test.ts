// @vitest-environment node
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { languageIn, preferred } from './languages';
import { inEnglish, setLanguage, translate, translated } from './words';

beforeEach(() => {
  setLanguage(
    'pl',
    {
      '{n} places': { one: '{n} miejsce', few: '{n} miejsca', many: '{n} miejsc' },
      '{x} in this part of the map': '{x} w tej części mapy',
      'with {x}': 'z {x}',
      'From {p}': 'Od {p}',
      'Read about <0> and <1>.': 'O <1> i <0>.',
      Boccia: 'Boccia',
      'Track and field': 'Lekkoatletyka',
      swimming: 'pływanie',
      '(when) from': 'od',
    },
    { Poland: 'Polska' },
    { 'narty wodne': 'water ski', narty: 'ski' },
  );
});
afterEach(() => {
  setLanguage('en');
});

const shown = (...children: unknown[]) =>
  renderToStaticMarkup(createElement('p', null, translated(children as string[])));

it('counts as the language does, and writes numbers and prices its way', () => {
  expect([1, 2, 5, 22, 112].map((n) => translate(`${n} places`))).toEqual([
    '1 miejsce',
    '2 miejsca',
    '5 miejsc',
    '22 miejsca',
    '112 miejsc',
  ]);
  expect(translate('12,345 places in this part of the map')).toMatch(
    /^12\s345 miejsc w\stej części mapy$/,
  );
  expect(translate('From $12,500')).toMatch(/^Od 12\s500\sUSD$|^Od 12\s500\s\$$/);
});

it('keeps names, and leaves in English what it does not know', () => {
  expect(translate('Radom, Poland')).toBe('Radom, Polska');
  expect(translate('Boccia, track and field and swimming')).toBe(
    'Boccia, lekkoatletyka i\u00a0pływanie',
  );
  expect(translate('with JTCC')).toBe('z\u00a0JTCC');
  // Half a sentence is not translated by itself.
  expect(translate('with a helper beside you')).toBe('with a helper beside you');
});

it('translates a sentence with links in it as one, with each link where it belongs', () => {
  const link = (href: string) => createElement('a', { href }, href);
  expect(shown('Read about ', link('a'), ' and ', link('b'), '.')).toBe(
    '<p>O\u00a0<a href="b">b</a> i\u00a0<a href="a">a</a>.</p>',
  );
  expect(shown('More on ', link('a'), ' there')).toBe('<p>More on <a href="a">a</a> there</p>');
});

it('writes days and hours itself, on a 24-hour clock', () => {
  expect(translate('Mondays and Fridays, 5 to 7:30 pm')).toBe(
    'Poniedziałek i\u00a0piątek, 17:00–19:30',
  );
  expect(translate('Boccia: Tuesdays, 10 to noon. Swimming: Sundays from 9 am, 11 to 1 pm')).toBe(
    'Boccia: wtorek, 10:00–12:00. Pływanie: niedziela od 9:00, 11:00–13:00',
  );
  expect(translate('Saturday, November 20, 2027, 11 am to 1 pm')).toBe(
    'Sobota, 20 listopada 2027, 11:00–13:00',
  );
  // A sentence with a day in it is left as it is.
  expect(translate('Open to all on Mondays.')).toBe('Open to all on Mondays.');
});

it('shows no mark of a key', () => {
  const files = import.meta.glob<Record<string, unknown>>('./*/*.json', {
    eager: true,
    import: 'default',
  });
  const marked = Object.values(files)
    .flatMap((words) => Object.values(words))
    .filter((to) => typeof to === 'string' && to.startsWith('(when)'));
  expect(Object.keys(files).length).toBeGreaterThan(40);
  expect(marked).toEqual([]);
});

it('finds sports and countries by their names in the language', () => {
  expect(inEnglish('Narty wodne Polska')).toBe('water ski Poland');
});

it('reads the language in an address, and the first of the visitor’s that there is', () => {
  expect(languageIn('/pl/org/borp')).toEqual({ language: 'pl', rest: '/org/borp' });
  expect(languageIn('/org/pl')).toEqual({ language: 'en', rest: '/org/pl' });
  expect(preferred(['xx-YY', 'pl-PL', 'en'])).toBe('pl');
});
