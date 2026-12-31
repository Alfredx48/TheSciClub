/**
 * The calendars of American organizations that the public wiki shows on their pages
 * (wiki/events/), so that the club's calendar has the same events. The wiki's own files say which
 * calendars (feeds.json) and which titles somebody has read (checked.json): an event with a new
 * title waits for the weekly look at them, and a checked one's dates are read here every night.
 *
 * Organizations whose calendar another feed of this job reads (kind `club` there) are left to it.
 * An event that another feed already has is left out too (`yields`).
 */

import { readFile } from 'node:fs/promises';
import { addDays } from '../../../wiki/events/calendar.mjs';
import { fitting, titleKey } from '../../../wiki/events/choose.mjs';
import { checkedTitles, readAll, withoutCamps } from '../../../wiki/events/read.mjs';
import { allDayInstants } from './day-ranges.js';
import { zonedPartsToUtc } from './timezone.js';
import { stateOfPlace, zoneOfPlace } from './us-zones.js';

const DAYS_AHEAD = 60;
/** The club's events last 31 days at most. */
const LONGEST = 30;
const ON_A_SCREEN = /\b(zoom|online|virtual|webinar|google meet|teams)\b/i;

const asHtml = (text) =>
  `<p>${text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</p>`;

/** One organization's events as the club keeps them. `where` is its own "City, ST". */
export function clubEvents(id, { name, where, link }, events) {
  const seen = new Map();
  return events.flatMap(({ title, day, end, time, place = '', link: page, zone }) => {
    if (end && end > addDays(day, LONGEST)) return [];
    const state = stateOfPlace(where);
    // A website left on another continent's clock still writes the hours of the place.
    const timezone =
      (/^(America|Pacific)\//.test(zone ?? '') && zone) ||
      zoneOfPlace(state ? `, ${stateOfPlace(place) ?? state}` : '');
    if (!timezone) return [];
    // One id for a title's date, so that a new hour does not lose who is coming.
    const day1 = `${id}:${titleKey(title)}:${day}`;
    const nth = (seen.get(day1) ?? 0) + 1;
    seen.set(day1, nth);
    const online = ON_A_SCREEN.test(`${title} ${place}`);
    const description = [
      online && 'Online.',
      `From ${name}’s own calendar${place || online ? '' : `, which does not say where. They are in ${where}`}.`,
      'Check with them before you go.',
    ]
      .filter(Boolean)
      .join(' ');
    const instants = allDayInstants({ first: day, last: end ?? day }, timezone);
    return {
      external_id: `wiki:${day1}${nth > 1 ? `:${nth}` : ''}`,
      title,
      description,
      description_html: asHtml(description),
      // A venue's name alone could be anywhere: the organization's state goes with it.
      location: place && !online && !stateOfPlace(place) ? `${place}, ${state}` : place,
      ...(time
        ? {
            start_time: instantAt(day, time, timezone),
            end_time: end ? instants.end_time : null,
          }
        : instants),
      all_day: !time,
      timezone,
      url: page ?? link,
      registration_url: null,
      host_name: name,
    };
  });
}

const instantAt = (day, time, zone) => {
  const [year, month, date] = day.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  return zonedPartsToUtc({ year, month, day: date, hour, minute, second: 0 }, zone).toISOString();
};

/** The events still to come that a calendar gave the night before, for when it does not answer. */
const keptEvents = (id, name, priorByExternalId) =>
  [...priorByExternalId.values()]
    .filter(
      ({ external_id, start_time }) =>
        external_id.startsWith(`wiki:${id}:`) && Date.parse(start_time) > Date.now(),
    )
    .map((row) => ({
      external_id: row.external_id,
      title: row.title,
      description: row.description,
      description_html: row.description_html,
      location: row.location,
      start_time: row.start_time,
      end_time: row.end_time,
      all_day: row.all_day,
      timezone: row.timezone,
      url: row.url,
      registration_url: null,
      host_name: name,
    }));

const readJson = async (path) =>
  JSON.parse(await readFile(new URL(`../../../wiki/${path}`, import.meta.url), 'utf8'));

export class WikiCalendarsScraper {
  /** Every date of every calendar is read, so one that is no longer given is removed. */
  complete = true;
  /** The other feeds are tuned by hand, so an event that they have is theirs. */
  yields = true;

  async scrape(_feedId, { priorByExternalId = new Map() } = {}) {
    const organizations = new Map(
      (await readJson('data/organizations.json')).map((one) => [one.id, one]),
    );
    const feeds = Object.fromEntries(
      Object.entries(await readJson('events/feeds.json')).filter(
        ([id, { feeds: theirs, notInClub }]) =>
          organizations.get(id)?.places[0]?.country === 'USA' &&
          !notInClub &&
          theirs.every(({ kind }) => kind !== 'club'),
      ),
    );
    const from = new Date().toISOString().slice(0, 10);
    const { found, failed } = await readAll(feeds, { from, to: addDays(from, DAYS_AHEAD) });
    for (const [id, why] of failed) console.log(`  ! ${id} did not answer: ${why}`);

    const checkedOf = checkedTitles();
    const notCamps = withoutCamps();
    return Object.entries(feeds).flatMap(([id, { link, only }]) => {
      const { name, places } = organizations.get(id);
      if (failed.has(id)) return keptEvents(id, name, priorByExternalId);
      const events = fitting(notCamps(id, found.get(id) ?? []), {
        only,
        from,
        checked: checkedOf(id),
      });
      const where = [places[0].city, places[0].region].filter(Boolean).join(', ');
      return clubEvents(id, { name, where, link }, events);
    });
  }
}
