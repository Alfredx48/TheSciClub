import data from './data/organization-pages.json';
import europe from './data/organization-pages-europe.json';
import type { Details } from './organization-pages';

/** In two files, since one is too large for the tools that check it. */
const PAGES = { ...data, ...europe } as unknown as Readonly<Record<string, Details>>;

/**
 * What the pages of all organizations say, for the filters and for the build. A page itself has
 * only its own (known.ts).
 */
export const everyDetailsOf = ({ id }: { id: string }): Details => PAGES[id] ?? {};
