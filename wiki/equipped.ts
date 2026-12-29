import { everyDetailsOf } from './every-details';
import type { Row } from './organization';
import type { Equipment } from './organization-pages';
import { ORGANIZATIONS } from './organizations';

export interface Equipped {
  row: Row;
  has: readonly Pick<Equipment, 'at' | 'cycle' | 'maker' | 'name' | 'style'>[];
}

/**
 * Who has which equipment, and where they are: all that a handcycle's page needs of them. Worked
 * out when the wiki is built (`workedOut` in vite.wiki.config.ts).
 */
export const EQUIPPED: readonly Equipped[] = ORGANIZATIONS.flatMap((organization) => {
  const { id, slug, name } = organization;
  const has = (everyDetailsOf(organization).equipment ?? [])
    .filter(({ unsure }) => !unsure)
    .map(({ at, cycle, maker, name, style }) => ({ at, cycle, maker, name, style }));
  if (has.length === 0) return [];
  const places = organization.places.map(
    ({ id, name, sports, city, region, country, latitude, longitude }) => ({
      id,
      name,
      sports,
      city,
      region,
      country,
      latitude,
      longitude,
    }),
  );
  return [{ row: { id, slug, name, places }, has }];
}) as Equipped[];
