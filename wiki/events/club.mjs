/**
 * Organizations whose calendar The SCI Club's nightly import reads (jobs/event-ingest), read here
 * the same way, by the same readers. `type`, `url` and `options` in feeds.json are as in the
 * club's `data_feeds`. `host` keeps one organization's own events, where it also lists others'.
 */
import { ActiveNetEventsScraper } from '../../jobs/event-ingest/scrapers/activenet-events.js';
import { IcsEventsScraper } from '../../jobs/event-ingest/scrapers/ics-events.js';
import { MyCalendarEventsScraper } from '../../jobs/event-ingest/scrapers/mycalendar-events.js';
import { NatureTrackTraxScraper } from '../../jobs/event-ingest/scrapers/naturetrack-trax.js';
import { NorCalSCIEventsJsonScraper } from '../../jobs/event-ingest/scrapers/norcalsci-events-json.js';
import { ParaCliffHangersMeetupsScraper } from '../../jobs/event-ingest/scrapers/paracliffhangers-meetups.js';
import { SquarespaceEventsScraper } from '../../jobs/event-ingest/scrapers/squarespace-events.js';
import { TribeEventsScraper } from '../../jobs/event-ingest/scrapers/tribe-events.js';
import { TriumphEventsScraper } from '../../jobs/event-ingest/scrapers/triumph-events.js';
import { wallTime } from './calendar.mjs';

const READERS = {
  'activenet-events': ActiveNetEventsScraper,
  'ics-events': IcsEventsScraper,
  'mycalendar-events': MyCalendarEventsScraper,
  'naturetrack-trax': NatureTrackTraxScraper,
  'paracliffhangers-meetups': ParaCliffHangersMeetupsScraper,
  'squarespace-events': SquarespaceEventsScraper,
  'tribe-events': TribeEventsScraper,
  'triumph-events': TriumphEventsScraper,
};
/** The club's own zone, in which it tells times that name none. */
const CLUB = 'America/Los_Angeles';

export async function readClub({ type, url, options = {}, host }, { from, to }) {
  const reader =
    type === 'norcalsci-events'
      ? new NorCalSCIEventsJsonScraper()
      : new READERS[type]({ feed_url: url, options });
  const events = await reader.scrape();
  return events.flatMap((event) => {
    if (!event.start_time || (host && event.host_name !== host)) return [];
    const zone = event.timezone ?? CLUB;
    const start = wallTime(event.start_time, zone);
    const end = event.end_time ? wallTime(event.end_time, zone) : start;
    // A party that ends at 1 am is still one day.
    const long =
      end.day > start.day &&
      (event.all_day || Date.parse(event.end_time) - Date.parse(event.start_time) > 86_400_000);
    if ((long ? end.day : start.day) < from || start.day > to) return [];
    return {
      title: event.title,
      day: start.day,
      ...(!event.all_day && { time: start.time }),
      ...(long && { end: end.day }),
      ...(event.location && { place: event.location }),
      ...(event.url && { link: event.url }),
    };
  });
}
