/**
 * Event ingest — partner organizations' public calendars into `public.events`.
 *
 * Run it:
 *
 *   node --env-file=../../.env.local ingest.js
 *   node --env-file=../../.env.local ingest.js --dry-run   # scrape, print, write nothing
 *   node --env-file=../../.env.local ingest.js --feed=norcalsci-events
 *
 * `--env-file` is Node's own, so this job has no dotenv dependency.
 *
 * ---------------------------------------------------------------------------
 * What it needs, and why it must stay server-side
 * ---------------------------------------------------------------------------
 * SUPABASE_SERVICE_ROLE_KEY. Every table it writes is public-read with no
 * insert or update policy at all, so the anon key cannot write a single row —
 * that is the design, not an obstacle (see 20260911180000_events.sql). The
 * service role bypasses RLS entirely, which is also why this key must never
 * reach a browser, a bundle, or a log line.
 *
 * ---------------------------------------------------------------------------
 * What it will not do
 * ---------------------------------------------------------------------------
 * Create organizations. ab-peers' version inserted an org row whenever a feed
 * named a host it had not seen. Here `organizations` is curated: six rows, each
 * with a written description, a short code drawn in a badge, and a `can_invite`
 * flag that decides whether that body can put a phone number on the club's
 * list. A scraper is not allowed to add to that. It matches by name, and where
 * there is no match the event keeps the feed's own attribution in `host_name`.
 *
 * It also makes no AI calls and needs no paid API key. Where ab-peers deferred
 * the event's format and tags to a verification pass that was never wired up,
 * this derives both with rules (./classify.js).
 */

import { createClient } from '@supabase/supabase-js';
import { placeInOwnWords } from './address.js';
import { placeMemberCities, placeMemberZips } from './city-places.js';
import { classifyFormat, classifyTags, containsContactDetails } from './classify.js';
import { ActiveNetEventsScraper } from './scrapers/activenet-events.js';
import { AdaptiveRecHubEventsScraper } from './scrapers/adaptiverechub-events.js';
import { CampsScraper } from './scrapers/camps.js';
import { geocodeEvents, geocodeKey } from './scrapers/geocode.js';
import { didNotLoad, forgetLastPage, lastPageRead, pageSample } from './scrapers/http.js';
import { IcsEventsScraper } from './scrapers/ics-events.js';
import { MyCalendarEventsScraper } from './scrapers/mycalendar-events.js';
import { NatureTrackTraxScraper } from './scrapers/naturetrack-trax.js';
import { NorCalSCIEventsJsonScraper } from './scrapers/norcalsci-events-json.js';
import { ParaCliffHangersMeetupsScraper } from './scrapers/paracliffhangers-meetups.js';
import { ReeveSupportGroupsScraper } from './scrapers/reeve-support-groups.js';
import { SquarespaceEventsScraper } from './scrapers/squarespace-events.js';
import { TribeEventsScraper } from './scrapers/tribe-events.js';
import { TriumphEventsScraper } from './scrapers/triumph-events.js';
import { UnrecablesTripsScraper } from './scrapers/unrecables-trips.js';
import { stateOfPlace } from './scrapers/us-zones.js';
import { UsaHockeySledScraper } from './scrapers/usahockey-sled.js';
import { UspsaEventsScraper } from './scrapers/uspsa-events.js';
import { UstaWheelchairScraper } from './scrapers/usta-wheelchair.js';
import { normalizeTitle, seriesAssignments, seriesKeyFor, syncSeries } from './series.js';
import { placeStaleEvents } from './stale-places.js';

const SCRAPERS = {
  'norcalsci-events': () => new NorCalSCIEventsJsonScraper(),
  'adaptiverechub-events': (feed) =>
    new AdaptiveRecHubEventsScraper({ excludeHost: feed.options?.exclude_host }),
  'naturetrack-trax': () => new NatureTrackTraxScraper(),
  'tribe-events': (feed) => new TribeEventsScraper(feed),
  'ics-events': (feed) => new IcsEventsScraper(feed),
  'usta-wheelchair': (feed) => new UstaWheelchairScraper(feed),
  'usahockey-sled': (feed) => new UsaHockeySledScraper(feed),
  'uspsa-events': (feed) => new UspsaEventsScraper(feed),
  'reeve-support-groups': (feed) => new ReeveSupportGroupsScraper(feed),
  'triumph-events': (feed) => new TriumphEventsScraper(feed),
  'squarespace-events': (feed) => new SquarespaceEventsScraper(feed),
  'activenet-events': (feed) => new ActiveNetEventsScraper(feed),
  'unrecables-trips': (feed) => new UnrecablesTripsScraper(feed),
  'mycalendar-events': (feed) => new MyCalendarEventsScraper(feed),
  'paracliffhangers-meetups': (feed) => new ParaCliffHangersMeetupsScraper(feed),
  camps: () => new CampsScraper(),
};

/** Columns read back for the diff. Never `*`: the browser roles cannot select the coordinates,
 *  and naming them here keeps this query honest about what it actually uses. */
const PRIOR_COLUMNS =
  'id, external_id, title, description, description_html, start_time, end_time, location, url, ' +
  'registration_url, city, postal_code, latitude, longitude, location_precision, ' +
  'source_last_modified, detail_fetched_at, admin_override, timezone, all_day, state, ' +
  'geocoded_location, organization_id';

function log(message) {
  console.log(message);
}

function requireEnv() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url) throw new Error('Set SUPABASE_URL (or VITE_SUPABASE_URL).');
  if (!key) {
    throw new Error(
      'Set SUPABASE_SERVICE_ROLE_KEY. The anon key cannot write here — the events tables have ' +
        'no insert policy, by design.',
    );
  }
  return { url, key };
}

/**
 * Match a feed's host name to one of the club's organizations.
 *
 * Case- and punctuation-insensitive, because a stray comma or a capital should
 * not decide whether an event is attributed. Deliberately not fuzzy beyond
 * that: a near-match that is wrong credits an event to an organization that is
 * not running it, in a product where an organization's name is a vouching
 * signal.
 *
 * `aliases` is how a feed gets to call one organization several things without
 * fuzzy matching. Adaptive Rec Hub names ParaCliffHangers once per gym —
 * "ParaCliffHangers – Berkeley Ironworks" and two more — so without the list
 * they would be three organizations or none. Every alias is a curated string
 * somebody read; the venue belongs in the event's location, not in the host's
 * name.
 */
function normalizeName(name) {
  return (name ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function matchOrganization(hostName, organizations) {
  const normalized = normalizeName(hostName);
  if (!normalized) return null;
  const hit = organizations.find(
    (org) =>
      normalizeName(org.name) === normalized ||
      (org.aliases ?? []).some((alias) => normalizeName(alias) === normalized),
  );
  return hit?.id ?? null;
}

/**
 * The club's organizations to put beside an event's host. None once the event
 * has another host than the one the reader gave: an administrator changed it,
 * or the club has no such organization.
 */
export function cohostIds(event, payload, organizations) {
  const host = matchOrganization(event.host_name, organizations);
  if (!host || host !== payload.organization_id) return [];
  return (event.cohost_names ?? [])
    .map((name) => matchOrganization(name, organizations))
    .filter((id) => id && id !== host);
}

/**
 * Whose co-hosts an event takes, so that what people chose stays (the owner,
 * 2026-12-29: a co-host taken off by hand came back every night):
 *
 *   - 'reader': the reader's own. A first date, or one the reader has just
 *     given another host.
 *   - an event's id: a new date takes them only while the date before it has
 *     them, as a date the app adds does (20261105170000).
 *   - null: none. The event had this host already, so its co-hosts are
 *     whatever people have left there.
 */
export function cohostsFrom(payload, priorRows) {
  const prior = priorRows.find((row) => row.external_id === payload.external_id);
  if (prior) return prior.organization_id === payload.organization_id ? null : 'reader';
  const start = Date.parse(payload.start_time);
  const title = normalizeTitle(payload.title);
  const before = priorRows
    .filter(
      (row) =>
        row.organization_id === payload.organization_id &&
        Date.parse(row.start_time) < start &&
        seriesKeyFor(row.title, [title]) === title,
    )
    .sort((a, b) => Date.parse(b.start_time) - Date.parse(a.start_time))[0];
  return before?.id ?? 'reader';
}

/**
 * Writes co-hosts, trying three times: the run's own retry cannot, as the events then have
 * their host and cohostsFrom leaves them alone. It would only hide the failure, so `final`.
 */
export async function addCohosts(supabase, rows, { pauseMs = 5_000 } = {}) {
  if (rows.length === 0) return;
  for (let attempt = 1; ; attempt++) {
    const { error } = await supabase
      .from('event_cohosts')
      .upsert(rows, { onConflict: 'event_id,organization_id', ignoreDuplicates: true });
    if (!error) return;
    if (attempt === 3) {
      const events = [...new Set(rows.map((row) => row.event_id))].join(', ');
      throw Object.assign(
        new Error(`Could not add co-hosts, add them by hand to ${events}: ${error.message}`),
        { final: true },
      );
    }
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
}

/**
 * Whether the scraped copy differs from what is on file.
 *
 * Only the fields a source can actually change. `updated_at` is excluded
 * because we write it every run, which would make every event look changed.
 */
const DIFF_FIELDS = [
  'title',
  'description',
  'description_html',
  'start_time',
  'end_time',
  'location',
  'url',
  'registration_url',
  'timezone',
  'all_day',
];

/**
 * The two fields that are instants rather than text, and cannot be compared
 * as text.
 *
 * The database hands these back through PostgREST as
 * "2026-09-12T21:00:00+00:00" and the scrapers build
 * "2026-09-12T21:00:00.000Z" — the same moment, spelled two ways. Compared
 * as strings they never matched, so every event reported as changed on every
 * run: the ingest rewrote all 124 rows nightly and the "N new or changed"
 * line in the log carried no information at all. The run of 2026-09-13
 * announced 98 new or changed and created nothing.
 *
 * The test suite missed it for the obvious reason — it compared a scraped
 * payload against a copy of itself, so both sides were always in the
 * scraper's format and the database's never appeared.
 */
const INSTANT_FIELDS = new Set(['start_time', 'end_time']);

const absent = (value) => value === null || value === undefined || value === '';

/** Same moment, however either side chose to write it. */
function sameInstant(a, b) {
  if (absent(a) || absent(b)) return absent(a) && absent(b);
  const left = Date.parse(a);
  const right = Date.parse(b);
  // Unparseable on either side: fall back to text rather than call two NaNs
  // equal or unequal. A malformed time should still read as a change.
  if (Number.isNaN(left) || Number.isNaN(right)) return String(a) === String(b);
  return left === right;
}

/**
 * The fields an administrator may change on an imported event
 * (20261012060000): the event form's, plus the description's HTML, which a
 * changed description empties.
 */
const OVERRIDABLE = new Set([
  'title',
  'description',
  'description_html',
  'start_time',
  'end_time',
  'location',
  'city',
  'url',
  'registration_url',
  'event_format',
  'organization_id',
  'host_name',
]);

/**
 * What to write for an event an administrator has changed: their value for
 * each field they changed, and what the calendar now says for exactly those
 * fields in `feed_values`, so the change survives the import and can be
 * reverted to the calendar's latest. Every other field is the scrape's, so
 * the calendar keeps updating everything the administrator left alone.
 *
 * `feed_values` is written for every row (null when nothing is overridden):
 * a batch upsert sends one set of columns, and a row without the key would be
 * written as null anyway.
 */
export function withAdminOverride(payload, prior) {
  const override = prior?.admin_override;
  if (!override || typeof override !== 'object') return { ...payload, feed_values: null };
  const next = { ...payload };
  const calendar = {};
  for (const [field, value] of Object.entries(override)) {
    if (!OVERRIDABLE.has(field)) continue;
    calendar[field] = payload[field] ?? null;
    next[field] = value;
  }
  next.feed_values = Object.keys(calendar).length > 0 ? calendar : null;
  return next;
}

/** An administrator changed its place: never placed at the feed's (20261025030000). */
export function placeIsOverridden(prior) {
  const override = prior?.admin_override;
  return Boolean(
    override && typeof override === 'object' && ('location' in override || 'city' in override),
  );
}

/** A moved event keeps the database's place; placeStaleEvents places it if stale. */
export function keepPriorPlace(event, prior) {
  event.city = prior.city ?? null;
  event.postal_code = prior.postal_code ?? null;
  event.latitude = prior.latitude ?? null;
  event.longitude = prior.longitude ?? null;
  event.location_precision = prior.location_precision ?? null;
  event.geocoded_state = prior.state ?? null;
  event.geocoded_location = prior.geocoded_location ?? null;
}

/** The reader's own city for its place beats the map's; a moved event keeps its own. */
export function eventCity(event, moved, ownWords) {
  return (moved ? null : event.stated_city) ?? event.city ?? ownWords?.city ?? null;
}

/** What the coordinates were found for, read once overrides are applied. */
export function withGeocodedLocation(payload, event, moved) {
  if (moved) return { ...payload, geocoded_location: event.geocoded_location ?? null };
  const key = event.geocode_tried
    ? geocodeKey(payload.location, payload.city, payload.state)
    : null;
  return { ...payload, geocoded_location: key };
}

/**
 * A reader that gives every date (`complete`): the ids of the feed's events
 * still to come that this run no longer gives, to delete as a cancelled
 * invitation's are. Started ones stay.
 */
export function vanishedEvents(priorRows, scrapedIds, now = new Date()) {
  return priorRows
    .filter((row) => !scrapedIds.has(row.external_id) && Date.parse(row.start_time) > now.getTime())
    .map((row) => row.id);
}

export function eventChanged(prior, scraped) {
  if (!prior) return true;
  return DIFF_FIELDS.some((field) =>
    INSTANT_FIELDS.has(field)
      ? !sameInstant(prior[field], scraped[field])
      : (prior[field] ?? '') !== (scraped[field] ?? ''),
  );
}

async function loadFeeds(supabase, only) {
  const query = supabase
    .from('data_feeds')
    .select('id, name, feed_url, feed_type, organization_id, timezone, is_active, options')
    .eq('is_active', true);
  const { data, error } = await query;
  if (error) throw new Error(`Could not read data_feeds: ${error.message}`);
  const feeds = only ? data.filter((feed) => feed.feed_type === only) : data;
  if (feeds.length === 0) {
    throw new Error(
      only
        ? `No active feed with feed_type "${only}".`
        : 'No active feeds. Seed them first — supabase/migrations/20260911220000_seed_event_feeds.sql.',
    );
  }
  return feeds;
}

async function loadOrganizations(supabase) {
  const { data, error } = await supabase
    .from('organizations')
    .select('id, name, short_code, aliases');
  if (error) throw new Error(`Could not read organizations: ${error.message}`);
  return data;
}

/**
 * Reconcile one event's tags.
 *
 * Rows whose `source` is 'human' are never touched: a person corrected the
 * rules, and a re-run must not undo that. Everything else is replaced by what
 * the rules say now, so improving a rule actually takes effect instead of only
 * ever adding.
 */
async function syncTags(supabase, eventId, slugs, tagIdsBySlug) {
  const wanted = new Set(
    slugs.map((slug) => tagIdsBySlug.get(slug)).filter((id) => id !== undefined),
  );

  const { data: existing, error } = await supabase
    .from('event_tags')
    .select('tag_id, source')
    .eq('event_id', eventId);
  if (error) throw new Error(`Could not read event_tags: ${error.message}`);

  const humanHeld = new Set(existing.filter((row) => row.source === 'human').map((r) => r.tag_id));
  const scraperHeld = new Set(
    existing.filter((row) => row.source !== 'human').map((r) => r.tag_id),
  );

  const toAdd = [...wanted].filter((id) => !scraperHeld.has(id) && !humanHeld.has(id));
  const toRemove = [...scraperHeld].filter((id) => !wanted.has(id));

  if (toAdd.length > 0) {
    const { error: addError } = await supabase
      .from('event_tags')
      .insert(toAdd.map((tagId) => ({ event_id: eventId, tag_id: tagId, source: 'scraper' })));
    if (addError) throw new Error(`Could not add event_tags: ${addError.message}`);
  }
  if (toRemove.length > 0) {
    const { error: removeError } = await supabase
      .from('event_tags')
      .delete()
      .eq('event_id', eventId)
      .eq('source', 'scraper')
      .in('tag_id', toRemove);
    if (removeError) throw new Error(`Could not remove event_tags: ${removeError.message}`);
  }
}

async function ingestFeed(supabase, feed, organizations, tagIdsBySlug, { dryRun }) {
  log(`\n${feed.name} (${feed.feed_type})`);

  const makeScraper = SCRAPERS[feed.feed_type];
  if (!makeScraper) throw new Error(`No scraper for feed_type "${feed.feed_type}".`);

  const { data: priorRows, error: priorError } = await supabase
    .from('events')
    .select(PRIOR_COLUMNS)
    .eq('feed_id', feed.id);
  if (priorError) throw new Error(`Could not read existing events: ${priorError.message}`);
  const priorByExternalId = new Map(priorRows.map((row) => [row.external_id, row]));

  const scraper = makeScraper(feed);
  const scraped = await scraper.scrape(feed.id, { priorByExternalId });
  log(`  scraped ${scraped.length} events`);

  // An event with no start time cannot be sorted, cannot be placed on the date
  // tile the card is built around, and cannot be told from a past one. ab-peers
  // stored it anyway so an AI pass could read a time out of the prose later;
  // with no such pass, storing it would mean filing something the list cannot
  // show. Dropped loudly, so a scraper that starts losing times is visible.
  const usable = [];
  for (const event of scraped) {
    if (!event.start_time) {
      log(`  ! no start time, skipped: ${event.title}`);
      continue;
    }
    if (!event.external_id || !event.title) {
      log(`  ! missing external_id or title, skipped`);
      continue;
    }
    usable.push(event);
  }

  // A venue-only location takes the address its description gives, and a
  // city the map cannot find is read from the event's own words.
  const ownWords = new Map();
  for (const event of usable) {
    const own = placeInOwnWords(event);
    if (!own) continue;
    event.location = own.location;
    ownWords.set(event, own);
  }

  const moved = new Set();
  for (const event of usable) {
    const prior = priorByExternalId.get(event.external_id);
    if (!placeIsOverridden(prior)) continue;
    keepPriorPlace(event, prior);
    moved.add(event);
  }
  await geocodeEvents(
    usable.filter((event) => !moved.has(event)),
    priorByExternalId,
  );

  // An administrator's changes are put back over the scrape, field by field
  // (withAdminOverride, 20261012060000).
  const scrapedPayloads = usable.map((event) =>
    withAdminOverride(
      {
        feed_id: feed.id,
        external_id: event.external_id,
        title: event.title,
        description: event.description || '',
        description_html: event.description_html || '',
        start_time: event.start_time,
        end_time: event.end_time || null,
        location: event.location || '',
        url: event.url || null,
        registration_url: event.registration_url || null,
        // Its own zone when the source states one, and whether it has hours
        // at all (20261021000000).
        timezone: event.timezone ?? null,
        all_day: event.all_day === true,
        // In person only: from the place's own words, else the map lookup's
        // answer (20261021040000).
        state: event.location
          ? (stateOfPlace(event.location) ??
            ownWords.get(event)?.state ??
            event.geocoded_state ??
            null)
          : null,
        // The feed's own name for the host, then a club organization if that name
        // matches one. Both are kept: the name is what the source said, and the id
        // is our interpretation of it.
        host_name: event.host_name ?? null,
        organization_id:
          matchOrganization(event.host_name, organizations) ?? feed.organization_id ?? null,
        event_format: classifyFormat(event),
        city: eventCity(event, moved.has(event), ownWords.get(event)),
        postal_code: event.postal_code ?? null,
        latitude: event.latitude ?? null,
        longitude: event.longitude ?? null,
        location_precision: event.location_precision ?? null,
        needs_pii_review: containsContactDetails(event.description, event.description_html),
        ...(event.source_last_modified === undefined
          ? {}
          : { source_last_modified: event.source_last_modified }),
        ...(event.detail_fetched_at === undefined
          ? {}
          : { detail_fetched_at: event.detail_fetched_at }),
        updated_at: new Date().toISOString(),
      },
      priorByExternalId.get(event.external_id),
    ),
  );

  const payloads = scrapedPayloads.map((payload, i) =>
    withGeocodedLocation(payload, usable[i], moved.has(usable[i])),
  );

  const changed = payloads.filter((payload) =>
    eventChanged(priorByExternalId.get(payload.external_id), payload),
  ).length;
  log(`  ${payloads.length} usable, ${changed} new or changed`);

  const gone = scraper.complete
    ? vanishedEvents(priorRows, new Set(scraped.map((event) => event.external_id)))
    : [];
  if (gone.length > 0) {
    log(
      `  ${gone.length} later dates no longer given${dryRun ? ', not removed on a dry run' : ''}`,
    );
    // A hundred at a time, to keep each request's address short.
    for (let i = 0; !dryRun && i < gone.length; i += 100) {
      const { error: goneError } = await supabase
        .from('events')
        .delete()
        .in('id', gone.slice(i, i + 100));
      if (goneError) throw new Error(`Could not remove dates: ${goneError.message}`);
    }
  }

  if (dryRun) {
    for (const payload of payloads.slice(0, 5)) {
      log(
        `    ${payload.start_time}  ${payload.title}  [${payload.city ?? '?'}]  ` +
          `${payload.event_format ?? 'format?'}  {${classifyTags(payload).join(', ')}}`,
      );
    }
    if (payloads.length > 5) log(`    … and ${payloads.length - 5} more`);
    return { scraped: scraped.length, written: 0, changed };
  }

  if (payloads.length === 0) {
    // Still fetched: a calendar between seasons must not look like a broken one.
    await touchFeed(supabase, feed);
    log('  nothing to write');
    return { scraped: scraped.length, written: 0, changed };
  }

  // Added, never taken away: an organizer may have added others by hand. Chosen and read before
  // the events are written: once an event has its host, the next run leaves its co-hosts alone.
  const goneIds = new Set(gone);
  const kept = priorRows.filter((row) => !goneIds.has(row.id));
  const wanted = usable.flatMap((event, i) => {
    const ids = cohostIds(event, payloads[i], organizations);
    const from = ids.length > 0 ? cohostsFrom(payloads[i], kept) : null;
    if (!from) return [];
    return ids.map((organization_id) => ({
      external_id: event.external_id,
      organization_id,
      from,
    }));
  });
  const datesBefore = [...new Set(wanted.map((row) => row.from))].filter((id) => id !== 'reader');
  const theirs = new Set();
  if (datesBefore.length > 0) {
    const { data, error } = await supabase
      .from('event_cohosts')
      .select('event_id, organization_id')
      .in('event_id', datesBefore);
    if (error) throw new Error(`Could not read co-hosts: ${error.message}`);
    for (const row of data) theirs.add(`${row.event_id} ${row.organization_id}`);
  }

  const { data: written, error: upsertError } = await supabase
    .from('events')
    .upsert(payloads, { onConflict: 'feed_id,external_id' })
    .select('id, external_id');
  if (upsertError) throw new Error(`Upsert failed: ${upsertError.message}`);
  const idByExternalId = new Map(written.map((row) => [row.external_id, row.id]));

  // Straight after the events, before the tags and series, whose failure would lose them.
  await addCohosts(
    supabase,
    wanted
      .filter((row) => row.from === 'reader' || theirs.has(`${row.from} ${row.organization_id}`))
      .map((row) => ({
        event_id: idByExternalId.get(row.external_id),
        organization_id: row.organization_id,
      })),
  );

  // Grouped after the write and over the feed's whole calendar, not only the
  // rows this run touched: a weekly event whose title drifts once would
  // otherwise start a second series, because this run has seen a single
  // occurrence of it and nothing to match that against. See series.js.
  try {
    const { data: allForFeed, error: readError } = await supabase
      .from('events')
      .select('external_id, title, start_time, series_id')
      .eq('feed_id', feed.id);
    if (readError) throw new Error(readError.message);

    const idByKey = await syncSeries(supabase, feed.id, allForFeed, log);
    const currentSeries = new Map(allForFeed.map((row) => [row.external_id, row.series_id]));
    for (const { external_id, series_id } of seriesAssignments(allForFeed, idByKey)) {
      if (currentSeries.get(external_id) === series_id) continue;
      const { error: assignError } = await supabase
        .from('events')
        .update({ series_id })
        .eq('feed_id', feed.id)
        .eq('external_id', external_id);
      if (assignError) throw new Error(assignError.message);
    }
  } catch (e) {
    // Grouping is a convenience over a calendar that is already correct
    // without it. A feed that refreshed successfully must not be reported as
    // a failed run — and a red run is how a broken scraper is noticed — so
    // this is logged and carried past rather than thrown.
    log(`  ! could not group into series: ${e instanceof Error ? e.message : String(e)}`);
  }

  for (const event of usable) {
    const eventId = idByExternalId.get(event.external_id);
    if (!eventId) continue;
    await syncTags(supabase, eventId, classifyTags(event), tagIdsBySlug);
  }

  await touchFeed(supabase, feed);

  log(`  wrote ${written.length} events`);
  return { scraped: scraped.length, written: written.length, changed };
}

/** Marks the feed as read now, whether or not it had anything to write. */
async function touchFeed(supabase, feed) {
  const { error } = await supabase
    .from('data_feeds')
    .update({ last_fetched_at: new Date().toISOString() })
    .eq('id', feed.id);
  if (error) log(`  ! could not update last_fetched_at: ${error.message}`);
}

/**
 * Runs a feed, and once more after a pause if it fails: a partner's site that
 * does not answer for a moment should not fail the night's import.
 */
export async function withOneRetry(run, { pauseMs = 30_000, onRetry = () => {} } = {}) {
  try {
    return await run();
  } catch (error) {
    if (error.final) throw error;
    onRetry(error);
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
    return run();
  }
}

/**
 * The run's last lines: each feed that failed and why, then each site that
 * did not load. Only a failure turns the run red; a site that did not answer
 * is tried again the next night.
 */
export function runSummary(failures, notLoaded, feedCount) {
  const list = (lines) => lines.map((line) => `  - ${line}`).join('\n');
  const parts = [];
  if (failures.length > 0)
    parts.push(`${failures.length} of ${feedCount} feeds failed:\n${list(failures)}`);
  if (notLoaded.length > 0)
    parts.push(
      `${notLoaded.length} of ${feedCount} sites did not load (not counted as failed; tried again tomorrow):\n${list(notLoaded)}`,
    );
  return `\n${parts.join('\n\n')}`;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const feedArg = process.argv.find((arg) => arg.startsWith('--feed='));
  const only = feedArg ? feedArg.slice('--feed='.length) : null;

  const { url, key } = requireEnv();
  const supabase = createClient(url, key, { auth: { persistSession: false } });

  const feeds = await loadFeeds(supabase, only);
  const organizations = await loadOrganizations(supabase);

  const { data: tags, error: tagError } = await supabase.from('tags').select('id, slug');
  if (tagError) throw new Error(`Could not read tags: ${tagError.message}`);
  const tagIdsBySlug = new Map(tags.map((tag) => [tag.slug, tag.id]));

  if (dryRun) log('Dry run — nothing will be written.\n');

  const failures = [];
  const notLoaded = [];
  const fail = (what, error) => {
    failures.push(`${what}: ${error.message}`);
    console.error(`  FAILED: ${error.message}`);
  };
  for (const feed of feeds) {
    forgetLastPage();
    try {
      await withOneRetry(
        () => ingestFeed(supabase, feed, organizations, tagIdsBySlug, { dryRun }),
        { onRetry: (error) => log(`  failed (${error.message}); trying once more in 30 seconds`) },
      );
    } catch (error) {
      // One broken feed must not stop the other. A site that changed its markup
      // is a normal Tuesday, and the club should still get the calendar that
      // still works.
      if (didNotLoad(error)) {
        notLoaded.push(`${feed.name}: ${error.message}`);
        log(`  did not load: ${error.message}`);
      } else {
        fail(feed.name, error);
        // What the site actually sent: a redesign and a page in place of the
        // real one fail alike, and only this tells them apart.
        const page = lastPageRead();
        if (page) console.error(`  the page began (${page.url}): ${pageSample(page.text)}`);
      }
    }
  }

  // Members' cities, for "within so many miles" on Events. Not on a one-feed run.
  if (!only) {
    try {
      await placeMemberCities(supabase, { dryRun });
    } catch (error) {
      fail("Members' cities", error);
    }
    try {
      await placeMemberZips(supabase, { dryRun });
    } catch (error) {
      fail("Members' zips", error);
    }
    // Any event whose pin is for an older address, including hand-added ones.
    try {
      await placeStaleEvents(supabase, { dryRun });
    } catch (error) {
      fail('Stale places', error);
    }
  }

  if (failures.length > 0 || notLoaded.length > 0) {
    console.error(runSummary(failures, notLoaded, feeds.length));
    // On the run's own page too, not only at the bottom of the log.
    if (process.env.GITHUB_ACTIONS) {
      for (const line of failures) console.log(`::error title=Event ingest::${line}`);
      for (const line of notLoaded) console.log(`::warning title=Did not load::${line}`);
    }
  }
  if (failures.length > 0) process.exitCode = 1;
  else log('\nDone.');
}

// Only when run directly, so the exported helpers can be imported by a test.
if (import.meta.url === `file://${process.argv[1]}`) {
  await main();
}
