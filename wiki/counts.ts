import { ACTIVITIES } from './activities';
import { equipmentPagesOf } from './game-equipment';
import { GAMES } from './games';
import { byOrganization, isPlaced } from './organization';
import { ORGANIZATIONS, PLACE_COUNT, PLACES } from './organizations';
import { SAID } from './said';
import { SPORTS } from './sports';

/** How many there are. Worked out when the wiki is built (`workedOut` in vite.wiki.config.ts). */
export const COUNTS = {
  organizations: ORGANIZATIONS.length,
  places: PLACE_COUNT,
  sports: SPORTS.map(({ id }) => {
    const there = PLACES.filter(({ sports }) => sports.includes(id));
    return {
      id,
      places: there.filter(isPlaced).length,
      organizations: byOrganization(there).length,
    };
  }),
  /** Such as wheelchair basketball. */
  activities: ACTIVITIES.map(({ id }) => {
    const ids = new Set(SAID[id]);
    const there = PLACES.filter((place) => ids.has(place.id));
    return {
      id,
      organizations: byOrganization(there).length,
      inUsa: there.filter((place) => isPlaced(place) && place.country === 'USA').length,
    };
  }),
  /** What the page of each single sport leads to. */
  equipmentPages: Object.fromEntries(GAMES.map((game) => [game.slug, equipmentPagesOf(game)])),
};
