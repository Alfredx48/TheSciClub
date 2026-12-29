/**
 * Which of an aggregator's events are copies of one the organizer's own calendar has.
 *
 * A copy: the same host, and the same sign-up on the same day, or the same start and a similar
 * name. A maybe, for a person to say: the same host and day, and a similar name or the very same
 * start. Otherwise the event is only on the aggregator.
 */

import { dayIn } from '../scrapers/http.js';
import { normalizeTitle, similarity } from '../series.js';

const ZONE = 'America/Los_Angeles';
const apartFrom = (one) => (event) =>
  Math.abs(Date.parse(event.start_time) - Date.parse(one.start_time));
const day = (event) => dayIn(ZONE, new Date(event.start_time));

/** What a sign-up link is for: BORP's event number, or Eventbrite's. */
export function signUpKey(link) {
  let url;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.hostname === 'borp.app.neoncrm.com') {
    const event = url.searchParams.get('event');
    return event ? `borp:${event}` : null;
  }
  if (/(^|\.)eventbrite\.com$/.test(url.hostname)) {
    const event = /(\d{9,})\/?$/.exec(url.pathname)?.[1];
    return event ? `eventbrite:${event}` : null;
  }
  return null;
}

/** Similar names, whichever has the place or the day added: "Climbing" and "Climbing at P.E.". */
export function similarNames(a, b) {
  const [x, y] = [normalizeTitle(a), normalizeTitle(b)];
  if (!x || !y) return false;
  const words = [x, y].map((t) => new Set(t.split(/\s+/).filter((w) => w.length > 2)));
  const [few, many] = words[0].size <= words[1].size ? words : [words[1], words[0]];
  const shared = [...few].filter((w) => many.has(w)).length;
  return similarity(x, y) >= 0.8 || (few.size > 0 && shared / few.size >= 0.6);
}

/** The date of the same program in `own` nearest to an event's, whatever day that is. */
export function nearestDate(event, own) {
  const near = own
    .filter((one) => similarNames(one.title, event.title))
    .sort((a, b) => apartFrom(event)(a) - apartFrom(event)(b));
  return near[0] ?? null;
}

/** The organizer's event an aggregator's event copies: { event, match } or null. */
export function findOriginal(copy, own) {
  const sameDay = own.filter((event) => day(event) === day(copy));
  const key = signUpKey(copy.registration_url);
  const apart = apartFrom(copy);
  const near = [...sameDay].sort((a, b) => apart(a) - apart(b));
  const sure =
    near.find((event) => key && signUpKey(event.registration_url ?? event.url) === key) ??
    near.find((event) => apart(event) === 0 && similarNames(event.title, copy.title));
  if (sure) return { event: sure, match: 'copy' };
  const maybe =
    near.find((event) => similarNames(event.title, copy.title)) ??
    near.find((event) => apart(event) === 0);
  return maybe ? { event: maybe, match: 'maybe' } : null;
}

/**
 * The organizer's event another source's event is held to: { event, match, note, ask } or null.
 *
 * `passedOn`: the organizer's class on somebody else's calendar, known by its sign-up link. It is
 * the organizer's whatever the day: a calendar passing it on may not know it moved.
 *
 * Otherwise a date the organizer's own calendar does not have, of a program it does, is a maybe
 * for a person (2026-12-29: the hub listed a date the organizer had taken off). `ask` is false
 * when the agent is not asked whether the two are one: what it reads cannot settle it.
 */
export function heldTo(event, own, { passedOn = false } = {}) {
  const nearest = nearestDate(event, own);
  if (passedOn) return nearest && { event: nearest, match: 'copy', ask: false };
  const found = findOriginal(event, own);
  // Another program at the same hour is no reason to miss that this one is not on that day.
  const same = found?.match === 'copy' || similarNames(found?.event.title, event.title);
  if (found && (same || !nearest)) return { ...found, ask: true };
  const note = 'The organizer’s own calendar does not have this date.';
  return nearest && { event: nearest, match: 'maybe', ask: false, note };
}
