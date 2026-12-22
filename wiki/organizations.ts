import { US_STATES } from '@/types/domain';
import data from './data/organizations.json';
import { SPORTS, type SportId } from './sports';

/** A place or program, as the public sees it: public facts only (README.md). */
export interface Organization {
  id: string;
  name: string;
  sports: SportId[];
  city?: string;
  region?: string;
  country?: string;
  website?: string;
  wiki?: string;
  latitude?: number;
  longitude?: number;
}

export type Placed = Organization & { latitude: number; longitude: number };

export const isPlaced = (o: Organization): o is Placed =>
  o.latitude !== undefined && o.longitude !== undefined;

export const ORGANIZATIONS: Organization[] = (data as Organization[]).toSorted((a, b) =>
  a.name.localeCompare(b.name, 'en', { ignorePunctuation: true }),
);

export const offering = (sport: SportId | null): Organization[] =>
  sport ? ORGANIZATIONS.filter((o) => o.sports.includes(sport)) : ORGANIZATIONS;

/** The sports with at least one place, most places first: one with none is not offered. */
export const COUNTED_SPORTS = SPORTS.map((sport) => ({
  ...sport,
  count: offering(sport.id).length,
}))
  .filter(({ count }) => count > 0)
  .toSorted((a, b) => b.count - a.count);

/** Regions are kept as codes: "CO" is read, and searched for, as "Colorado". */
const regionNames: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  USA: Object.fromEntries(US_STATES),
  Canada: { AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba' },
  Australia: { NSW: 'New South Wales', WA: 'Western Australia' },
};
const regionOf = ({ country = '', region = '' }: Organization) =>
  regionNames[country]?.[region] ?? region;

/** "Denver, Colorado", or "Leeds, UK": the country is left out for the United States. */
export const placeOf = (o: Organization): string =>
  [o.city, regionOf(o), o.country === 'USA' ? '' : o.country].filter(Boolean).join(', ') ||
  (o.country === 'USA' ? 'United States' : '');

const plain = (words: string) =>
  words
    .normalize('NFD')
    .replaceAll(/\p{M}/gu, '')
    .replaceAll(/[^\p{L}\p{N}]+/gu, ' ')
    .toLowerCase();

const COUNTRY_WORDS: Readonly<Record<string, string>> = {
  USA: 'United States America US',
  UK: 'United Kingdom Great Britain England',
};

const searched = new Map(
  ORGANIZATIONS.map((o) => [
    o.id,
    plain(
      [o.name, o.city, o.region, regionOf(o), o.country, COUNTRY_WORDS[o.country ?? '']].join(' '),
    ),
  ]),
);

/** The places that offer this sport and have every one of these words. */
export function matching(sport: SportId | null, words: string): Organization[] {
  const each = plain(words).split(' ').filter(Boolean);
  return offering(sport).filter(({ id }) => {
    const text = ` ${searched.get(id) ?? ''}`;
    // Each word from its beginning, so that "co" finds Colorado and not Moscow.
    return each.every((word) => text.includes(` ${word}`));
  });
}
