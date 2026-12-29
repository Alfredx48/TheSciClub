/**
 * BORP's own calendar: the one data file its calendar page draws from (`feed_url`).
 *
 * The file is short lists, not named fields:
 *
 *   P      programs  [name, category, start, end, place, address, online 0/1, audience]
 *   M      months    { y, m (0 is January), s: sessions }
 *   s      sessions  [day, program, sign-up number, status, start, end]
 *   built            when BORP last made the file
 *
 * A session's own start and end, when given, replace its program's. Status 0 is on, 1 closed to
 * sign-ups, 2 cancelled. Audience "m" needs a BORP membership.
 *
 * The file has no descriptions: those come from BORP's program pages or Adaptive Rec Hub's copy.
 * Sign-up links are only passed on: that site asks robots to stay out, so nothing here opens one.
 *
 * Options: `days` (default 120) and `exclude_categories`, BORP's own names for programs the club
 * already has from whoever runs them ("climbing": ParaCliffHangers).
 */

import { addDays, dayIn, fetchJson, joinPlace } from './http.js';
import { zonedPartsToUtc } from './timezone.js';

const ZONE = 'America/Los_Angeles';
const SIGN_UP = 'https://borp.app.neoncrm.com/nx/portal/event-detail?event=';
const STATUS = ['on', 'closed', 'cancelled'];

/** "2:30 PM" → minutes after midnight, or null. */
function minutesOf(clock) {
  const m = /^(\d{1,2}):(\d\d)\s*([AP])M$/i.exec((clock ?? '').trim());
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12 || Number(m[2]) > 59) return null;
  return (Number(m[1]) % 12) * 60 + Number(m[2]) + (m[3].toUpperCase() === 'P' ? 720 : 0);
}

function instant(day, minutes) {
  const [year, month, date] = day.split('-').map(Number);
  const parts = { year, month, day: date, hour: Math.floor(minutes / 60), minute: minutes % 60 };
  return zonedPartsToUtc({ ...parts, second: 0 }, ZONE).toISOString();
}

/** The venue's name from "Gym, 1 Main St, Berkeley", then "1 Main St, Berkeley, CA 94710". */
export function borpPlace(place, address) {
  const street = (address ?? '').split(',')[0].trim();
  const at = street ? place.indexOf(street) : -1;
  if (at >= 0) return joinPlace(place.slice(0, at).replace(/[\s,]+$/, ''), address);
  return /\bCA\b/.test(place) ? place : joinPlace(place, 'CA');
}

const text = (value) => typeof value === 'string' && value.trim() !== '';

function checkShape(data) {
  const programs = Array.isArray(data?.P) && data.P.length > 0 && data.P.every((p) => text(p?.[0]));
  const months =
    Array.isArray(data?.M) &&
    data.M.length > 0 &&
    data.M.every(({ y, m, s }) => y > 2000 && m >= 0 && m <= 11 && Array.isArray(s));
  if (!programs || !months) throw new Error('BORP’s calendar file is not laid out as it was.');
}

/** The file's sessions from `fromDay` to `untilDay`. Throws when one cannot be read. */
export function borpEvents(data, { fromDay, untilDay, options = {} }) {
  checkShape(data);
  const skipped = new Set(options.exclude_categories ?? []);
  const out = [];
  for (const { y, m, s } of data.M) {
    for (const session of s) {
      const [date, index, signUp, status, ownStart, ownEnd] = session;
      const program = data.P[index];
      const day = `${y}-${String(m + 1).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
      if (day < fromDay || day > untilDay) continue;
      const [title, category, start, end, place, address, online, audience] = program ?? [];
      const from = minutesOf(ownStart || start);
      const until = minutesOf(ownEnd || end);
      const real = new Date(`${day}T00:00:00Z`);
      if (
        !program ||
        !signUp ||
        !STATUS[status] ||
        from === null ||
        Number.isNaN(real.getTime()) ||
        real.toISOString().slice(0, 10) !== day
      ) {
        throw new Error(`BORP’s calendar file has a session that cannot be read: ${session}`);
      }
      if (skipped.has(category)) continue;
      out.push({
        // One sign-up covers both days of a tournament, so the day is part of what names it.
        external_id: `borp:${signUp}:${day}`,
        title: title.trim(),
        description: '',
        description_html: '',
        start_time: instant(day, from),
        end_time: until !== null && until > from ? instant(day, until) : null,
        all_day: false,
        timezone: online ? null : ZONE,
        location: online ? '' : borpPlace(place.trim(), address),
        url: `${SIGN_UP}${signUp}`,
        registration_url: `${SIGN_UP}${signUp}`,
        host_name: options.host_name ?? 'BORP',
        status: STATUS[status],
        members_only: audience === 'm',
        // What the agent checks the reading against.
        raw: { day, session, program, status_code_means: STATUS[status] },
      });
    }
  }
  return out;
}

export class BorpCalendarScraper {
  constructor(feed) {
    this.url = feed.feed_url;
    this.options = feed.options ?? {};
    // Every date it has is in the one file: one no longer there was taken off.
    this.complete = true;
  }

  async scrape() {
    const fromDay = dayIn(ZONE);
    const data = await fetchJson(this.url);
    const events = borpEvents(data, {
      fromDay,
      untilDay: addDays(fromDay, Number(this.options.days) || 120),
      options: this.options,
    });
    console.log(`  BORP made its calendar file on ${data.built ?? 'an unknown date'}`);
    return events;
  }
}
