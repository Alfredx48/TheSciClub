import funders from './data/grants.json';
import { dayWords, nextWindow, rangeWords, type Window } from './dates';

/** The grants are in data/grants.json, from each funder's own page, checked on GRANTS_CHECKED. */
export const GRANTS_CHECKED = '2026-12-22';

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

export interface Grant {
  name: string;
  amount: string;
  short: string;
  pays: readonly NeedId[];
  /** Who can apply. */
  who: readonly string[];
  link: string;
  covers?: readonly string[];
  not?: readonly string[];
  prepare?: readonly string[];
  /** Whom the money goes to, how soon it must be spent, and when one can apply again. */
  paid?: string;
  spend?: string;
  again?: string;
  /** When they answer. */
  decision?: string;
  /** Applications are taken between these days, where the funder gives both. */
  windows?: readonly Window[];
  /** Last days to apply, where the funder gives no first day. */
  deadlines?: readonly string[];
  /** The month it should open again, where no day is given: only to put it in order. */
  around?: string;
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
