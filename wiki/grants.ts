import funders from './data/grants.json';
import { dayWords, nextWindow, rangeWords, type Window } from './dates';

/** The grants are in data/grants.json, from each funder's own page, checked on GRANTS_CHECKED. */
export const GRANTS_CHECKED = '2026-12-26';

export const NEEDS = [
  { id: 'sport', name: 'Sports equipment' },
  { id: 'camp', name: 'Camps and competitions' },
  { id: 'chair', name: 'Wheelchairs and medical' },
  { id: 'home', name: 'Home and vehicle' },
  { id: 'therapy', name: 'Therapy' },
  { id: 'tech', name: 'Technology' },
  { id: 'school', name: 'School and work' },
  { id: 'travel', name: 'Hospital visits' },
] as const;
export type NeedId = (typeof NEEDS)[number]['id'];
export const isNeed = (value: string | null): value is NeedId =>
  NEEDS.some(({ id }) => id === value);

/** How long the money waits once they say yes, which is the order to apply in. */
export const STEPS = [
  {
    step: 1,
    name: 'Apply first: the money waits',
    about: 'You have a year or more to spend it. Get these, then look for the rest.',
  },
  {
    step: 2,
    name: 'Then: spend it in time',
    about: 'You have less than a year. Know what you want and who sells it.',
  },
  {
    step: 3,
    name: 'Last: spend it right away',
    about: 'Apply when this is the last part you need.',
  },
  {
    step: 0,
    name: 'They do not say how long you have',
    about: 'Ask before you accept.',
  },
] as const;
export type Step = (typeof STEPS)[number]['step'];

export const CONDITIONS = [
  { id: 'sci', name: 'Spinal cord injury' },
  { id: 'amputation', name: 'Amputation or limb difference' },
  { id: 'other', name: 'Another physical disability' },
] as const;
export type ConditionId = (typeof CONDITIONS)[number]['id'];

export const PEOPLE = [
  { id: 'adults', name: 'Adult' },
  { id: 'kids', name: 'Under 18' },
  { id: 'service', name: 'Veteran or first responder' },
] as const;
export type PersonId = (typeof PEOPLE)[number]['id'];

/** Who can apply. What is left out they do not say. */
export interface Rules {
  disability: string;
  lives?: string;
  age?: string;
  money?: string;
  also?: readonly string[];
}

/** The same, for the filters. What is left out rules nobody out. */
export interface Fit {
  conditions?: readonly ConditionId[];
  /** Only for people in these states. */
  states?: readonly string[];
  /** For everybody in the United States, these states before the others. */
  first?: readonly string[];
  /** Outside the United States too. */
  beyond?: 'canada' | 'world';
  ages?: 'adults' | 'kids';
  /** Only for veterans, service members or first responders. */
  service?: boolean;
}

export interface Grant {
  name: string;
  amount: string;
  short: string;
  pays: readonly NeedId[];
  rules: Rules;
  /** Who can't apply. */
  cannot?: readonly string[];
  fit?: Fit;
  link: string;
  covers?: readonly string[];
  not?: readonly string[];
  prepare?: readonly string[];
  /** Whom the money goes to, how soon it must be spent, and when one can apply again. */
  paid?: string;
  spend?: string;
  /** How long they give is from Able Bodied's experience, not from their website. */
  spendFromUs?: boolean;
  step?: Exclude<Step, 0>;
  /** What they say about other grants for the same thing. */
  stack?: string;
  /** They pay only once the rest of the price is there. */
  last?: boolean;
  /** What they gave lately. */
  given?: string;
  again?: string;
  /** When they answer. */
  decision?: string;
  /** Applications are taken between these days, where the funder gives both. */
  windows?: readonly Window[];
  /** Last days to apply, where the funder gives no first day. */
  deadlines?: readonly string[];
  /** The month it should open again, where no day is given: only to put it in order. */
  around?: string;
  /** The days of a year they usually take applications, as MM-DD, where this year's are not posted. */
  usual?: readonly (readonly [from: string, to: string])[];
  /** When applications are taken, in words. */
  when?: string;
  allYear?: boolean;
  paused?: boolean;
}

export type FunderId = string;
export interface Funder {
  id: FunderId;
  name: string;
  about: string;
  website: string;
  email?: string;
  phone?: string;
  place?: string;
  /** The organization it is on the map, where it also runs programs. */
  org?: string;
  /** Where it is, for the map, where it only gives grants. */
  at?: { city: string; region: string; latitude: number; longitude: number };
  tips?: readonly string[];
  /** Said where their own page could not be read. */
  unchecked?: string;
  /** Helps people raise money, and gives none itself. */
  campaign?: boolean;
  grants: readonly Grant[];
}

export const FUNDERS = funders as unknown as readonly Funder[];
export const GIVERS = FUNDERS.filter(({ campaign }) => !campaign);
export const GRANT_COUNT = GIVERS.reduce((sum, { grants }) => sum + grants.length, 0);
export const funderOf = (id: FunderId): Funder | undefined =>
  FUNDERS.find((funder) => funder.id === id);
export const isFunder = (value: string | null): value is FunderId =>
  value !== null && !!funderOf(value);

/** A grant's part of its funder's page. */
export const partOf = ({ name }: Grant): string =>
  name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** The grants of an organization that also runs programs. */
export const funderBehind = ({ id }: { id: string }): Funder | undefined =>
  FUNDERS.find(({ org }) => org === id);

export type State = 'open' | 'next' | 'always' | 'closed';

/** The rounds after the one that is open or next, in words. */
export const laterRounds = ({ windows = [], deadlines = [] }: Grant, day: string): string[] => [
  ...windows
    .filter(({ closes }) => closes >= day)
    .toSorted((a, b) => a.opens.localeCompare(b.opens))
    .slice(1)
    .map(({ opens, closes }) => rangeWords(opens, closes)),
  ...deadlines
    .filter((last) => last >= day)
    .toSorted()
    .slice(1)
    .map((last) => `by ${dayWords(last)}`),
];

/** The same, after the first of them. */
export const roundsAfter = (grant: Grant, day: string): string => {
  const later = laterRounds(grant, day);
  return later.length > 0 ? `Then ${later.join(', and ')}` : '';
};

/** Where a grant is on a day: what to say, and what to sort by among those in the same state. */
export function stateOf(grant: Grant, day: string): { state: State; words: string; order: string } {
  const { windows = [], deadlines = [], around, when, allYear, paused } = grant;
  if (paused) return { state: 'closed', words: when ?? 'Paused', order: '' };
  const window = nextWindow(windows, day);
  if (window?.open)
    return {
      state: 'open',
      words: `Open now, until ${dayWords(window.closes)}`,
      order: window.closes,
    };
  if (window)
    return {
      state: 'next',
      words: `Apply ${rangeWords(window.opens, window.closes)}`,
      order: window.opens,
    };
  const deadline = deadlines.toSorted().find((last) => last >= day);
  if (deadline) return { state: 'next', words: `Apply by ${dayWords(deadline)}`, order: deadline };
  if (allYear) return { state: 'always', words: when ?? 'Open all year', order: '' };
  if (around && around >= day.slice(0, 7))
    return { state: 'next', words: when ?? 'Dates not posted yet', order: `${around}-99` };
  return { state: 'closed', words: when ?? 'Dates not posted yet', order: '' };
}

export interface Listed {
  funder: Funder;
  grant: Grant;
  state: State;
  words: string;
  order: string;
}

export interface About {
  condition: ConditionId | null;
  /** A state's code, or somewhere else. */
  state: string | null;
  person: PersonId | null;
}
export const ANYBODY: About = { condition: null, state: null, person: null };
export const CANADA = 'Canada';
export const ELSEWHERE = 'Elsewhere';

/** Whether somebody could apply, as far as the filters know. */
export function fits({ fit = {} }: Grant, { condition, state, person }: About): boolean {
  if (condition && fit.conditions && !fit.conditions.includes(condition)) return false;
  if (person !== 'service' && person && fit.service) return false;
  if (person === 'kids' ? fit.ages === 'adults' : person && fit.ages === 'kids') return false;
  if (!state) return true;
  if (state === ELSEWHERE) return fit.beyond === 'world';
  if (state === CANADA) return fit.beyond !== undefined;
  return !fit.states || fit.states.includes(state);
}

const NOT_STACKED: readonly NeedId[] = ['school', 'travel'];
/** Whether the second is not for a smaller group than the first. Its kind of injury is said beside it. */
const reaches = (one: Fit = {}, other: Fit = {}): boolean =>
  (!other.service || !!one.service) &&
  (!other.ages || other.ages === one.ages) &&
  (!other.states || !!one.states?.every((state) => other.states?.includes(state))) &&
  (!other.conditions ||
    !one.conditions ||
    one.conditions.some((condition) => other.conditions?.includes(condition)));

/** Grants from others for the same thing, in the order to apply for them. */
export function stackedWith(funder: Funder, grant: Grant, day: string): Listed[] {
  const [need] = grant.pays;
  if (!need || NOT_STACKED.includes(need)) return [];
  return listed(day, need).filter(
    (one) => one.funder !== funder && !one.grant.paused && reaches(grant.fit, one.grant.fit),
  );
}

export interface Bar {
  /** Parts of the twelve months, from 0 to 1. */
  from: number;
  to: number;
  /** The funder gave these days. The others are when they usually ask. */
  sure: boolean;
}

/** The first days of the twelve months that begin with this day's. */
export function monthsFrom(day: string): string[] {
  const [year = 0, month = 1] = day.split('-').map(Number);
  return Array.from({ length: 12 }, (_, n) => {
    const at = month - 1 + n;
    return `${year + Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}-01`;
  });
}

/** Where a day is in those months, from 0 to 1: each is as wide as the others. */
export function placeOf(date: string, months: readonly string[]): number {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const [firstYear = 0, firstMonth = 1] = (months[0] ?? '').split('-').map(Number);
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const at = (year - firstYear) * 12 + (month - firstMonth) + (day - 1) / length;
  return Math.min(1, Math.max(0, at / 12));
}

/** A month to apply before a last day with no first one. */
const LEAD = 30;
const daysBefore = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

/** When one can apply in the twelve months from this one. */
export function barsOf(grant: Grant, day: string): Bar[] {
  const { windows = [], deadlines = [], usual = [], allYear, paused } = grant;
  if (paused) return [];
  if (allYear) return [{ from: 0, to: 1, sure: true }];
  const months = monthsFrom(day);
  const posted = [
    ...windows,
    ...deadlines.map((closes) => ({ opens: daysBefore(closes, LEAD), closes })),
  ].filter(({ closes }) => closes >= day);
  const year = Number(day.slice(0, 4));
  // Where they gave this year's days, the usual ones say nothing more.
  const expected = posted.length > 0 ? [] : usual;
  const guessed = [year, year + 1].flatMap((y) =>
    expected.map(([from, to]) => ({ opens: `${y}-${from}`, closes: `${y}-${to}` })),
  );
  return [
    ...posted.map((one) => ({ ...one, sure: true })),
    ...guessed.filter(({ closes }) => closes >= day).map((one) => ({ ...one, sure: false })),
  ]
    .map(({ opens, closes, sure }) => ({
      from: placeOf(opens, months),
      to: placeOf(daysBefore(closes, -1), months),
      sure,
    }))
    .filter(({ from, to }) => to > from)
    .toSorted((a, b) => a.from - b.from);
}

/** Every grant for a need, or for any: soonest first, and by name where there is no date. */
export function listed(day: string, need: NeedId | null): Listed[] {
  return FUNDERS.flatMap((funder) =>
    funder.grants
      .filter(({ pays }) => !need || pays.includes(need))
      .map((grant) => ({ funder, grant, ...stateOf(grant, day) })),
  ).toSorted((a, b) => a.order.localeCompare(b.order));
}

/** For most people and most equipment, not for one place, age or kind of injury. */
const FOR_MANY = ['kelly-brush', 'challenged-athletes', 'gohawkeye'];

/** One grant for sports equipment from each of those. */
export const forEquipment = (day: string): Listed[] => {
  return FOR_MANY.flatMap((id) => {
    const funder = funderOf(id);
    const grant = funder?.grants.find(({ pays }) => pays.includes('sport'));
    return funder && grant ? [{ funder, grant, ...stateOf(grant, day) }] : [];
  });
};

const STATES: readonly State[] = ['open', 'next'];
const NOT_FOR_SPORT: readonly NeedId[] = ['school', 'travel'];

/** The next ones with a date, one for each funder, for the front page. */
export function comingUp(day: string, count: number): Listed[] {
  const seen = new Set<FunderId>();
  return listed(day, null)
    .filter(({ state, grant }) => {
      return STATES.includes(state) && grant.pays.some((need) => !NOT_FOR_SPORT.includes(need));
    })
    .toSorted((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state))
    .filter(({ funder }) => !seen.has(funder.id) && seen.add(funder.id))
    .slice(0, count);
}
