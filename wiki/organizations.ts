import { US_STATES } from '@/types/domain';
import makerData from './data/makers.json';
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
  street?: string;
  city?: string;
  region?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
  /** Where equipment is made, not somewhere to go. */
  maker?: true;
  organization: Organization;
}

/** An organization is listed once, however many places it has. */
export interface Organization {
  id: string;
  /** Its page's name in the address. */
  slug: string;
  name: string;
  website?: string;
  /** What a maker of equipment makes. Only a maker has it, empty where it is not known. */
  makes?: readonly string[];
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

interface MakerRow extends Omit<Place, 'organization' | 'sports'> {
  slug: string;
  name: string;
  website?: string;
  makes?: string[];
}

/** The companies that make equipment, each at one place: not somewhere to ride or ski. */
export const MAKERS: readonly Organization[] = (makerData as MakerRow[])
  .map(({ slug, name, website, makes = [], ...at }) => {
    const maker: Organization = { id: at.id, slug, name, makes, places: [] };
    if (website) maker.website = website;
    maker.places = [{ ...at, maker: true, sports: [], organization: maker }];
    return maker;
  })
  .toSorted((a, b) => a.name.localeCompare(b.name, 'en', { ignorePunctuation: true }));

export const makerOf = (slug: string): Organization | undefined =>
  MAKERS.find((maker) => maker.slug === slug);

/** Its page here. */
export const pageOf = ({ slug, makes }: Organization): `maker=${string}` | `org=${string}` =>
  makes ? `maker=${slug}` : `org=${slug}`;

export const organizationOf = (slug: string): Organization | undefined =>
  ORGANIZATIONS.find((organization) => organization.slug === slug);

const PLACES: readonly Place[] = ORGANIZATIONS.flatMap(({ places }) => places);

/** Those with an address: an organization without one is listed, and is not counted as a place. */
export const PLACE_COUNT = PLACES.filter(isPlaced).length;
export const MAKER_COUNT = MAKERS.length;

const MAKER_PLACES: readonly Place[] = MAKERS.flatMap(({ places }) => places);
const EVERYWHERE: readonly Place[] = [...PLACES, ...MAKER_PLACES];

/** What the map shows: one sport's places, the makers of equipment, or, with null, everything. */
export type Kind = SportId | 'makers' | null;

const offering = (kind: Kind): readonly Place[] => {
  if (kind === null) return EVERYWHERE;
  return kind === 'makers' ? MAKER_PLACES : PLACES.filter(({ sports }) => sports.includes(kind));
};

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
  Canada: { AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', ON: 'Ontario', QC: 'Quebec' },
  Australia: {
    NSW: 'New South Wales',
    QLD: 'Queensland',
    VIC: 'Victoria',
    WA: 'Western Australia',
  },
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
  EVERYWHERE.map((o) => [
    o.id,
    plain(
      [
        o.organization.name,
        ...(o.organization.makes ?? []),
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

/** What is shown and has every one of these words. */
export function matching(kind: Kind, words: string): Place[] {
  const each = plain(words).split(' ').filter(Boolean);
  return offering(kind).filter(({ id }) => {
    const text = ` ${searched.get(id) ?? ''}`;
    // Each word from its beginning, so that "co" finds Colorado and not Moscow.
    return each.every((word) => text.includes(` ${word}`));
  });
}
