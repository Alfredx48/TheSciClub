import data from './data/events.json';
import type { Organization } from './organizations';

export interface CalendarEvent {
  title: string;
  /** Its next days, as YYYY-MM-DD, the first of which is the next one. */
  days: readonly string[];
  /** There are later ones too. */
  more?: true;
  /** Its last day, where it lasts several. */
  end?: string;
  /** As on the clock there, "18:00". */
  time?: string;
  place?: string;
  link?: string;
}

interface Calendar {
  /** Their own calendar. */
  link: string;
  /** The day it was read. */
  read: string;
  events: readonly CalendarEvent[];
}

/** Written by events/read.mjs from the organizations' own websites. */
const CALENDARS = data as unknown as Readonly<Record<string, Calendar>>;

/** What is still to come on their calendar, the next first, or null where nothing is known. */
export function calendarOf({ id }: Organization, day: string): Calendar | null {
  const known = CALENDARS[id];
  if (!known) return null;
  const events = known.events
    .map((event) => ({
      ...event,
      days: event.end
        ? event.days.filter(() => (event.end ?? '') >= day)
        : event.days.filter((one) => one >= day),
    }))
    .filter(({ days }) => days.length > 0)
    .toSorted((a, b) => (a.days[0] ?? '').localeCompare(b.days[0] ?? ''));
  return events.length > 0 ? { ...known, events } : null;
}
