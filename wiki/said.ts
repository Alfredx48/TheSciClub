import { type Said, saidIn } from './activities';
import pages from './data/organization-pages.json';
import europe from './data/organization-pages-europe.json';
import organizations from './data/organizations.json';

/**
 * Which places have tennis, and so on. Those pages are far too much to load with the map, so the
 * build puts what comes out here in this file's place (`workedOut` in vite.wiki.config.ts).
 */
export const SAID: Said = saidIn(organizations, { ...pages, ...europe } as Parameters<
  typeof saidIn
>[1]);
