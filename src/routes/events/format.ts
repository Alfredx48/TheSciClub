import type { EventDay } from '@/types/domain';

/**
 * Turning an event's timestamps into the strings the mock shows.
 *
 * Pure, and separate from the components, because this is where the bugs are:
 * every function here is a timezone question wearing a formatting costume. See
 * `ClubEvent.timezone` for why the event's zone wins over the viewer's.
 *
 * `Intl.DateTimeFormat` does the conversion rather than date arithmetic on a
 * `Date`. A Date is an instant, not a wall clock, so `getHours()` answers in
 * whatever zone the machine happens to be in — which is the viewer's zone on a
 * phone and UTC in CI, and that difference is exactly the kind of test that
 * passes everywhere except in front of somebody.
 */

/** The parts of the mock's date tile: `evParts()` in docs/index.html. */
export interface DateTileParts {
  /** Three letters, upper case: SAT. */
  dow: string;
  /** No leading zero: 5, not 05. */
  day: string;
  /** Three letters, upper case: SEP. */
  mon: string;
}

function partsIn(iso: string, timezone: string, options: Intl.DateTimeFormatOptions) {
  // en-US rather than the viewer's locale: the mock's tile is three English
  // letters in a fixed-width box, and a locale whose day abbreviation is longer
  // (or whose numerals are not Latin) would overflow it. The prose around the
  // tile is English too.
  const formatter = new Intl.DateTimeFormat('en-US', { ...options, timeZone: timezone });
  return Object.fromEntries(
    formatter.formatToParts(new Date(iso)).map((part) => [part.type, part.value]),
  );
}

export function dateTileParts(iso: string, timezone: string): DateTileParts {
  const parts = partsIn(iso, timezone, { weekday: 'short', day: 'numeric', month: 'short' });
  return {
    dow: (parts.weekday ?? '').toUpperCase(),
    day: parts.day ?? '',
    mon: (parts.month ?? '').toUpperCase(),
  };
}

/**
 * "10:00am", matching the mock. Lower case and unspaced, which is the mock's
 * own style and not what en-US produces ("10:00 AM").
 *
 * A time exactly on the hour keeps its ":00" rather than collapsing to "10am" —
 * the tile and the detail hero line up in a column, and a ragged one reads as
 * a mistake.
 */
export function timeOfDay(iso: string, timezone: string): string {
  const parts = partsIn(iso, timezone, { hour: 'numeric', minute: '2-digit', hour12: true });
  const period = (parts.dayPeriod ?? '').toLowerCase();
  return `${parts.hour ?? ''}:${parts.minute ?? ''}${period}`;
}

/** "14:00" as the cards write a time: "2:00pm". */
export function clockOf(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${String(hour)}:${String(m).padStart(2, '0')}${h < 12 ? 'am' : 'pm'}`;
}

/**
 * A multi-day event whose days have their own hours (20261128220000), a line
 * a run of days with the same hours (the owner, 2026-11-29): "Mon, Nov 30 –
 * Thu, Dec 10 · 9:00am – 8:00pm", then "Fri, Dec 11 · 10:00am – 2:00pm". A
 * day that differs, or a day left out, starts a new line.
 */
export function dayHoursLines(days: readonly EventDay[]): string[] {
  const name = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
      timeZone: 'UTC',
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });
  };
  const nextDay = (iso: string) => {
    const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
    return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  };
  const runs: { first: string; last: string; starts: string; ends: string }[] = [];
  for (const day of days) {
    const run = runs[runs.length - 1];
    if (run?.starts === day.starts && run.ends === day.ends && nextDay(run.last) === day.day) {
      run.last = day.day;
    } else runs.push({ first: day.day, last: day.day, starts: day.starts, ends: day.ends });
  }
  return runs.map((run) => {
    const when =
      run.first === run.last ? name(run.first) : `${name(run.first)} – ${name(run.last)}`;
    return `${when} · ${clockOf(run.starts)} – ${clockOf(run.ends)}`;
  });
}

/**
 * The time range, or just the start when there is no end.
 *
 * An end time on a different day is shown with its date ("10:00am – Sep 2,
 * 1:00pm"), because "10:00am – 1:00pm" for an overnight trip is wrong by a day
 * and looks right, which is the worst combination.
 */
export function timeRange(
  startIso: string,
  endIso: string | null,
  timezone: string,
  allDay = false,
): string {
  if (allDay) return allDayRange(startIso, endIso, timezone);
  const start = timeOfDay(startIso, timezone);
  if (!endIso) return start;

  const sameDay =
    partsIn(startIso, timezone, { year: 'numeric', month: 'short', day: 'numeric' }).day ===
      partsIn(endIso, timezone, { year: 'numeric', month: 'short', day: 'numeric' }).day &&
    partsIn(startIso, timezone, { month: 'short' }).month ===
      partsIn(endIso, timezone, { month: 'short' }).month;

  if (sameDay) return `${start} – ${timeOfDay(endIso, timezone)}`;

  const end = partsIn(endIso, timezone, { day: 'numeric', month: 'short' });
  return `${start} – ${end.month} ${end.day}, ${timeOfDay(endIso, timezone)}`;
}

/**
 * An all-day event (20261021000000): "All day", or "All day, to Nov 8" when it
 * runs over several days. Its end is the last day's 23:59.
 */
function allDayRange(startIso: string, endIso: string | null, timezone: string): string {
  if (!endIso || shortDate(endIso, timezone) === shortDate(startIso, timezone)) return 'All day';
  return `All day, to ${shortDate(endIso, timezone)}`;
}

/** "Sat, Sep 5 · 10:00am", month first (the owner, 2026-11-07). Just the day when all day. */
export function longWhen(iso: string, timezone: string, allDay = false): string {
  const parts = partsIn(iso, timezone, { weekday: 'short', day: 'numeric', month: 'short' });
  const day = `${parts.weekday}, ${parts.month} ${parts.day}`;
  return allDay ? day : `${day} · ${timeOfDay(iso, timezone)}`;
}

/**
 * A date inside a sentence: "Oct 14".
 *
 * `dateTileParts` upper-cases its month for the date tile, where it is set in
 * tracked-out small caps. The same string reads as shouting in prose, which is
 * where this goes.
 */
export function shortDate(iso: string, timezone: string): string {
  const parts = partsIn(iso, timezone, { day: 'numeric', month: 'short' });
  return `${parts.month} ${parts.day}`;
}

/**
 * A weekday inside a sentence: "Wed".
 *
 * `dateTileParts.dow` is upper-cased for the tile, where it is tracked-out
 * small caps under the number. In a line of prose it reads as shouting.
 */
export function shortWeekday(iso: string, timezone: string): string {
  return partsIn(iso, timezone, { weekday: 'short' }).weekday ?? '';
}

/**
 * Whether Going reaches the host as an RSVP (the owner, 2026-11-01): one made
 * in the club, by hand or by a calendar invite, always; one read from another
 * calendar only if its organization collects them (20261101080000). Every
 * event has Going all the same (2026-11-04): where it does not reach the host,
 * the button says Going rather than RSVP, and the member is told to follow up
 * with the host themselves.
 */
export function rsvpReachesHost(
  event: { handAdded: boolean },
  organization: { collectsRsvps?: boolean } | null,
): boolean {
  return event.handAdded || organization?.collectsRsvps === true;
}

/** "norcalsci.org" from its address, for "More details at". */
export function siteName(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, '');
  } catch {
    return 'their site';
  }
}
