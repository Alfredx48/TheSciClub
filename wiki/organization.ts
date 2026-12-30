import { US_STATES } from '@/types/domain';
import makerData from './data/makers.json';
import { type FunderId, funderBehind } from './grants';
import { isOpen, type SportId } from './sports';

/*
 * One organization, and the makers of equipment. All of the organizations are in organizations.ts,
 * which is far bigger and comes with the map.
 */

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
  /** Somebody who gives grants, with its own pin. */
  grants?: true;
  /** It only gives grants: not somewhere to go. */
  office?: true;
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
  /** What to know about a maker: that it has closed, or changed its name. */
  note?: string;
  /** It gives grants, and does nothing else: its page is that of its grants. */
  gives?: FunderId;
  /** A local sports club or team, of which there are so many that the map can leave them out. */
  club?: true;
  /** Sports its own website does not bear out: not listed for them until somebody knows. */
  unsure?: readonly SportId[];
  places: Place[];
}

export type Placed = Place & { latitude: number; longitude: number };

export const isPlaced = (place: Place): place is Placed =>
  place.latitude !== undefined && place.longitude !== undefined;

/** As data/organizations.json has it. */
export type Row = Omit<Organization, 'places'> & { places: Omit<Place, 'organization'>[] };

/** What is not sure is neither listed nor counted. */
export function organizationFrom(row: Row): Organization {
  const organization: Organization = { ...row, places: [] };
  const grants = funderBehind(row) && ({ grants: true } as const);
  organization.places = row.places.map((place) => ({
    ...place,
    ...grants,
    sports: place.sports.filter((sport) => !row.unsure?.includes(sport)),
    organization,
  }));
  return organization;
}

export const byName = (a: Organization, b: Organization) =>
  a.name.localeCompare(b.name, 'en', { ignorePunctuation: true });

interface MakerRow extends Omit<Place, 'organization' | 'sports'> {
  slug: string;
  name: string;
  website?: string;
  makes?: string[];
  note?: string;
}

/** The companies that make equipment, each at one place: not somewhere to ride or ski. */
export const EVERY_MAKER: readonly Organization[] = (makerData as MakerRow[])
  .map(({ slug, name, website, makes = [], note, ...at }) => {
    const maker: Organization = { id: at.id, slug, name, makes, places: [] };
    if (website) maker.website = website;
    if (note) maker.note = note;
    maker.places = [{ ...at, maker: true, sports: [], organization: maker }];
    return maker;
  })
  .toSorted(byName);

export const makerOf = (slug: string): Organization | undefined =>
  EVERY_MAKER.find((maker) => maker.slug === slug);

/** Its page here. */
export const pageOf = ({
  slug,
  makes,
  gives,
}: Organization): `maker=${string}` | `org=${string}` | `grant=${string}` => {
  if (gives) return `grant=${gives}`;
  return makes ? `maker=${slug}` : `org=${slug}`;
};

/** What a maker makes, by the sport it is for. Trikes and tandems wait: the guide is about handcycles. */
const MADE_FOR: Readonly<Record<string, SportId>> = {
  Handcycles: 'cycling',
  'Sit-skis': 'snow',
  'Cross-country sit-skis': 'snow',
  'Paddling equipment': 'paddling',
  'Surfing and water equipment': 'surf',
  'Beach wheelchairs': 'beach',
  'Off-road wheelchairs': 'trails',
  'Track chairs': 'trails',
  'Hiking chairs': 'trails',
  'Sport wheelchairs': 'court',
  'Racing wheelchairs': 'running',
  'Ice sleds': 'ice',
  'Climbing equipment': 'climbing',
  'Fishing and hunting equipment': 'fishing',
};
export const madeFor = ({ makes = [] }: Organization): SportId[] =>
  makes.flatMap((what) => MADE_FOR[what] ?? []);

const isShown = ({ maker, office, sports, organization }: Place) =>
  office === true || (maker ? madeFor(organization) : sports).some(isOpen);
/** Its places on the map: those with a sport that is shown. */
export const shownPlaces = ({ places }: Organization): Place[] => places.filter(isShown);
export const listed = (one: Organization) => shownPlaces(one).length > 0;

export const MAKERS = EVERY_MAKER.filter(listed);
export const MAKER_COUNT = MAKERS.length;

/** What the map shows: one sport's places, the makers of equipment, who gives grants, or, with null, everything. */
export type Kind = SportId | 'makers' | 'grants' | null;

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
export const regionNames: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  USA: Object.fromEntries(US_STATES),
  Canada: {
    AB: 'Alberta',
    BC: 'British Columbia',
    MB: 'Manitoba',
    NB: 'New Brunswick',
    NL: 'Newfoundland and Labrador',
    NS: 'Nova Scotia',
    ON: 'Ontario',
    PE: 'Prince Edward Island',
    QC: 'Quebec',
    SK: 'Saskatchewan',
  },
  Australia: {
    NSW: 'New South Wales',
    QLD: 'Queensland',
    VIC: 'Victoria',
    WA: 'Western Australia',
  },
};
export const regionOf = ({ country = '', region = '' }: Pick<Place, 'country' | 'region'>) =>
  regionNames[country]?.[region] ?? region;

/** "Denver, Colorado", or "Leeds, UK": the country is left out for the United States. */
export const townOf = (o: Pick<Place, 'city' | 'region' | 'country'>): string =>
  [o.city, regionOf(o), o.country === 'USA' ? '' : o.country].filter(Boolean).join(', ') ||
  (o.country === 'USA' ? 'United States' : '');
