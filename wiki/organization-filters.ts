import { everyDetailsOf as detailsOf } from './every-details';
import type { Cost, Filters, Offer } from './filters';
import { handcycleOf, type StyleId } from './handcycles';
import { type Kind, makerOf, type Organization } from './organization';
import type { SportFact } from './organization-pages';
import { ORGANIZATIONS } from './organizations';
import { isSport, SPORTS, type SportId } from './sports';

/*
 * Read from what the organizations' pages say, so loaded with the first filter and not with the map
 * (organization-pages.ts).
 */

/** What a sport's own facts say under this name, its programs' included. */
function factsOf(organization: Organization, sport: SportId, name: string): string[] {
  const { facts = [], programs = [] } = detailsOf(organization).sports?.[sport] ?? {};
  const all: readonly SportFact[] = [...facts, ...programs.flatMap((one) => one.facts ?? [])];
  return all.filter((fact) => fact.name === name).map(({ value }) => value);
}
const SPORT_IDS = SPORTS.map(({ id }) => id);

/** The checkmarks on its page. Handcycling has its own there, which say nothing about its other sports. */
function offersOf(organization: Organization, kind: Kind): Offer[] {
  const said = (detailsOf(organization).offers ?? []).filter(
    (offer) => !isSport(kind) || /^handcycl/i.test(offer) === (kind === 'cycling'),
  );
  const has = (what: RegExp) => said.some((offer) => what.test(offer));
  const found: Offer[] = [];
  if (has(/lessons$/i)) found.push('lessons');
  if (has(/borrow or rent$/i)) found.push('rentals');
  if (has(/events$/i)) found.push('events');
  return found.length > 0 ? found : ['unknown'];
}

const PRICE = /[$£€]\s?\d|\bfees?\b|price|\bpaid\b|\bpay\b/i;
const FREE = /\bfree\b|\bno fee\b/i;
const VETERANS =
  /free for (?:people with .* and )?(?:disabled |wounded )?(?:veterans|military)|veterans (?:are )?free|veterans get one free/gi;
const HELP =
  /(?<!no )scholarship|financial (?:help|assistance|aid)|sliding|ability to pay|aid available|cost share|hardship|turned away|waived if you need/i;
/** Free for somebody else, or for the few who qualify. */
const NOT_FOR_ALL = /free companion|helper comes free|free lessons|no fee(?=s)/gi;
/** Free to begin with, or for some of what it does. */
const NOT_ALL_OF_IT =
  /\bmost\b|\bdemo\b|\btaster\b|\btry-|\bvaries\b|% off|sliding|for children|park entry/i;

/** What words such as "Free for veterans; scholarships" say. What is known and not free is paid. */
export function costsIn(texts: readonly string[]): Cost[] {
  if (texts.length === 0) return ['unknown'];
  const found: Cost[] = [];
  const free = texts.filter((text) =>
    FREE.test(text.replaceAll(VETERANS, '').replaceAll(NOT_FOR_ALL, '')),
  );
  const paid = (text: string) => PRICE.test(text.replaceAll(/\bno fee\b/gi, ''));
  if (free.length > 0) {
    const all = free.length === texts.length;
    found.push(
      all && !texts.some((text) => paid(text) || NOT_ALL_OF_IT.test(text)) ? 'free' : 'partly',
    );
  }
  if (texts.some((text) => text.search(VETERANS) >= 0)) found.push('veterans');
  if (texts.some((text) => HELP.test(text))) found.push('help');
  if (free.length === 0 && (found.length === 0 || texts.some(paid))) found.push('paid');
  return found;
}

/** For one sport, what it costs there, where that is told apart. */
function costsOf(organization: Organization, kind: Kind): Cost[] {
  if (isSport(kind)) {
    const here = factsOf(organization, kind, 'Cost');
    if (here.length > 0) return costsIn(here);
  }
  const { cost, sports = {} } = detailsOf(organization);
  const own = SPORT_IDS.flatMap((sport) => factsOf(organization, sport, 'Cost'));
  const said = [...(cost ? [cost] : []), ...own];
  if (said.length > 0) return costsIn(said);
  // Some say it only in the sentence about the sport: "Free beach wheelchairs at Mission Beach".
  const notes = (isSport(kind) ? [kind] : SPORT_IDS).flatMap((sport) => sports[sport]?.note ?? []);
  return costsIn(
    notes.filter((note) => (FREE.test(note) && !/free online/i.test(note)) || PRICE.test(note)),
  );
}

export interface Item {
  id: string;
  name: string;
}

const ANY_HANDCYCLE = 'Handcycles, any kind';
/** Types in the guide that are not cranked by hand. */
const NO_HANDCYCLE: ReadonlySet<StyleId> = new Set<StyleId>(['a-atv', 'recumbent-trike']);

/** What they have besides handcycles, by the words they use for it. */
const GEAR: readonly { id: string; name: string; words: RegExp; sports?: readonly SportId[] }[] = [
  { id: 'handcycles', name: ANY_HANDCYCLE, words: /handcycle|hand bike/i },
  { id: 'trikes', name: 'Recumbents and trikes', words: /recumbent|\btrikes?\b/i },
  { id: 'tandems', name: 'Tandems', words: /\btandem/i },
  { id: 'sit-skis', name: 'Sit-skis, mono-skis, bi-skis', words: /\b(?:sit|mono|bi)[- ]?skis?\b/i },
  { id: 'water-skis', name: 'Water skis', words: /\bwater skis\b/i },
  { id: 'kayaks', name: 'Kayaks', words: /\bkayaks\b/i },
  {
    id: 'beach-wheelchairs',
    name: 'Beach wheelchairs',
    words: /\b(?:beach|sand)\b[\w -]*chair|hippocampe|de-bug/i,
  },
  {
    id: 'off-road-chairs',
    name: 'Off-road wheelchairs',
    words:
      /\bgrit\b|extreme motus|terrainhopper|trackz|trackchair|track chair|renegade|hiking chair|joëlette|trailrider|(?:off-road|all-terrain)[\w -]* (?:wheel)?chair/i,
  },
  {
    id: 'sport-wheelchairs',
    name: 'Sport wheelchairs',
    words: /\b(?:sports?|tennis|basketball|rugby) (?:wheel)?chairs/i,
  },
  { id: 'racing-wheelchairs', name: 'Racing wheelchairs', words: /\bracing\b[\w ]* ?chair/i },
  { id: 'sleds', name: 'Ice sleds', words: /\bsleds?\b/i, sports: ['ice'] },
  { id: 'surfboards', name: 'Surfboards', words: /surfboard/i },
  { id: 'bows', name: 'Bows', words: /\bbows\b/i },
];

/** Sentences, not lists of equipment: "handcycles are not mentioned", or a machine in a gym. */
const LEFT_OUT = /[^.;]*\b(?:no handcycles|not mentioned)\b[^.;]*/gi;

function equipmentOf(organization: Organization): Item[] {
  const { equipment = [], gear = '', offers = [], sports = {} } = detailsOf(organization);
  const found = new Map<string, string>();
  for (const { cycle, maker, name } of equipment) {
    const model = cycle ? handcycleOf(cycle) : undefined;
    if (model) found.set(`cycle:${model.slug}`, model.name);
    const by = makerOf(model?.maker ?? maker ?? '');
    if (by) found.set(`maker:${by.slug}`, by.name);
    if (model ? !NO_HANDCYCLE.has(model.style) : /handcycle/i.test(name))
      found.set('handcycles', ANY_HANDCYCLE);
    else if (!model && !by) found.set(`name:${name}`, name);
  }
  const said = SPORT_IDS.filter((sport) => sport !== 'fitness').map((sport) => ({
    sport,
    text: [
      ...factsOf(organization, sport, 'Equipment'),
      // The sentence about a beach is about its wheelchairs. Others name what they do not have too.
      ...(sport === 'beach' ? [sports.beach?.note ?? ''] : []),
    ]
      .join('; ')
      .replaceAll(LEFT_OUT, ''),
  }));
  for (const { id, name, words, sports: only } of GEAR) {
    const there = said.some(
      ({ sport, text }) => (!only || only.includes(sport)) && words.test(text),
    );
    if (there || words.test(gear)) found.set(id, name);
  }
  if (offers.some((offer) => /^handcycles/i.test(offer))) found.set('handcycles', ANY_HANDCYCLE);
  return [...found].map(([id, name]) => ({ id, name }));
}

const HAVE: ReadonlyMap<Organization, readonly Item[]> = new Map(
  ORGANIZATIONS.map((organization) => [organization, equipmentOf(organization)]),
);

const ALL = [...HAVE.values()].flat();
const models = new Set(ALL.flatMap(({ id }) => (id.startsWith('cycle:') ? id.slice(6) : [])));
/** Its maker's name stands for the handcycle where nobody says which model they have. */
const noModelOf = (maker: string) =>
  ![...models].some((slug) => handcycleOf(slug)?.maker === maker);

export interface Equipped extends Item {
  /** A handcycle by its name, not a kind of equipment. */
  named: boolean;
  /** Organizations that have it. */
  count: number;
}

/** Everything that somebody says they have, what most of them have first. */
export const EQUIPMENT: readonly Equipped[] = [
  ...new Map(ALL.map((item) => [item.id, item])).values(),
]
  .map(({ id, name }) => {
    const [kind, slug = ''] = id.split(':');
    const alone = kind === 'maker' && noModelOf(slug);
    return {
      id,
      name: kind === 'maker' && !alone ? `${name}, any model` : name,
      // A maker of track chairs alone has no handcycle to stand for.
      named: kind === 'cycle' || (alone && makerOf(slug)?.makes?.includes('Handcycles') === true),
      count: ALL.filter((one) => one.id === id).length,
    };
  })
  .toSorted((a, b) => b.count - a.count || a.name.localeCompare(b.name));

const meets = <T>(asked: readonly T[], has: readonly T[]) =>
  asked.length === 0 || asked.some((one) => has.includes(one));

/** For one sport, or, with null, for whatever the organization does. */
export function passes(
  organization: Organization,
  kind: Kind,
  { offers, costs, equipment, noClubs }: Filters,
): boolean {
  const had = HAVE.get(organization)?.map(({ id }) => id) ?? [];
  return (
    !(noClubs && organization.club) &&
    (offers.length === 0 || meets(offers, offersOf(organization, kind))) &&
    (costs.length === 0 || meets(costs, costsOf(organization, kind))) &&
    meets(equipment, had.length > 0 ? had : ['unknown'])
  );
}
