import { isOpen, SPORTS, type SportId } from './sports';

/** In small letters, without accents and signs. */
export const plain = (words: string) =>
  words
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
    .toLowerCase()
    .trim();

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
  paddling: ['kayak', 'kayaking', 'canoe', 'canoeing', 'raft', 'rafting', 'rowing', 'paddle'],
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
  court: [
    'basketball',
    'wheelchair basketball',
    'tennis',
    'wheelchair tennis',
    'pickleball',
    'rugby',
    'wheelchair rugby',
    'quad rugby',
    'boccia',
    'power soccer',
    'softball',
    'volleyball',
  ],
  climbing: ['rock climbing', 'ice climbing', 'climb'],
  fitness: ['gym', 'yoga', 'dance', 'dancing', 'fitness'],
  surf: ['surfing', 'water ski', 'water skiing', 'waterskiing', 'wakeboard', 'wakeboarding'],
  swimming: ['swim', 'swimming', 'scuba', 'scuba diving', 'diving', 'snorkeling'],
  ice: [
    'sled hockey',
    'sledge hockey',
    'para hockey',
    'hockey',
    'curling',
    'ice skating',
    'skating',
  ],
  running: ['wheelchair racing', 'triathlon', 'racing wheelchair', 'racing chair'],
  golf: ['golfing'],
  sailing: ['sail', 'sailing', 'boating', 'windsurfing'],
  horses: ['horse', 'horseback', 'horseback riding', 'equestrian', 'therapeutic riding'],
  beach: ['beach wheelchair', 'beach chair', 'beach mat'],
};

/** Also part of the names of towns, such as Long Beach: they mean the sport only by themselves. */
const ALONE: Readonly<Record<string, SportId>> = {
  beach: 'beach',
  ice: 'ice',
  racing: 'running',
  running: 'running',
  snow: 'snow',
  surf: 'surf',
  trail: 'trails',
};

/** The longest first, so that "water ski" is not skiing. */
const PHRASES = SPORTS.filter(({ id }) => isOpen(id))
  .flatMap(({ id, name }) =>
    [plain(name), ...(SPORT_WORDS[id] ?? [])].map((phrase) => ({ phrase, sport: id })),
  )
  .toSorted((a, b) => b.phrase.length - a.phrase.length);

/** Says nothing about where. */
const FILLER = new Set(['a', 'adaptive', 'and', 'around', 'for', 'in', 'lessons', 'me', 'near']);

/** The sport somebody asks for by its name or by what is used for it, and what else they say. */
export function sportIn(words: string): { sport: SportId; called: string; rest: string } | null {
  // "Kayaks" is "kayak": each word is taken in the singular too.
  const asked = plain(words);
  const single = asked.replaceAll(/(?<=\p{L}{3})s(?= |$)/gu, '');
  const alone = ALONE[single] ?? ALONE[asked];
  if (alone && isOpen(alone)) return { sport: alone, called: single, rest: '' };
  for (const text of [asked, single]) {
    for (const { phrase, sport } of PHRASES) {
      if (!` ${text} `.includes(` ${phrase} `)) continue;
      const rest = ` ${text} `
        .replace(` ${phrase} `, ' ')
        .split(' ')
        .filter((word) => word && !FILLER.has(word));
      return { sport, called: phrase, rest: rest.join(' ') };
    }
  }
  return null;
}
