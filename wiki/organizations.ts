import { US_STATES } from '@/types/domain';
import data from './data/organizations.json';
import { SPORTS, type SportId } from './sports';

/** Somewhere an organization can be found, as the public sees it: public facts only (README.md). */
export interface Place {
  id: string;
  /** Its own name, where it has one besides the organization's and the town's. */
  name?: string;
  sports: SportId[];
  /** What the organization runs here, where that is known: several can share one place. */
  programs?: {
    name: string;
    link?: string;
    /** What to know before going, such as that the chair is kept somewhere else. */
    note?: string;
  }[];
  city?: string;
  region?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
  organization: Organization;
}

/** An organization is listed once, however many places it has. */
export interface Organization {
  id: string;
  /** Its page's name in the address. */
  slug: string;
  name: string;
  website?: string;
  places: Place[];
}

export type Placed = Place & { latitude: number; longitude: number };

export const isPlaced = (place: Place): place is Placed =>
  place.latitude !== undefined && place.longitude !== undefined;

type Row = Omit<Organization, 'places'> & { places: Omit<Place, 'organization'>[] };

export const ORGANIZATIONS: readonly Organization[] = (data as Row[])
  .map((row) => {
    const organization: Organization = { ...row, places: [] };
    organization.places = row.places.map((place) => ({ ...place, organization }));
    return organization;
  })
  .toSorted((a, b) => a.name.localeCompare(b.name, 'en', { ignorePunctuation: true }));

export const organizationOf = (slug: string): Organization | undefined =>
  ORGANIZATIONS.find((organization) => organization.slug === slug);

const PLACES: readonly Place[] = ORGANIZATIONS.flatMap(({ places }) => places);

/** Those with an address: an organization without one is listed, and is not counted as a place. */
export const PLACE_COUNT = PLACES.filter(isPlaced).length;

const offering = (sport: SportId | null): readonly Place[] =>
  sport ? PLACES.filter(({ sports }) => sports.includes(sport)) : PLACES;

/** The sports with at least one place, most places first: one with none is not offered. */
export const COUNTED_SPORTS = SPORTS.map((sport) => ({
  ...sport,
  count: offering(sport.id).filter(isPlaced).length,
}))
  .filter(({ count }) => count > 0)
  .toSorted((a, b) => b.count - a.count);

/** These places, under the organization each belongs to. */
export function byOrganization(places: readonly Place[]): [Organization, Place[]][] {
  const found = new Map<Organization, Place[]>();
  for (const place of places) {
    const others = found.get(place.organization);
    if (others) others.push(place);
    else found.set(place.organization, [place]);
  }
  return [...found];
}

/** Regions are kept as codes: "CO" is read, and searched for, as "Colorado". */
const regionNames: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  USA: Object.fromEntries(US_STATES),
  Canada: { AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba' },
  Australia: { NSW: 'New South Wales', WA: 'Western Australia' },
};
const regionOf = ({ country = '', region = '' }: Place) => regionNames[country]?.[region] ?? region;

/** "Denver, Colorado", or "Leeds, UK": the country is left out for the United States. */
export const townOf = (o: Place): string =>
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
  PLACES.map((o) => [
    o.id,
    plain(
      [
        o.organization.name,
        o.name,
        ...(o.programs ?? []).map(({ name }) => name),
        o.city,
        o.region,
        regionOf(o),
        o.country,
        COUNTRY_WORDS[o.country ?? ''],
      ].join(' '),
    ),
  ]),
);

/** The places that offer this sport and have every one of these words. */
export function matching(sport: SportId | null, words: string): Place[] {
  const each = plain(words).split(' ').filter(Boolean);
  return offering(sport).filter(({ id }) => {
    const text = ` ${searched.get(id) ?? ''}`;
    // Each word from its beginning, so that "co" finds Colorado and not Moscow.
    return each.every((word) => text.includes(` ${word}`));
  });
}
