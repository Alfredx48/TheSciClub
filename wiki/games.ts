import type { ActivityId } from './activities';
import type { SportId } from './sports';

/**
 * The single sports that have a page of their own, such as /sport/wheelchair-basketball. Every
 * page loads this list; what the pages say is in data/games.json, and in the guide of the sport
 * they belong to.
 */
interface OneGame {
  slug: string;
  /** The sport of the map it belongs to. */
  sport: SportId;
  /** Its id among that guide's `sports`. */
  id: string;
  /** What its map shows. */
  activity: ActivityId;
  name: string;
  /** The types of equipment it is played with. */
  types: readonly string[];
}

export const GAMES = [
  {
    slug: 'wheelchair-basketball',
    sport: 'court',
    id: 'basketball',
    activity: 'basketball',
    name: 'Wheelchair basketball',
    types: ['basketball', 'multi-sport'],
  },
  {
    slug: 'wheelchair-tennis',
    sport: 'court',
    id: 'tennis',
    activity: 'tennis',
    name: 'Wheelchair tennis',
    types: ['tennis', 'multi-sport'],
  },
  {
    slug: 'wheelchair-pickleball',
    sport: 'court',
    id: 'pickleball',
    activity: 'pickleball',
    name: 'Wheelchair pickleball',
    types: ['tennis'],
  },
  {
    slug: 'wheelchair-rugby',
    sport: 'court',
    id: 'rugby',
    activity: 'rugby',
    name: 'Wheelchair rugby',
    types: ['rugby-offense', 'rugby-defense'],
  },
  {
    slug: 'power-soccer',
    sport: 'court',
    id: 'power-soccer',
    activity: 'power-soccer',
    name: 'Power soccer',
    types: ['power-soccer'],
  },
  {
    slug: 'boccia',
    sport: 'court',
    id: 'boccia',
    activity: 'boccia',
    name: 'Boccia',
    types: ['boccia-ramp'],
  },
  {
    slug: 'sitting-volleyball',
    sport: 'court',
    id: 'volleyball',
    activity: 'volleyball',
    name: 'Sitting volleyball',
    types: [],
  },
  {
    slug: 'goalball',
    sport: 'court',
    id: 'goalball',
    activity: 'goalball',
    name: 'Goalball',
    types: [],
  },
  {
    slug: 'table-tennis',
    sport: 'court',
    id: 'table-tennis',
    activity: 'table-tennis',
    name: 'Table tennis',
    types: [],
  },
  {
    slug: 'wheelchair-softball',
    sport: 'court',
    id: 'softball',
    activity: 'softball',
    name: 'Wheelchair softball',
    types: ['multi-sport', 'basketball'],
  },
  {
    slug: 'wheelchair-lacrosse',
    sport: 'court',
    id: 'lacrosse',
    activity: 'lacrosse',
    name: 'Wheelchair lacrosse',
    types: ['basketball'],
  },
  {
    slug: 'wheelchair-football',
    sport: 'court',
    id: 'football',
    activity: 'wheelchair-football',
    name: 'Wheelchair football',
    types: [],
  },
  {
    slug: 'wheelchair-fencing',
    sport: 'court',
    id: 'fencing',
    activity: 'fencing',
    name: 'Wheelchair fencing',
    types: [],
  },
  {
    slug: 'bowling',
    sport: 'court',
    id: 'bowling',
    activity: 'bowling',
    name: 'Bowling',
    types: [],
  },
  {
    slug: 'wheelchair-badminton',
    sport: 'court',
    id: 'badminton',
    activity: 'badminton',
    name: 'Wheelchair badminton',
    types: ['tennis'],
  },
  {
    slug: 'wheelchair-handball',
    sport: 'court',
    id: 'handball',
    activity: 'handball',
    name: 'Wheelchair handball',
    types: ['multi-sport', 'basketball'],
  },
  {
    slug: 'power-hockey',
    sport: 'court',
    id: 'power-hockey',
    activity: 'power-hockey',
    name: 'Power hockey',
    types: [],
  },
] as const satisfies readonly OneGame[];

export type GameSlug = (typeof GAMES)[number]['slug'];
export interface Game extends OneGame {
  slug: GameSlug;
}

export const gameOf = (slug: string | null): Game | undefined =>
  GAMES.find((game) => game.slug === slug);
