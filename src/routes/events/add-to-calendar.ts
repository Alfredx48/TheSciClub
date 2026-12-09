import { shareOrigin } from '@/lib/site-origin';
import { wallTimeToIso } from '@/routes/events/event-draft';
import { eventMeetingLink } from '@/routes/events/event-meeting-link';
import { dayHoursLines } from '@/routes/events/format';
import { descriptionText } from '@/routes/events/rich-text';
import type { ClubEvent } from '@/types/domain';

/**
 * An event for the member's own calendar (the owner, 2026-10-27): a Google
 * Calendar link, and an .ics file for Apple Calendar, Outlook and the rest.
 * Made here from the event as the page has it; nothing is sent anywhere.
 *
 * An event with no end lasts an hour. An all-day one is a run of whole days on
 * its own calendar, ending the day after its last (both formats' convention).
 * One whose days have their own hours (20261128220000) is an entry a day in
 * the .ics, so the nights between stay free; Google's link takes one entry,
 * so it is the first day, with every day's hours in its details.
 */

export type CalendarEvent = Pick<
  ClubEvent,
  | 'id'
  | 'title'
  | 'description'
  | 'descriptionHtml'
  | 'startTime'
  | 'endTime'
  | 'timezone'
  | 'allDay'
  | 'location'
  | 'city'
  | 'state'
  | 'url'
> &
  Partial<Pick<ClubEvent, 'days'>>;

const HOUR_MS = 3_600_000;
/** Enough to know what it is; the page link has the rest. */
const DETAILS_MAX = 600;

function utcStamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

/** The day an instant falls on in a zone, as 20261027. */
function dayIn(iso: string, timezone: string): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(new Date(iso))
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}${parts.month}${parts.day}`;
}

function dayAfter(day: string): string {
  const next = new Date(
    Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)) + 1),
  );
  return next.toISOString().slice(0, 10).replace(/-/g, '');
}

/** Start and end in the formats' own shape: whole days, or UTC instants. */
export function calendarDates(event: CalendarEvent): {
  start: string;
  end: string;
  allDay: boolean;
} {
  if (event.allDay) {
    const first = dayIn(event.startTime, event.timezone);
    const last = event.endTime ? dayIn(event.endTime, event.timezone) : first;
    return { start: first, end: dayAfter(last < first ? first : last), allDay: true };
  }
  const start = new Date(event.startTime);
  const end = event.endTime ? new Date(event.endTime) : null;
  const finish = end && end > start ? end : new Date(start.getTime() + HOUR_MS);
  return { start: utcStamp(start), end: utcStamp(finish), allDay: false };
}

/** The meeting link for an online event, else the place as a map would search it. */
export function calendarLocation(event: CalendarEvent): string {
  const meeting = eventMeetingLink(event);
  const place = event.location.replace(/\s+/g, ' ').trim();
  const area = [event.city?.trim(), event.state?.trim()].filter(Boolean).join(', ');
  const where =
    place && area && !place.toLowerCase().includes((event.city ?? '').trim().toLowerCase())
      ? `${place}, ${area}`
      : place || area;
  if (meeting && !where) return meeting.href;
  return where;
}

/** A day's own hours as UTC stamps, in the event's zone. */
function dayStamps(
  event: CalendarEvent,
  day: { day: string; starts: string; ends: string },
): { start: string; end: string } | null {
  const [year, month, date] = day.day.split('-').map(Number) as [number, number, number];
  const at = (hhmm: string) => {
    const [hour, minute] = hhmm.split(':').map(Number) as [number, number];
    return wallTimeToIso({ year, month, day: date }, { hour, minute }, event.timezone);
  };
  const start = at(day.starts);
  const end = at(day.ends);
  return start && end ? { start: utcStamp(new Date(start)), end: utcStamp(new Date(end)) } : null;
}

/** What the calendar entry says: the start of the description, the call link, the page. */
export function calendarDetails(event: CalendarEvent): string {
  let text = descriptionText(event.descriptionHtml, event.description);
  if (text.length > DETAILS_MAX) text = `${text.slice(0, DETAILS_MAX).trimEnd()}…`;
  const meeting = eventMeetingLink(event);
  return [
    event.days?.length ? dayHoursLines(event.days).join('\n') : '',
    text,
    meeting ? `Join online: ${meeting.href}` : '',
    `On The SCI Club: ${shareOrigin()}/events/${event.id}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function googleCalendarUrl(event: CalendarEvent): string {
  const firstDay = event.days?.[0];
  const { start, end } = (firstDay ? dayStamps(event, firstDay) : null) ?? calendarDates(event);
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${start}/${end}`,
    details: calendarDetails(event),
    location: calendarLocation(event),
  });
  if (!event.allDay) params.set('ctz', event.timezone);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function icsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

/** Lines of at most 75 octets, continued with a space (RFC 5545 3.1). */
function fold(line: string): string {
  const bytes = new TextEncoder();
  const out: string[] = [];
  let current = '';
  for (const char of line) {
    const limit = out.length === 0 ? 75 : 74;
    if (bytes.encode(current + char).length > limit) {
      out.push(current);
      current = char;
    } else current += char;
  }
  out.push(current);
  return out.join('\r\n ');
}

export function icsFor(event: CalendarEvent, now: Date = new Date()): string {
  const { start, end, allDay } = calendarDates(event);
  const location = calendarLocation(event);
  const entry = (uid: string, from: string, to: string, whole: boolean) => [
    'BEGIN:VEVENT',
    `UID:${uid}@thesciclub.com`,
    `DTSTAMP:${utcStamp(now)}`,
    whole ? `DTSTART;VALUE=DATE:${from}` : `DTSTART:${from}`,
    whole ? `DTEND;VALUE=DATE:${to}` : `DTEND:${to}`,
    `SUMMARY:${icsText(event.title)}`,
    location ? `LOCATION:${icsText(location)}` : '',
    `DESCRIPTION:${icsText(calendarDetails(event))}`,
    `URL:${shareOrigin()}/events/${event.id}`,
    'END:VEVENT',
  ];
  const days = (event.days ?? []).flatMap((day) => {
    const stamps = dayStamps(event, day);
    return stamps ? [entry(`${event.id}-${day.day}`, stamps.start, stamps.end, false)] : [];
  });
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//The SCI Club//Events//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...(days.length > 0 ? days.flat() : entry(event.id, start, end, allDay)),
    'END:VCALENDAR',
  ].filter(Boolean);
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

/** Hands the browser the .ics file; the phone or computer offers its calendar. */
export function downloadIcs(event: CalendarEvent): void {
  const blob = new Blob([icsFor(event)], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${event.title.replace(/[^\w -]+/g, '').trim() || 'event'}.ics`;
  link.click();
  // Later than the click: Safari reads the file after this returns.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}
