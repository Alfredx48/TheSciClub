import type { ActivityId } from './activities';
import data from './data/organizations.json';
import { GIVERS } from './grants';
import { HANDCYCLES } from './handcycles';
import { inEnglish } from './languages/words';
import {
  byName,
  isPlaced,
  type Kind,
  listed,
  MAKERS,
  madeFor,
  type Organization,
  organizationFrom,
  type Place,
  type Row,
  regionNames,
  regionOf,
  shownPlaces,
} from './organization';
import { SAID } from './said';
import { plain, sportIn } from './sport-words';

/*
 * Every organization, to be searched and put on the map: as big as the rest of the wiki's code
 * together, so only what comes with the map (lazy-find.tsx) reads this. What others need of it is
 * worked out when the wiki is built: counts.ts, equipped.ts and linked.ts.
 */

const ROWS = data as Row[];

/** All we know of, also those with only sports that are not shown yet: they have a page, and are not listed. */
export const EVERY_ORGANIZATION: readonly Organization[] =
  ROWS.map(organizationFrom).toSorted(byName);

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

/** Those the wiki lists. */
export const ORGANIZATIONS = EVERY_ORGANIZATION.filter(listed);
export const ONLY_FUNDERS = EVERY_FUNDER;

export const PLACES: readonly Place[] = ORGANIZATIONS.flatMap(shownPlaces);

/** Those with an address: an organization without one is listed, and is not counted as a place. */
export const PLACE_COUNT = PLACES.filter(isPlaced).length;

const MAKER_PLACES: readonly Place[] = MAKERS.flatMap(({ places }) => places);
const OFFICES: readonly Place[] = EVERY_FUNDER.flatMap(({ places }) => places);
const EVERYWHERE: readonly Place[] = [...PLACES, ...MAKER_PLACES, ...OFFICES];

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

/** The states and countries by their names: "Washington" is the state, not everybody of that name. */
const AREAS = new Map<string, (place: Place) => boolean>();
for (const [country, regions] of Object.entries(regionNames))
  for (const [code, name] of Object.entries(regions))
    AREAS.set(plain(name), (place) => place.country === country && place.region === code);
const ALSO_CALLED: Readonly<Record<string, readonly string[]>> = {
  USA: ['us', 'united states', 'america'],
  UK: ['united kingdom'],
};
for (const country of new Set(EVERYWHERE.flatMap((place) => place.country ?? [])))
  for (const name of [plain(country), ...(ALSO_CALLED[country] ?? [])])
    if (!AREAS.has(name)) AREAS.set(name, (place) => place.country === country);
/** Whether this is the name of a state or a country, and nothing else. */
export const isArea = (words: string): boolean => AREAS.has(plain(words));

/** What is shown and has every one of these words, or offers the sport they name where they say. With an activity, only those that say they have it, and not who makes chairs for it. */
export function matching(kind: Kind, words: string, activity?: ActivityId): Place[] {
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
  const those = activity
    ? offering(kind).filter(({ id, maker }) => !maker && HAVE.get(activity)?.has(id) === true)
    : offering(kind);
  const whole = AREAS.get(english.join(' '));
  if (whole) return those.filter(whole);
  const within = AREAS.get(others.join(' '));
  return those.filter((place) => {
    const { id, maker, organization, sports } = place;
    return (
      ((has(id, each) || has(id, english)) && !otherTennis(id)) ||
      (meant !== null &&
        (meant.activity
          ? // Only clubs that say they have tennis, not whoever has a ball game. Nor who makes chairs for one.
            !maker && HAVE.get(meant.activity)?.has(id) === true
          : (maker ? madeFor(organization) : sports).includes(meant.sport)) &&
        (within ? within(place) : has(id, others)))
    );
  });
}
