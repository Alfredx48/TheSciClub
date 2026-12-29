import { ACTIVITIES, type ActivityId } from './activities';
import { inEnglish, plain } from './languages/words';
import { isOpen, SPORTS, type SportId } from './sports';

export { plain };

/** What people call each sport and what is used for it, besides its name here. In the singular. */
const SPORT_WORDS: Readonly<Partial<Record<SportId, readonly string[]>>> = {
  cycling: [
    'handcycling',
    'handcycle',
    'hand cycle',
    'hand cycling',
    'handbike',
    'hand bike',
    'cycle',
    'bike',
    'biking',
    'mountain biking',
    'trike',
    'tricycle',
  ],
  paddling: ['paddle', 'paddleboard', 'paddleboarding', 'paddle boarding'],
  snow: [
    'ski',
    'skiing',
    'snowboard',
    'snowboarding',
    'monoski',
    'mono ski',
    'monoskiing',
    'mono skiing',
    'biski',
    'bi ski',
    'sitski',
    'sit ski',
    'sit skiing',
    'cross country skiing',
    'snowshoe',
    'snowshoeing',
  ],
  trails: ['hiking', 'hike', 'camping', 'track chair', 'trackchair'],
  climbing: ['rock climbing', 'ice climbing', 'climb'],
  fitness: ['gym', 'fitness'],
  swimming: ['snorkeling'],
  running: ['wheelchair racing', 'triathlon', 'racing wheelchair', 'racing chair'],
  golf: ['golfing'],
  sailing: ['sail', 'sailing', 'boating', 'windsurfing'],
  horses: ['horse', 'horseback', 'horseback riding', 'equestrian', 'therapeutic riding'],
  beach: ['beach wheelchair', 'beach chair', 'beach mat'],
};

/**
 * Also part of the names of towns, such as Long Beach (and Surf City: "surf" is in `sportIn`):
 * they mean the sport only by themselves.
 */
const ALONE: Readonly<Record<string, SportId>> = {
  beach: 'beach',
  ice: 'ice',
  racing: 'running',
  running: 'running',
  snow: 'snow',
  trail: 'trails',
};

/** The longest first, so that "water ski" is not skiing. */
const PHRASES: readonly { phrase: string; sport: SportId; activity?: ActivityId }[] = [
  ...ACTIVITIES.filter(({ sport }) => isOpen(sport)).flatMap((one) =>
    [one.name, ...('words' in one ? one.words : [])].flatMap((phrase) =>
      (one.sport === 'court' ? [phrase, `wheelchair ${phrase}`] : [phrase]).map((said) => ({
        phrase: said,
        sport: one.sport,
        activity: one.id,
      })),
    ),
  ),
  ...SPORTS.filter(({ id }) => isOpen(id)).flatMap(({ id, name }) =>
    [plain(name), ...(SPORT_WORDS[id] ?? [])].map((phrase) => ({ phrase, sport: id })),
  ),
].toSorted((a, b) => b.phrase.length - a.phrase.length);

/** Says nothing about where. */
const FILLER = new Set(
  'a adaptive and around club clubs court courts for group groups in lessons me near program programs team teams the'.split(
    ' ',
  ),
);

interface Meant {
  sport: SportId;
  /** The one of its activities they mean, such as tennis. */
  activity?: ActivityId;
  called: string;
  rest: string;
}

/** The sport somebody asks for by its name or by what is used for it, and what else they say. */
export function sportIn(words: string): Meant | null {
  // "Kayaks" is "kayak": each word is taken in the singular too.
  const asked = plain(inEnglish(words));
  const single = asked.replaceAll(/(?<=\p{L}{3})s(?= |$)/gu, '');
  if (single === 'surf' && isOpen('surf'))
    return { sport: 'surf', activity: 'surfing', called: single, rest: '' };
  const alone = ALONE[single] ?? ALONE[asked];
  if (alone && isOpen(alone)) return { sport: alone, called: single, rest: '' };
  for (const text of [asked, single]) {
    for (const { phrase, sport, activity } of PHRASES) {
      if (!` ${text} `.includes(` ${phrase} `)) continue;
      const rest = ` ${text} `
        .replace(` ${phrase} `, ' ')
        .split(' ')
        .filter((word) => word && !FILLER.has(word));
      return { sport, ...(activity && { activity }), called: phrase, rest: rest.join(' ') };
    }
  }
  return null;
}
