import type { Page } from './address';
import { COUNTED_SPORTS } from './counted-sports';
import { GAMES } from './games';
import { ITEM_NAMES, typesOf } from './guides';
import { HANDCYCLES, STYLES } from './handcycles';
import { inEnglish } from './languages/words';
import { plain, sportIn } from './sport-words';
import { HANDCYCLING_ONLY, type SportId, sportName } from './sports';

/** A page about a sport or a piece of equipment, as a search finds it. */
export interface Found {
  page: Page;
  name: string;
  what: string;
  /** The sport whose sign it has. Not known for single products. */
  sport?: SportId;
}

interface Entry extends Found {
  /** Its name to search in, with each two words also as one: "monoski" finds "Mono-ski". */
  text: string;
}

const entry = (found: Found, words = found.name): Entry => {
  const each = plain(words).split(' ');
  const joined = each.slice(1).map((word, n) => `${each[n] ?? ''}${word}`);
  return { ...found, text: ` ${[...each, ...joined].join(' ')}` };
};

/** Types of equipment before single products, in the order the guides have them. */
const ENTRIES: readonly Entry[] = [
  ...STYLES.map(({ id, name }) =>
    entry(
      { page: `handcycles=${id}`, name, what: 'Type of handcycle', sport: 'cycling' },
      `${name} handcycle`,
    ),
  ),
  ...COUNTED_SPORTS.flatMap(({ id, name }) =>
    typesOf(id).map((type) =>
      entry({ page: `equipment=${type.slug}`, name: type.name, what: name, sport: id }),
    ),
  ),
  ...HANDCYCLES.map(({ slug, name }) =>
    entry({ page: `handcycle=${slug}`, name, what: 'Handcycle', sport: 'cycling' }),
  ),
  ...ITEM_NAMES.map(([slug, name]) => entry({ page: `item=${slug}`, name, what: 'Product' })),
];

/** Fewer letters than this begin too many names. */
const ENOUGH = 3;

/** The pages of the guides that a search asks for: its sport first, then equipment by name. */
export function guidesFor(words: string): Found[] {
  const asked = plain(inEnglish(words));
  if (asked.length < ENOUGH) return [];
  const meant = sportIn(words);
  const called = (name: string) => {
    const each = name.split(' ').map((word) => (word.length > 3 ? word.replace(/s$/, '') : word));
    return ENTRIES.filter(({ text }) => each.every((word) => text.includes(` ${word}`)));
  };
  const all = called(asked);
  // "Monoski Colorado": the equipment by its own name, without where.
  const named = all.length === 0 && meant ? called(meant.called) : all;
  const game = GAMES.find(({ activity }) => activity === meant?.activity);
  const sport: Found[] = meant
    ? [
        {
          page: `sport=${game?.slug ?? meant.sport}`,
          name: game?.name ?? sportName(meant.sport),
          what: HANDCYCLING_ONLY ? 'Guide' : 'Sport guide',
          sport: meant.sport,
        },
      ]
    : [];
  return [...sport, ...named.map(({ text: _, ...found }) => found)];
}
