import itemData from './data/items.json';
import type { Item } from './guides';
import { inOrder } from './order';
import { HANDCYCLING_ONLY, type SportId } from './sports';

/** The products that are not handcycles, in data/items.json: only with the other sports' guides. */
export const ITEMS = HANDCYCLING_ONLY ? [] : (itemData as unknown as readonly Item[]);

/** A sport's products, of one type where that is given: null for those that are of none. */
export const itemsOf = (sport: SportId, type?: string | null): Item[] =>
  inOrder(
    ITEMS.filter(
      (item) => item.sport === sport && (type === undefined || (item.type ?? null) === type),
    ),
  );
