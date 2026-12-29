import { US_STATES } from '@/types/domain';
import makerData from './data/makers.json';
import data from './data/organizations.json';
import { type FunderId, funderBehind, GIVERS } from './grants';
import { HANDCYCLES } from './handcycles';
import { inEnglish } from './languages/words';
import { SAID } from './said';
import { plain, sportIn } from './sport-words';
import { isOpen, SPORTS, type SportId } from './sports';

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

type Row = Omit<Organization, 'places'> & { places: Omit<Place, 'organization'>[] };

/** All we know of, also those with only sports that are not shown yet: they have a page, and are not listed. */
export const EVERY_ORGANIZATION: readonly Organization[] = (data as Row[])
  .map((row) => {
    const organization: Organization = { ...row, places: [] };
    const grants = funderBehind(row) && ({ grants: true } as const);
    // What is not sure is neither listed nor counted.
    organization.places = row.places.map((place) => ({
      ...place,
      ...grants,
      sports: place.sports.filter((sport) => !row.unsure?.includes(sport)),
      organization,
    }));
    return organization;
  })
  .toSorted((a, b) => a.name.localeCompare(b.name, 'en', { ignorePunctuation: true }));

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
  .toSorted((a, b) => a.name.localeCompare(b.name, 'en', { ignorePunctuation: true }));

export const makerOf = (slug: string): Organization | undefined =>
  EVERY_MAKER.find((maker) => maker.slug === slug);

/** Those that only give grants, each at its office. The others are among the organizations. */
const EVERY_FUNDER: readonly Organization[] = GIVERS.flatMap(({ id, name, website, at }) => {
  if (!at) return [];
  const funder: Organization = {
    id: `GRANT-${id}`,
    slug: id,
    name,
    website,
    gives: id,
    places: [],
  };
  funder.places = [
    {
      ...at,
      id: funder.id,
      country: 'USA',
      grants: true,
      office: true,
      sports: [],
      organization: funder,
    },
  ];
  return [funder];
});

/** Its page here. */
export const pageOf = ({
  slug,
  makes,
  gives,
}: Organization): `maker=${string}` | `org=${string}` | `grant=${string}` => {
  if (gives) return `grant=${gives}`;
  return makes ? `maker=${slug}` : `org=${slug}`;
};

export const organizationOf = (slug: string): Organization | undefined =>
  EVERY_ORGANIZATION.find((organization) => organization.slug === slug);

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
const madeFor = ({ makes = [] }: Organization): SportId[] =>
  makes.flatMap((what) => MADE_FOR[what] ?? []);

const isShown = ({ maker, office, sports, organization }: Place) =>
  office === true || (maker ? madeFor(organization) : sports).some(isOpen);
/** Its places on the map: those with a sport that is shown. */
export const shownPlaces = ({ places }: Organization): Place[] => places.filter(isShown);
const listed = (one: Organization) => shownPlaces(one).length > 0;

/** Those the wiki lists. */
export const ORGANIZATIONS = EVERY_ORGANIZATION.filter(listed);
export const MAKERS = EVERY_MAKER.filter(listed);
export const ONLY_FUNDERS = EVERY_FUNDER;

const PLACES: readonly Place[] = ORGANIZATIONS.flatMap(shownPlaces);

/** Those with an address: an organization without one is listed, and is not counted as a place. */
export const PLACE_COUNT = PLACES.filter(isPlaced).length;
export const MAKER_COUNT = MAKERS.length;

const MAKER_PLACES: readonly Place[] = MAKERS.flatMap(({ places }) => places);
const OFFICES: readonly Place[] = EVERY_FUNDER.flatMap(({ places }) => places);
const EVERYWHERE: readonly Place[] = [...PLACES, ...MAKER_PLACES, ...OFFICES];

/** What the map shows: one sport's places, the makers of equipment, who gives grants, or, with null, everything. */
export type Kind = SportId | 'makers' | 'grants' | null;

const offering = (kind: Kind): readonly Place[] => {
  if (kind === null) return EVERYWHERE;
  if (kind === 'makers') return MAKER_PLACES;
  if (kind === 'grants') return EVERYWHERE.filter(({ grants }) => grants);
  // With those who make what the sport needs: a maker of handcycles belongs to cycling.
  return [
    ...PLACES.filter(({ sports }) => sports.includes(kind)),
    ...MAKER_PLACES.filter(({ organization }) => madeFor(organization).includes(kind)),
  ];
};

/** The sports with at least one place to go, most places first: one with none is not offered. */
export const COUNTED_SPORTS = SPORTS.filter(({ id }) => isOpen(id))
  .map((sport) => ({
    ...sport,
    count: PLACES.filter((place) => isPlaced(place) && place.sports.includes(sport.id)).length,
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

const COUNTRY_WORDS: Readonly<Record<string, string>> = {
  USA: 'United States America US',
  UK: 'United Kingdom Great Britain England',
};

/** "thelionheart" of www.thelionheart.community: some are known by their address. Not its ending, or "co" would find each .com. */
const hostName = ({ website = '' }: Organization) =>
  /^https?:\/\/(?:www\.)?([^/.]+)\./i.exec(website)?.[1] ?? '';

const searched = new Map(
  EVERYWHERE.map((o) => [
    o.id,
    plain(
      [
        o.organization.name,
        hostName(o.organization),
        ...(o.organization.makes ?? []),
        ...HANDCYCLES.filter(({ maker }) => maker === o.organization.slug).map(({ name }) => name),
        o.grants && 'grant grants funding',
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

const HAVE = new Map(Object.entries(SAID).map(([activity, ids]) => [activity, new Set(ids)]));

/** What is shown and has every one of these words, or offers the sport they name where they say. */
export function matching(kind: Kind, words: string): Place[] {
  // Each word from its beginning, so that "co" finds Colorado and not Moscow.
  const has = (id: string, each: readonly string[]) => {
    const text = ` ${searched.get(id) ?? ''}`;
    return each.every((word) => text.includes(` ${word}`));
  };
  const each = plain(words).split(' ').filter(Boolean);
  const english = plain(inEnglish(words)).split(' ').filter(Boolean);
  // "Kayak Colorado" is not only what has kayak in its name.
  const meant = kind === 'makers' || kind === 'grants' ? null : sportIn(words);
  const others = meant?.rest.split(' ').filter(Boolean) ?? [];
  // "Tennis" is in the name of each table tennis club too.
  const only = meant?.activity === 'tennis' && meant.rest === '';
  const otherTennis = (id: string) =>
    only && HAVE.get('table-tennis')?.has(id) === true && !HAVE.get('tennis')?.has(id);
  return offering(kind).filter(
    ({ id, maker, organization, sports }) =>
      ((has(id, each) || has(id, english)) && !otherTennis(id)) ||
      (meant !== null &&
        (meant.activity
          ? // Only clubs that say they have tennis, not whoever has a ball game. Nor who makes chairs for one.
            !maker && HAVE.get(meant.activity)?.has(id) === true
          : (maker ? madeFor(organization) : sports).includes(meant.sport)) &&
        has(id, others)),
  );
}
