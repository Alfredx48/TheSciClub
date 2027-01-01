import type { Calendar } from './events';
import { type Organization, organizationFrom, type Row } from './organization';
import type { Details } from './organization-pages';

/**
 * All that one organization's page needs. It is in the page's own HTML (written-pages.tsx), or
 * comes in a small file with some others (bring.ts): all of them together are several megabytes.
 */
export interface Told {
  row: Row;
  details?: Details;
  calendar?: Calendar;
  /** The networks whose latest posts can be shown. */
  posts?: readonly string[];
}
export type ToldShare = Readonly<Partial<Record<string, Told>>>;

const KNOWN = new Map<string, { told: Told; organization: Organization }>();

export function know(told: Told) {
  const { slug } = told.row;
  if (!KNOWN.has(slug)) KNOWN.set(slug, { told, organization: organizationFrom(told.row) });
}

/** One that has been brought: undefined also where there is none of this name. */
export const organizationOf = (slug: string): Organization | undefined =>
  KNOWN.get(slug)?.organization;

const NOTHING: Details = {};
export const detailsOf = ({ slug }: Organization): Details =>
  KNOWN.get(slug)?.told.details ?? NOTHING;
export const toldOf = ({ slug }: Organization): Told | undefined => KNOWN.get(slug)?.told;

/** Few enough files, each small enough to wait for on a phone. */
const SHARES = 128;
/** The file an organization is in, with some others. */
export function toldIn(slug: string): string {
  let hash = 0;
  for (const letter of slug) hash = (hash * 31 + (letter.codePointAt(0) ?? 0)) % 1_000_003;
  return `/organizations/${hash % SHARES}.json`;
}
