import pages from './data/games.json';
import type { Game, GameSlug } from './games';
import type { Item, Picture, Price } from './guides';
import { ITEMS, itemsOf } from './items';
import { inOrder } from './order';
import type { VideoLink } from './video';

interface Reference {
  title: string;
  by?: string;
  url: string;
  about?: string;
  gone?: boolean;
}

/** What data/games.json has of each. The rest is in the guide of the sport it belongs to. */
export interface GameData {
  /** What it is played in. With a type, what that type's page says fills in what is not here. */
  chair: {
    heading: string;
    type?: string;
    about?: string;
    points?: readonly string[];
    starting: string;
    price?: Price;
    picture?: Picture;
  };
  /** Types of equipment to show as cards. */
  gear?: readonly string[];
  /** Products: those of some types, with or without a word in their name, or the ones named. */
  models?: {
    /** Where they are not the chairs named above. */
    heading?: string;
    types?: readonly string[];
    only?: string;
    without?: string;
    items?: readonly string[];
  };
  extras?: readonly string[];
  start: readonly string[];
  safety: readonly string[];
  videos: readonly VideoLink[];
  links: readonly Reference[];
  sources: readonly Reference[];
  /** Some who offer it play it standing, and the map can't tell. */
  ask?: boolean;
}
export const GAME_DATA: Readonly<Record<GameSlug, GameData>> = pages;

export function modelsOf({ sport }: Game, models: GameData['models']): Item[] {
  if (!models) return [];
  const { types = [], only, without, items } = models;
  if (items) return inOrder(ITEMS.filter(({ slug }) => items.includes(slug)));
  return types
    .flatMap((type) => itemsOf(sport, type))
    .filter(({ slug }) => (!only || slug.includes(only)) && !(without && slug.includes(without)));
}

/** How many pages about equipment its own page leads to: those of types, and those of products. */
export function equipmentPagesOf(game: Game): number {
  const { chair, gear, models } = GAME_DATA[game.slug];
  const types = gear ?? (chair.type ? [chair.type] : []);
  return new Set(types).size + new Set(modelsOf(game, models)).size;
}
