import { byOrganization, isPlaced } from './organization';
import { ORGANIZATIONS, PLACE_COUNT, PLACES } from './organizations';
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
};
