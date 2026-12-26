import type { SportId } from './sports';

/**
 * The pins' colors. One for each of 17 sports could not be told apart, so related sports share one,
 * and the icon in the pin names the sport. These five, navy, gold and the grants' green stay apart for color-blind
 * people as well, and a white icon on them has a contrast of at least 4 to 1.
 */
const FAMILIES: readonly { name: string; color: string; sports: readonly SportId[] }[] = [
  { name: 'Cycling', color: '#de4b1e', sports: ['cycling'] },
  {
    name: 'Water and beach',
    color: '#0b6a9c',
    sports: ['beach', 'paddling', 'swimming', 'surf', 'sailing', 'fishing'],
  },
  { name: 'Snow and ice', color: '#6135e4', sports: ['snow', 'ice'] },
  {
    name: 'Trails and horses',
    color: '#7a4a1c',
    sports: ['trails', 'climbing', 'horses'],
  },
  {
    name: 'Courts and fitness',
    color: '#a2256c',
    sports: ['court', 'fitness', 'running', 'golf', 'shooting'],
  },
];

export const NAVY = '#102a4c';
export const GOLD = '#d4a83a';
/** Of organizations that give grants. */
export const GREEN = '#1d7048';

/** Every color a place's pin can have, besides a maker's or a grant's. */
export const PIN_COLORS: string[] = [NAVY, ...FAMILIES.map(({ color }) => color)];

export const colorOf = (sport: SportId | null): string =>
  FAMILIES.find(({ sports }) => sport !== null && sports.includes(sport))?.color ?? NAVY;

/** The colors that pins of these sports have. */
export const familiesOf = (shown: ReadonlySet<SportId>) =>
  FAMILIES.filter(({ sports }) => sports.some((sport) => shown.has(sport)));
