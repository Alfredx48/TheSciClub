import { type DateParts, EMPTY_DATE_PARTS, readDate } from '@/lib/date-parts';
import { type EventDraftPayload, HAND_ADDED_TIMEZONE, type RepeatRule } from '@/lib/events';
import type { ClubEvent, EventDay, EventFormat, Organization } from '@/types/domain';

/**
 * The event form's rules, as pure functions: who may add what, how a typed
 * time becomes an instant, and what is still missing.
 *
 * None of it is the permission check. `save_event` (20261005020000) checks all
 * of it again; this decides what to draw and says what is missing before the
 * button is pressed rather than after.
 */

/** The host choice for an event no organization runs: the owner's "self or community hosted". */
export const NO_ORGANIZATION = 'none';

export interface EventDraft {
  /** An organization id, `NO_ORGANIZATION`, or '' when nothing is chosen yet. */
  host: string;
  /** Who hosts it, in words, when no organization does. */
  hostName: string;
  title: string;
  description: string;
  accessDetails: string;
  date: DateParts;
  /** As typed: "6:30 pm". */
  startTime: string;
  endTime: string;
  /** Ends on a later day, `endDate` (the owner, 2026-11-28; 20261128210000). */
  multiDay: boolean;
  endDate: DateParts;
  /** No times: midnight to the last day's 23:59, as a calendar's all-day event. */
  allDay: boolean;
  /** On a run of days, each day its own hours (the owner, 2026-11-28; 20261128220000). */
  ownHours: boolean;
  /** Each day's times as typed, from the first day; a day not given takes Starts and Ends. */
  dayHours: DayHours[];
  format: EventFormat | null;
  location: string;
  city: string;
  /** Two letters; '' keeps what is saved. The host's own by default. */
  state: string;
  url: string;
  registrationUrl: string;
  /** The video call to join, for an online or hybrid event (20261106070000). */
  meetingUrl: string;
  /** Optional, as typed; a picked address fills it (20261121040000). */
  postalCode: string;
  /** Only offered when adding an event; a date already made is changed alone. */
  repeat: RepeatChoice;
  /** Custom only, as typed. */
  repeatEvery: string;
  repeatUnit: RepeatRule['unit'];
  repeatEnd: RepeatEnd;
  /** Custom "ends on", as the date input gives it: YYYY-MM-DD. */
  repeatUntil: string;
  /** Custom "ends after", as typed. */
  repeatCount: string;
}

/** The Repeats dropdown, after Google Calendar's (the owner, 2026-10-10). */
/** One day's times as typed. */
export interface DayHours {
  start: string;
  end: string;
}

export type RepeatChoice = 'none' | 'daily' | 'weekly' | 'monthly' | 'custom';
export type RepeatEnd = 'never' | 'on' | 'after';

export const TITLE_MAX = 140;
export const DESCRIPTION_MAX = 4000;
export const ACCESS_DETAILS_MAX = 1000;
export const HOST_NAME_MAX = 120;
export const LOCATION_MAX = 300;
export const CITY_MAX = 100;

/* --------------------------------------------------------------- who may */

/**
 * Whether the viewer may change or delete this event, as far as can be told
 * here: one added by hand, and either they are an administrator or it is an
 * organization's they speak for. One with no organization may also be the
 * viewer's own, which only the database knows (useMayChangeEvent).
 */
export function mayChangeEvent(
  event: ClubEvent,
  isAdmin: boolean,
  myOrganizations: Set<string>,
): boolean {
  // An imported event, only by an administrator (20261012060000): their
  // change is kept over the nightly import until they revert it.
  if (!event.handAdded) return isAdmin;
  if (isAdmin) return true;
  return event.organizationId !== null && myOrganizations.has(event.organizationId);
}

/** The organizations the viewer may pick as host: all of them for an administrator. */
export function hostOptions(
  organizations: Organization[],
  isAdmin: boolean,
  myOrganizations: Set<string>,
): Organization[] {
  return isAdmin ? organizations : organizations.filter((o) => myOrganizations.has(o.id));
}

/* --------------------------------------------------------------- drafts */

/**
 * A fresh form. With exactly one organization to choose from it is chosen;
 * otherwise nothing is, so an administrator never posts for NorCal SCI by
 * leaving a default alone.
 */
export function emptyDraft(onlyHost: string | null, hostState = ''): EventDraft {
  return {
    host: onlyHost ?? '',
    hostName: '',
    title: '',
    description: '',
    accessDetails: '',
    date: EMPTY_DATE_PARTS,
    startTime: '',
    endTime: '',
    multiDay: false,
    endDate: EMPTY_DATE_PARTS,
    allDay: false,
    ownHours: false,
    dayHours: [],
    format: null,
    location: '',
    city: '',
    state: hostState,
    url: '',
    registrationUrl: '',
    meetingUrl: '',
    postalCode: '',
    ...NO_REPEAT,
  };
}

const NO_REPEAT = {
  repeat: 'none',
  repeatEvery: '2',
  repeatUnit: 'week',
  repeatEnd: 'never',
  repeatUntil: '',
  repeatCount: '10',
} as const satisfies Partial<EventDraft>;

/** The form for an event already on the calendar, in its own zone. */
export function draftFromEvent(event: ClubEvent): EventDraft {
  const start = wallClock(event.startTime, event.timezone);
  const end = event.endTime ? wallClock(event.endTime, event.timezone) : null;
  // A later day, unless it is an evening that ends in the small hours.
  const laterDay =
    end !== null &&
    (end.year !== start.year || end.month !== start.month || end.day !== start.day) &&
    (event.allDay ||
      Date.parse(event.endTime ?? '') - Date.parse(event.startTime) > OVERNIGHT_MAX_MS);
  return {
    host: event.organizationId ?? NO_ORGANIZATION,
    hostName: event.hostName ?? '',
    title: event.title,
    description: event.description,
    accessDetails: event.accessDetails ?? '',
    date: { month: String(start.month), day: String(start.day), year: String(start.year) },
    endTime: end && !event.allDay ? timeText(end.hour, end.minute) : '',
    startTime: event.allDay ? '' : timeText(start.hour, start.minute),
    multiDay: laterDay,
    endDate: laterDay
      ? { month: String(end.month), day: String(end.day), year: String(end.year) }
      : EMPTY_DATE_PARTS,
    allDay: event.allDay,
    ownHours: Boolean(event.days?.length),
    dayHours: (event.days ?? []).map((d) => ({
      start: clockText(d.starts),
      end: clockText(d.ends),
    })),
    format: event.format,
    location: event.location,
    city: event.city ?? '',
    state: event.state ?? '',
    url: event.url ?? '',
    registrationUrl: event.registrationUrl ?? '',
    meetingUrl: event.meetingUrl ?? '',
    postalCode: event.postalCode ?? '',
    ...NO_REPEAT,
  };
}

/* --------------------------------------------------------------- repeats */

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];

/**
 * What the dropdown calls Weekly and Monthly for the date chosen, as Google
 * does: "Weekly on Friday", "Monthly on the third Friday". Before a date is
 * chosen, just "Weekly" and "Monthly". Monthly is the same weekday of the
 * same week, which is how groups are scheduled — and what the database makes
 * (event_series_step).
 */
export function repeatLabels(dateIso: string | null): Record<RepeatChoice, string> {
  const day = dateIso ? weekdayOf(dateIso) : null;
  return {
    none: 'Does not repeat',
    daily: 'Daily',
    weekly: day ? `Weekly on ${day.name}` : 'Weekly',
    monthly: day ? `Monthly on the ${ORDINALS[day.week - 1] ?? 'last'} ${day.name}` : 'Monthly',
    custom: 'Custom…',
  };
}

function weekdayOf(dateIso: string): { name: string; week: number } {
  const [y, m, d] = dateIso.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return { name: WEEKDAYS[date.getUTCDay()] ?? '', week: Math.ceil(d / 7) };
}

export type RepeatReading = { ok: true; rule: RepeatRule | null } | { ok: false; problem: string };

/**
 * The rule a draft's Repeats asks for, against its first date. Daily, Weekly
 * and Monthly never end, as Google's do; Custom says how often and, if it
 * ends, when. The database checks the same bounds (save_event_series).
 */
export function readRepeat(draft: EventDraft, firstDateIso: string): RepeatReading {
  switch (draft.repeat) {
    case 'none':
      return { ok: true, rule: null };
    case 'daily':
      return { ok: true, rule: { unit: 'day', every: 1, endsOn: null, endsAfter: null } };
    case 'weekly':
      return { ok: true, rule: { unit: 'week', every: 1, endsOn: null, endsAfter: null } };
    case 'monthly':
      return { ok: true, rule: { unit: 'month', every: 1, endsOn: null, endsAfter: null } };
    case 'custom':
      break;
  }
  const every = wholeNumber(draft.repeatEvery);
  if (every === null || every < 1 || every > 30) {
    return { ok: false, problem: 'Repeats every: a number from 1 to 30.' };
  }
  if (draft.repeatEnd === 'on') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.repeatUntil)) {
      return { ok: false, problem: 'Ends on: choose the last date.' };
    }
    if (draft.repeatUntil <= firstDateIso) {
      return { ok: false, problem: 'Ends on: choose a date after the first one.' };
    }
    return {
      ok: true,
      rule: { unit: draft.repeatUnit, every, endsOn: draft.repeatUntil, endsAfter: null },
    };
  }
  if (draft.repeatEnd === 'after') {
    const count = wholeNumber(draft.repeatCount);
    if (count === null || count < 2 || count > 100) {
      return { ok: false, problem: 'Ends after: a number of dates from 2 to 100.' };
    }
    return { ok: true, rule: { unit: draft.repeatUnit, every, endsOn: null, endsAfter: count } };
  }
  return { ok: true, rule: { unit: draft.repeatUnit, every, endsOn: null, endsAfter: null } };
}

function wholeNumber(text: string): number | null {
  const t = text.trim();
  return /^\d+$/.test(t) ? Number(t) : null;
}

/**
 * One sentence saying what will be made, under the dropdown, so the choice is
 * read back before it is saved: "Every Friday, with no end date."
 */
export function describeRepeat(rule: RepeatRule, firstDateIso: string): string {
  const day = weekdayOf(firstDateIso);
  const plural = { day: 'days', week: 'weeks', month: 'months' }[rule.unit];
  let what: string;
  if (rule.unit === 'day') what = rule.every === 1 ? 'Every day' : `Every ${rule.every} days`;
  else if (rule.unit === 'week')
    what = rule.every === 1 ? `Every ${day.name}` : `Every ${rule.every} ${plural} on ${day.name}`;
  else {
    const nth = `the ${ORDINALS[day.week - 1] ?? 'last'} ${day.name}`;
    what =
      rule.every === 1
        ? `${capitalise(nth)} of every month`
        : `Every ${rule.every} months on ${nth}`;
  }
  if (rule.endsAfter !== null) return `${what}, ${rule.endsAfter} times in all.`;
  if (rule.endsOn !== null) return `${what}, until ${longDate(rule.endsOn)}.`;
  return `${what}, with no end date. Delete a date and the ones after it to stop.`;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function longDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

/* ---------------------------------------------------------------- times */

export interface TimeOfDay {
  hour: number;
  minute: number;
}

export type TimeReading =
  | { kind: 'empty' }
  | { kind: 'time'; time: TimeOfDay }
  | { kind: 'invalid'; problem: string };

/**
 * A time as somebody would type or say it: "7pm", "7:30 pm", "7.30 p.m.",
 * "19:00", "noon". A typed box rather than the browser's time picker for the
 * reason the date is three boxes (lib/date-parts.ts): voice control and a
 * switch can fill a box, and cannot name a picker's segments.
 *
 * Twelve-hour times need am or pm. "7:30" alone is a guess either way, and a
 * support group listed at 7:30 in the morning is somebody's wasted trip.
 */
export function readTime(text: string): TimeReading {
  const t = text.trim().toLowerCase();
  if (!t) return { kind: 'empty' };
  if (t === 'noon' || t === 'midday') return { kind: 'time', time: { hour: 12, minute: 0 } };
  if (t === 'midnight') return { kind: 'time', time: { hour: 0, minute: 0 } };

  const match = /^(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?|a|p)?$/.exec(t);
  if (!match?.[1]) return { kind: 'invalid', problem: 'Write a time like 6:30 pm.' };
  const hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const half = match[3]?.startsWith('a') ? 'am' : match[3]?.startsWith('p') ? 'pm' : null;
  if (minute > 59) return { kind: 'invalid', problem: 'The minutes go up to 59.' };

  if (half) {
    if (hour < 1 || hour > 12) return { kind: 'invalid', problem: 'Write a time like 6:30 pm.' };
    const h24 = (hour % 12) + (half === 'pm' ? 12 : 0);
    return { kind: 'time', time: { hour: h24, minute } };
  }
  // 13:00 to 23:59, and 0:00, cannot be anything but a 24-hour time.
  if (hour >= 13 && hour <= 23) return { kind: 'time', time: { hour, minute } };
  if (hour === 0) return { kind: 'time', time: { hour: 0, minute } };
  if (hour > 23) return { kind: 'invalid', problem: 'Write a time like 6:30 pm.' };
  return { kind: 'invalid', problem: 'Add am or pm.' };
}

export type Half = 'am' | 'pm';

const HALF_AT_END = /\s*(a\.?\s*m\.?|p\.?\s*m\.?|a|p)\s*$/;

/** The am or pm a typed time ends with, if it has a number and one. */
export function halfOf(text: string): Half | null {
  const t = text.trim().toLowerCase();
  if (!/\d/.test(t)) return null;
  const found = HALF_AT_END.exec(t)?.[1];
  return found ? (found.startsWith('a') ? 'am' : 'pm') : null;
}

/** The typed time with this am or pm in place of any it had (the am/pm buttons). */
export function withHalf(text: string, half: Half): string {
  if (!/\d/.test(text)) return text;
  return `${text.trim().replace(HALF_AT_END, '').trim()} ${half}`;
}

/**
 * An end typed without am or pm, after a start that has one (the owner,
 * 2026-11-28): the half that makes it the first such time after the start.
 * 6:30 pm to "8" is 8 pm; 11 am to "1" is 1 pm. Null when it cannot be
 * either, or already says.
 */
export function halfAfter(endText: string, start: TimeOfDay): Half | null {
  if (halfOf(endText) || !/\d/.test(endText)) return null;
  const minutes = (t: TimeOfDay) => t.hour * 60 + t.minute;
  const from = minutes(start);
  for (const half of ['am', 'pm'] as const) {
    const read = readTime(withHalf(endText, half));
    if (read.kind === 'time' && minutes(read.time) > from) return half;
  }
  return null;
}

/** "14:00" as the form shows it back: "2:00 pm". */
function clockText(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return timeText(h, m);
}

/** "6:30 pm", the way the form shows a time back. */
export function timeText(hour: number, minute: number): string {
  const half = hour < 12 ? 'am' : 'pm';
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:${String(minute).padStart(2, '0')} ${half}`;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

/** An instant, as the clock on the wall reads it in `zone`. */
export function wallClock(iso: string, zone: string): WallClock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  }).formatToParts(new Date(iso));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
  };
}

/**
 * Resolve a wall time by checking the offsets on either side of the date.
 * A spring gap has no matching instant; an autumn repeat uses the first one.
 */
export function wallTimeToIso(
  date: { year: number; month: number; day: number },
  time: TimeOfDay,
  zone: string,
): string | null {
  const target = Date.UTC(date.year, date.month - 1, date.day, time.hour, time.minute);
  const offsets = new Set<number>();
  for (const delta of [-86400000, 0, 86400000]) {
    const instant = target + delta;
    const w = wallClock(new Date(instant).toISOString(), zone);
    offsets.add(Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute) - instant);
  }
  const candidates = [...offsets].map((offset) => target - offset).sort((a, b) => a - b);
  for (const candidate of candidates) {
    const iso = new Date(candidate).toISOString();
    const w = wallClock(iso, zone);
    if (
      w.year === date.year &&
      w.month === date.month &&
      w.day === date.day &&
      w.hour === time.hour &&
      w.minute === time.minute
    )
      return iso;
  }
  return null;
}

/* ---------------------------------------------------------------- links */

/**
 * A link as somebody pasted or typed it. "norcalsci.org/picnic" is given its
 * https:// rather than refused; anything that is not a web address is refused,
 * because the database will refuse it too.
 */
export function readLink(text: string): { ok: true; url: string } | { ok: false } {
  const t = text.trim();
  if (!t) return { ok: true, url: '' };
  if (/^https?:\/\/\S+$/i.test(t)) return { ok: true, url: t };
  if (/^[^\s:/]+\.[^\s]+$/.test(t) && !/^[a-z][a-z0-9+.-]*:/i.test(t)) {
    return { ok: true, url: `https://${t}` };
  }
  return { ok: false };
}

/* ----------------------------------------------------------------- when */

/** An end earlier on the clock is the next morning up to this long after the start. */
export const OVERNIGHT_MAX_MS = 12 * 60 * 60 * 1000;
/** A multi-day event lasts a month at most. */
export const MULTI_DAY_MAX_DAYS = 31;

export type WhenReading =
  | {
      ok: true;
      dateIso: string;
      startTime: string;
      endTime: string | null;
      allDay: boolean;
      /** How long it lasts, or null with no end. */
      minutes: number | null;
      /** The wall clock's end, for saying it back. */
      endWall: { dateIso: string; time: TimeOfDay } | null;
      /** Each day's own hours, when it has them. */
      days: EventDay[] | null;
    }
  | {
      ok: false;
      problem: string;
      /** An end whose am or pm was likely the wrong one: what it likely meant. */
      fix?: string;
    };

const DST_FORWARD =
  'that time does not exist because the clocks move forward. Choose another time.';

function addDays(iso: string, days: number): { year: number; month: number; day: number } {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d + days));
  return { year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate() };
}

function isoOf(day: { year: number; month: number; day: number }): string {
  return `${String(day.year)}-${String(day.month).padStart(2, '0')}-${String(day.day).padStart(2, '0')}`;
}

function daysBetween(fromIso: string, toIso: string): number {
  return Math.round(
    (Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / 86_400_000,
  );
}

/**
 * When the event is, as the form says it (the owner, 2026-11-28): a day and
 * its times; an evening into the small hours of the next day; a run of days,
 * timed or all day. An end earlier on the clock than the start is read as the
 * next morning only up to twelve hours on, where 6:30 pm to "7:20 am" is far
 * more likely a wrong am than a thirteen-hour evening: it says so, with the
 * likely end, rather than saving it.
 */
export function readWhen(draft: EventDraft, now = new Date()): WhenReading {
  const date = readDate(draft.date, { needs: 'day', now, future: true });
  if (date.kind === 'empty') return { ok: false, problem: 'Add the date.' };
  if (date.kind === 'partial') return { ok: false, problem: date.need };
  if (date.kind === 'invalid') return { ok: false, problem: date.problem };
  const first = addDays(date.iso, 0);

  let lastIso = date.iso;
  if (draft.multiDay) {
    const last = readDate(draft.endDate, { needs: 'day', now, future: true });
    if (last.kind === 'empty') return { ok: false, problem: 'Add the last day.' };
    if (last.kind === 'partial') return { ok: false, problem: `Last day: ${last.need}` };
    if (last.kind === 'invalid') return { ok: false, problem: `Last day: ${last.problem}` };
    if (last.iso <= date.iso) {
      return { ok: false, problem: 'The last day has to be after the first.' };
    }
    if (daysBetween(date.iso, last.iso) >= MULTI_DAY_MAX_DAYS) {
      return { ok: false, problem: `An event can run ${String(MULTI_DAY_MAX_DAYS)} days at most.` };
    }
    lastIso = last.iso;
  }

  if (draft.allDay) {
    const startTime = wallTimeToIso(first, { hour: 0, minute: 0 }, HAND_ADDED_TIMEZONE);
    const endDay = addDays(lastIso, 0);
    const endTime = wallTimeToIso(endDay, { hour: 23, minute: 59 }, HAND_ADDED_TIMEZONE);
    if (!startTime || !endTime) return { ok: false, problem: 'Choose another date.' };
    const days = daysBetween(date.iso, lastIso) + 1;
    return {
      ok: true,
      dateIso: date.iso,
      startTime,
      endTime,
      allDay: true,
      minutes: days * 24 * 60,
      endWall: { dateIso: lastIso, time: { hour: 23, minute: 59 } },
      days: null,
    };
  }

  if (draft.multiDay && draft.ownHours) return readOwnHours(draft, date.iso, lastIso);

  const start = readTime(draft.startTime);
  if (start.kind === 'empty') return { ok: false, problem: 'Add the time it starts.' };
  if (start.kind === 'invalid') return { ok: false, problem: `Starts: ${start.problem}` };
  const end = readTime(draft.endTime);
  if (end.kind === 'invalid') return { ok: false, problem: `Ends: ${end.problem}` };
  const startTime = wallTimeToIso(first, start.time, HAND_ADDED_TIMEZONE);
  if (!startTime) return { ok: false, problem: `Starts: ${DST_FORWARD}` };

  if (end.kind === 'empty') {
    if (draft.multiDay) return { ok: false, problem: 'Add the time it ends on the last day.' };
    return {
      ok: true,
      dateIso: date.iso,
      startTime,
      endTime: null,
      allDay: false,
      minutes: null,
      endWall: null,
      days: null,
    };
  }

  const startMinutes = start.time.hour * 60 + start.time.minute;
  const endMinutes = end.time.hour * 60 + end.time.minute;
  if (!draft.multiDay && endMinutes === startMinutes) {
    return { ok: false, problem: 'It has to end after it starts.' };
  }
  // Earlier on the clock than the start is the small hours of the next day:
  // a 9 pm to 1 am evening, not an event that ends before it begins.
  const endIso = draft.multiDay
    ? lastIso
    : isoOf(addDays(date.iso, endMinutes < startMinutes ? 1 : 0));
  const endTime = wallTimeToIso(addDays(endIso, 0), end.time, HAND_ADDED_TIMEZONE);
  if (!endTime) return { ok: false, problem: `Ends: ${DST_FORWARD}` };
  if (Date.parse(endTime) <= Date.parse(startTime)) {
    return { ok: false, problem: 'It has to end after it starts.' };
  }
  // On the wall clock, as the database keeps a series' length (wall_length):
  // Friday 9 am to Sunday 5 pm is 2 days 8 hours across a clock change too.
  const minutes = daysBetween(date.iso, endIso) * 24 * 60 + endMinutes - startMinutes;

  if (!draft.multiDay && endIso !== date.iso && minutes * 60_000 > OVERNIGHT_MAX_MS) {
    const other =
      halfOf(draft.endTime) === 'am' ? 'pm' : halfOf(draft.endTime) === 'pm' ? 'am' : null;
    const meant = other ? withHalf(draft.endTime, other) : null;
    const meantRead = meant ? readTime(meant) : null;
    const fix =
      meant &&
      meantRead?.kind === 'time' &&
      meantRead.time.hour * 60 + meantRead.time.minute > startMinutes
        ? meant
        : undefined;
    return {
      ok: false,
      problem: `That ends the next day, ${spanText(minutes)} after it starts.${
        fix ? ` Did you mean ${fix}?` : ''
      } For an event over more than one day, tick Ends on a later day.`,
      ...(fix ? { fix } : {}),
    };
  }

  return {
    ok: true,
    dateIso: date.iso,
    startTime,
    endTime,
    allDay: false,
    minutes,
    endWall: { dateIso: endIso, time: end.time },
    days: null,
  };
}

/** The days from the first to the last, as YYYY-MM-DD. */
export function daysOf(firstIso: string, lastIso: string): string[] {
  const count = daysBetween(firstIso, lastIso) + 1;
  return Array.from({ length: Math.max(count, 0) }, (_, i) => isoOf(addDays(firstIso, i)));
}

/** A day's typed times, or Starts and Ends where that day has none. */
export function hoursOf(draft: EventDraft, index: number): DayHours {
  const typed = draft.dayHours[index];
  return { start: typed?.start ?? draft.startTime, end: typed?.end ?? draft.endTime };
}

const hhmm = (t: TimeOfDay) =>
  `${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}`;

/** A run of days, each with its own hours: from the first's start to the last's end. */
function readOwnHours(draft: EventDraft, firstIso: string, lastIso: string): WhenReading {
  const days: EventDay[] = [];
  const all = daysOf(firstIso, lastIso);
  for (const [index, iso] of all.entries()) {
    const typed = hoursOf(draft, index);
    const name = shortDay(iso);
    const start = readTime(typed.start);
    const end = readTime(typed.end);
    if (start.kind === 'empty') return { ok: false, problem: `${name}: add the time it starts.` };
    if (start.kind === 'invalid')
      return { ok: false, problem: `${name}, starts: ${start.problem}` };
    if (end.kind === 'empty') return { ok: false, problem: `${name}: add the time it ends.` };
    if (end.kind === 'invalid') return { ok: false, problem: `${name}, ends: ${end.problem}` };
    if (end.time.hour * 60 + end.time.minute <= start.time.hour * 60 + start.time.minute) {
      return { ok: false, problem: `${name}: it has to end after it starts.` };
    }
    days.push({ day: iso, starts: hhmm(start.time), ends: hhmm(end.time) });
  }
  const first = days[0];
  const last = days[days.length - 1];
  if (!first || !last) return { ok: false, problem: 'Add the last day.' };
  const at = (day: EventDay, which: 'starts' | 'ends') => {
    const [hour, minute] = day[which].split(':').map(Number) as [number, number];
    return wallTimeToIso(addDays(day.day, 0), { hour, minute }, HAND_ADDED_TIMEZONE);
  };
  const startTime = at(first, 'starts');
  const endTime = at(last, 'ends');
  if (!startTime || !endTime) return { ok: false, problem: `That time ${DST_FORWARD}` };
  const clock = (t: string) => {
    const [h, m] = t.split(':').map(Number) as [number, number];
    return h * 60 + m;
  };
  const [endHour, endMinute] = last.ends.split(':').map(Number) as [number, number];
  return {
    ok: true,
    dateIso: firstIso,
    startTime,
    endTime,
    allDay: false,
    minutes: daysBetween(firstIso, lastIso) * 24 * 60 + clock(last.ends) - clock(first.starts),
    endWall: { dateIso: lastIso, time: { hour: endHour, minute: endMinute } },
    days,
  };
}

/** "2 days 8 hours", "1 hour 30 minutes", "45 minutes". */
export function spanText(minutes: number): string {
  const days = Math.floor(minutes / (24 * 60));
  const hours = Math.floor((minutes % (24 * 60)) / 60);
  const mins = minutes % 60;
  const part = (n: number, one: string) =>
    n === 0 ? null : `${String(n)} ${one}${n === 1 ? '' : 's'}`;
  return [part(days, 'day'), part(hours, 'hour'), days > 0 ? null : part(mins, 'minute')]
    .filter((p): p is string => p !== null)
    .join(' ');
}

/** The shortest time between a series' dates, as repeat_overlaps takes it (a month as 28 days). */
export function gapMinutes(rule: RepeatRule): number {
  const days =
    rule.unit === 'day' ? rule.every : rule.unit === 'week' ? 7 * rule.every : 28 * rule.every;
  return days * 24 * 60;
}

/**
 * Said back under the times as they are typed: how long it lasts, and the
 * day it ends when that is not the first.
 */
export function describeWhen(reading: WhenReading): string | null {
  if (!reading.ok || reading.minutes === null || !reading.endWall) return null;
  const endDay = shortDay(reading.endWall.dateIso);
  if (reading.days) {
    return `${String(reading.days.length)} days, ${shortDay(reading.dateIso)} to ${endDay}, each with its own hours.`;
  }
  if (reading.allDay) {
    return reading.endWall.dateIso === reading.dateIso
      ? 'All day.'
      : `All day, ${shortDay(reading.dateIso)} to ${endDay}: ${spanText(reading.minutes)}.`;
  }
  const endClock = timeText(reading.endWall.time.hour, reading.endWall.time.minute);
  if (reading.endWall.dateIso === reading.dateIso) return `${spanText(reading.minutes)}.`;
  const nextDay = isoOf(addDays(reading.dateIso, 1)) === reading.endWall.dateIso;
  return `Ends ${nextDay ? 'the next day' : endDay} at ${endClock}: ${spanText(reading.minutes)}.`;
}

export function shortDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/* ---------------------------------------------------------------- reading */

export type DraftReading =
  | {
      ok: true;
      payload: Omit<EventDraftPayload, 'id'>;
      repeat: RepeatRule | null;
      /** Saved on its own after the event (set_event_all_day). */
      allDay: boolean;
      /** Saved on its own after the event (set_event_days); null runs straight through. */
      days: EventDay[] | null;
      /** Saved on its own after the event (set_event_meeting_link); '' for none. */
      meetingUrl: string;
      /** Saved on its own after the event (set_event_postal_code); '' for none. */
      postalCode: string;
    }
  | { ok: false; problem: string };

/**
 * What the form would save, or the first thing still missing, in the order
 * the form asks. `isNew`: a new event cannot start in the past, where a change
 * to one that has happened (a typo in last week's) can.
 */
export function readDraft(
  draft: EventDraft,
  {
    isNew,
    mayRepeat = false,
    now = new Date(),
  }: {
    isNew: boolean;
    /** A one-off not started yet, being changed, may be made to repeat (2026-11-06). */
    mayRepeat?: boolean;
    now?: Date;
  },
): DraftReading {
  if (!draft.host) return { ok: false, problem: 'Choose who is hosting it.' };
  const organizationId = draft.host === NO_ORGANIZATION ? null : draft.host;
  if (!organizationId && !draft.hostName.trim()) {
    return { ok: false, problem: 'Say who is hosting it.' };
  }
  if (!draft.title.trim()) return { ok: false, problem: 'Give the event a name.' };

  const when = readWhen(draft, now);
  if (!when.ok) return { ok: false, problem: when.problem };
  const { startTime, endTime } = when;
  if (isNew && new Date(when.allDay && endTime ? endTime : startTime) < now) {
    return { ok: false, problem: 'That time has already passed.' };
  }
  // Repeats are asked only when adding; a date already made is changed alone.
  const repeat =
    isNew || mayRepeat ? readRepeat(draft, when.dateIso) : ({ ok: true, rule: null } as const);
  if (!repeat.ok) return { ok: false, problem: repeat.problem };
  // A date as long as the gap to the next would run into it (repeat_overlaps).
  if (repeat.rule && when.minutes !== null && when.minutes >= gapMinutes(repeat.rule)) {
    return {
      ok: false,
      problem: `It lasts ${spanText(when.minutes)}, longer than the time between its dates. Choose a longer gap in Repeats.`,
    };
  }

  if (!draft.format)
    return { ok: false, problem: 'Say whether it is in person, online or hybrid.' };
  if (draft.format !== 'online' && !draft.location.trim()) {
    return { ok: false, problem: 'Say where it is.' };
  }

  const url = readLink(draft.url);
  const registration = readLink(draft.registrationUrl);
  if (!url.ok || !registration.ok) {
    return { ok: false, problem: 'A link has to be a web address, like https://norcalsci.org.' };
  }
  if (draft.accessDetails.trim().length > ACCESS_DETAILS_MAX) {
    return { ok: false, problem: 'Access details can be 1,000 characters at most.' };
  }

  // Only an event held online has a call to join; in person keeps none.
  const meeting = draft.format === 'in_person' ? { ok: true, url: '' } : readLink(draft.meetingUrl);
  if (!meeting.ok || (meeting.url !== '' && !/^https:\/\//i.test(meeting.url))) {
    return {
      ok: false,
      problem: 'The video call link has to be a web address starting with https://.',
    };
  }

  // Only a place someone goes to has one.
  const postalCode = draft.format === 'online' ? '' : draft.postalCode.trim();
  if (postalCode !== '' && !/^\d{5}(-\d{4})?$/.test(postalCode)) {
    return { ok: false, problem: 'A ZIP code is five digits, like 94404.' };
  }

  return {
    ok: true,
    payload: {
      organizationId,
      hostName: organizationId ? '' : draft.hostName.trim(),
      title: draft.title.trim(),
      description: draft.description.trim(),
      startTime,
      endTime,
      format: draft.format,
      location: draft.location.trim(),
      city: draft.city.trim(),
      // Its own state, so an address elsewhere than the host's can be found.
      state: draft.state || null,
      url: url.url,
      registrationUrl: registration.url,
    },
    repeat: repeat.rule,
    allDay: when.allDay,
    days: when.days,
    meetingUrl: meeting.url,
    postalCode,
  };
}
