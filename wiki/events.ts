import { toldOf } from './known';
import type { Organization } from './organization';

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

/** As data/events.json has it, which events/read.mjs writes from the organizations' own websites. */
export interface Calendar {
  /** Their own calendar. */
  link: string;
  /** The day it was read. */
  read: string;
  events: readonly CalendarEvent[];
}

/** What is still to come on their calendar, the next first, or null where nothing is known. */
export function calendarOf(organization: Organization, day: string): Calendar | null {
  const known = toldOf(organization)?.calendar;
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
