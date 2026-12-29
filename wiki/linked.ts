import { CAMPS } from './camps';
import { FUNDERS } from './grants';
import type { Guide } from './guides';
import { ORGANIZATIONS } from './organizations';

const GUIDES = import.meta.glob<Guide>('./data/guides/*.json', { eager: true, import: 'default' });

const named = new Set([
  ...CAMPS.map(({ org }) => org),
  ...FUNDERS.map(({ org }) => org),
  ...Object.values(GUIDES).flatMap(({ types }) => types.map(({ at }) => at)),
]);

/**
 * The organizations that a camp, a grant or a guide names, for the link to them. Worked out when
 * the wiki is built (`workedOut` in vite.wiki.config.ts).
 */
export const LINKED: Readonly<
  Partial<Record<string, { slug: string; name: string; places: number }>>
> = Object.fromEntries(
  ORGANIZATIONS.filter(({ id }) => named.has(id)).map(({ id, slug, name, places }) => [
    id,
    { slug, name, places: places.length },
  ]),
);
