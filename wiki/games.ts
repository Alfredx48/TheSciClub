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
  {
    slug: 'kayaking',
    sport: 'paddling',
    id: 'kayaking',
    activity: 'kayaking',
    name: 'Kayaking',
    types: ['tandem-kayak', 'sit-inside', 'sit-on-top'],
  },
  {
    slug: 'canoeing',
    sport: 'paddling',
    id: 'canoeing',
    activity: 'canoeing',
    name: 'Canoeing',
    types: ['canoe'],
  },
  {
    slug: 'paddleboarding',
    sport: 'paddling',
    id: 'paddleboarding',
    activity: 'paddleboarding',
    name: 'Paddleboarding',
    types: ['paddleboard'],
  },
  {
    slug: 'rafting',
    sport: 'paddling',
    id: 'rafting',
    activity: 'rafting',
    name: 'Rafting',
    types: ['raft'],
  },
  {
    slug: 'rowing',
    sport: 'paddling',
    id: 'rowing',
    activity: 'rowing',
    name: 'Rowing',
    types: ['rowing-shell'],
  },
  {
    slug: 'sled-hockey',
    sport: 'ice',
    id: 'sled-hockey',
    activity: 'sled-hockey',
    name: 'Sled hockey',
    types: ['hockey-sled', 'performance-sled'],
  },
  {
    slug: 'wheelchair-curling',
    sport: 'ice',
    id: 'wheelchair-curling',
    activity: 'curling',
    name: 'Wheelchair curling',
    types: ['wheelchair-curling'],
  },
  {
    slug: 'ice-skating',
    sport: 'ice',
    id: 'ice-skating',
    activity: 'skating',
    name: 'Ice skating',
    types: ['push-sled', 'wheelchair-on-ice', 'standing-support'],
  },
  {
    slug: 'adaptive-yoga',
    sport: 'fitness',
    id: 'yoga',
    activity: 'yoga',
    name: 'Adaptive yoga',
    types: [],
  },
  {
    slug: 'wheelchair-dance',
    sport: 'fitness',
    id: 'dance',
    activity: 'dance',
    name: 'Wheelchair dance',
    types: [],
  },
  {
    slug: 'adaptive-boxing',
    sport: 'fitness',
    id: 'boxing',
    activity: 'boxing',
    name: 'Adaptive boxing',
    types: [],
  },
  {
    slug: 'martial-arts',
    sport: 'fitness',
    id: 'martial-arts',
    activity: 'martial-arts',
    name: 'Martial arts',
    types: [],
  },
  {
    slug: 'swimming-lessons',
    sport: 'swimming',
    id: 'swimming',
    activity: 'swimming',
    name: 'Swimming',
    types: ['pool-lift', 'pool-wheelchair', 'water-steps', 'float-aids', 'free-swimming'],
  },
  {
    slug: 'scuba-diving',
    sport: 'swimming',
    id: 'scuba',
    activity: 'scuba',
    name: 'Scuba diving',
    types: ['scuba'],
  },
  {
    slug: 'surfing',
    sport: 'surf',
    id: 'surfing',
    activity: 'surfing',
    name: 'Surfing',
    types: ['tandem-board', 'prone-board', 'waveski', 'electric-board'],
  },
  {
    slug: 'water-skiing',
    sport: 'surf',
    id: 'water-skiing',
    activity: 'water-skiing',
    name: 'Water skiing',
    types: ['sit-water-ski'],
  },
  {
    slug: 'wakeboarding',
    sport: 'surf',
    id: 'wakeboarding',
    activity: 'wakeboarding',
    name: 'Wakeboarding',
    types: ['sit-wakeboard', 'wakesurf'],
  },
  {
    slug: 'cross-country-skiing',
    sport: 'snow',
    id: 'cross-country',
    activity: 'cross-country',
    name: 'Cross-country skiing',
    types: ['cross-country-sit-ski'],
  },
  {
    slug: 'snowboarding',
    sport: 'snow',
    id: 'snowboarding',
    activity: 'snowboarding',
    name: 'Snowboarding',
    types: ['sit-snowboard'],
  },
] as const satisfies readonly OneGame[];

export type GameSlug = (typeof GAMES)[number]['slug'];
export interface Game extends OneGame {
  slug: GameSlug;
}

export const gameOf = (slug: string | null): Game | undefined =>
  GAMES.find((game) => game.slug === slug);
