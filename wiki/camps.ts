import list from '../jobs/event-ingest/camps.json';
import type { FunderId } from './grants';
import type { SportId } from './sports';

export interface Camp {
  /** Its page's name in the address. */
  id: string;
  name: string;
  /** The organization that runs it, its id here where it has a page, and its page where it gives grants. */
  host: string;
  org?: string;
  /** Who runs it with them. */
  with?: string;
  nameInClub?: string;
  by?: FunderId;
  where: string;
  /** The resort, park or building. */
  at?: string;
  from: string;
  to: string;
  about: string;
  /** Said on its card too, because it leaves people out. */
  only?: string;
  /** How to sign up, as far as the organizer says. */
  apply: string;
  /** `link` is where people sign up now, not only where to read about it. */
  open?: boolean;
  full?: boolean;
  cost?: string;
  help?: string;
  who?: readonly string[];
  plan?: readonly string[];
  link: string;
  /** Where to read about it, where `link` is only the form. */
  page?: string;
  /** For the club's calendar: the town with its state's two letters, and its time zone. */
  place: string;
  timezone: string;
  /** Why the club's calendar leaves it out, where it does. */
  notInClub?: string;
  sports: readonly SportId[];
}

interface CampBefore {
  name: string;
  by?: FunderId;
  where: string;
  when: string;
  link: string;
  /** Not for cycling. */
  other?: boolean;
}

/** A cost that is only a number in the sheet, such as 1495.0, as a price. */
const priceIn = (cost: string) =>
  /^\d+(?:\.0)?$/.test(cost) ? `$${Number(cost).toLocaleString('en-US')}` : cost;

/**
 * Multi-day camps, from each organizer's own page, checked on CAMPS_CHECKED. The list is
 * jobs/event-ingest/camps.json, which the club's calendar is filled from too.
 */
export const CAMPS_CHECKED = list.checked;
export const CAMPS: readonly Camp[] = (list.camps as readonly Camp[]).map((camp) =>
  camp.cost ? { ...camp, cost: priceIn(camp.cost) } : camp,
);
/** Held in 2026, with no 2027 dates on the organizer's page yet. */
export const CAMPS_BEFORE: readonly CampBefore[] = list.before;

/** Still to come, for one sport or for all, the soonest first. */
export const campsFrom = (day: string, sport: SportId | null): Camp[] =>
  CAMPS.filter(({ to, sports }) => to >= day && (!sport || sports.includes(sport)));

export const campOf = (id: string): Camp | undefined => CAMPS.find((camp) => camp.id === id);

const SHORTER: readonly (readonly [RegExp, string])[] = [
  [/^Closed, they are choosing among those who applied/, 'Closed, choosing from applicants'],
  [/^Open, with a form to say you are interested/, 'Open, by interest form'],
  [/\bby email or phone\b/, 'by phone or email'],
];

/** How to sign up, in fewer words and the same ones each time; whom to write or call stays. */
export const signUpWords = (apply: string): string =>
  SHORTER.reduce((words, [long, short]) => words.replace(long, short), apply);
