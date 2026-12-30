import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { describeError, describeThrown, type Failure } from '@/lib/describe-error';
import { type AudienceChoice, audienceLists } from '@/lib/event-audience';
import type { EventWhen } from '@/lib/event-over';
import { preparePhoto } from '@/lib/image';
import { keptReadsStale, useKeptRead, useTabReadVersion } from '@/lib/kept-reads';
import { PHOTOS_BUCKET } from '@/lib/photos';
import { trackAction } from '@/lib/posthog';
import { noteSent } from '@/lib/push/notifications';
import { readInBatches, readPages } from '@/lib/read-pages';
import {
  calendarChanged,
  onCalendarChanged,
  onDirectoryChanged,
  onForgetSharedReads,
  onRsvpChanged,
  rsvpChanged,
} from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';
import { trialOutcome } from '@/lib/trial-outcome';
import { earnedWheelies, WHEELIE_POINTS } from '@/lib/wheelie-toast';
import type {
  ClubEvent,
  EventAttachment,
  EventAttendee,
  EventAudience,
  EventDay,
  EventFormat,
  EventTag,
  RsvpStatus,
} from '@/types/domain';
import { memberType } from '@/types/domain';

/**
 * Reading and writing events.
 *
 * Rows are snake_case from Postgres and camelCase in the app, so the mapping
 * happens once, here, rather than in every component — the same arrangement as
 * src/lib/members.ts.
 *
 * ---------------------------------------------------------------------------
 * Why this issues four small queries instead of one embedded one
 * ---------------------------------------------------------------------------
 * An event's tags live two joins away (event_tags -> tags -> its parent tag),
 * and its counts come from a grouped view that has no foreign key for PostgREST
 * to follow. Expressing that as one nested `select` means a self-referential
 * embed named after a constraint, which breaks silently and invisibly if the
 * constraint is ever renamed — the row simply arrives with no tags on it.
 *
 * So the pieces are fetched separately and joined in memory. The taxonomy is
 * about thirty rows and effectively static, the counts are one small row per
 * event with an RSVP, and the four requests go out together. The join is a few
 * lines of ordinary code that a test can reach.
 *
 * ---------------------------------------------------------------------------
 * `select *` is not available on events
 * ---------------------------------------------------------------------------
 * The column privilege on latitude/longitude is revoked for both browser roles
 * (20260911180000_events.sql), which makes `select *` fail rather than silently
 * omit them. Every query here names its columns. That is the intended cost.
 */

/** The zone a hand-added event's times are typed and read in. */
export const HAND_ADDED_TIMEZONE = 'America/Los_Angeles';

const EVENT_COLUMNS =
  'id, short_link, title, description, description_html, detail_summary, start_time, end_time, location, city, url, registration_url, event_format, organization_id, host_name, feed_id, series_id, photo_path, photo_alt, more_photos, timezone, all_day, state, audience, admin_override, feed_values, meeting_url, postal_code, cancelled_at';

/**
 * A list's columns: what a card, a filter and Home draw, without the
 * description's HTML and the import's bookkeeping, which only the event's own
 * page and its form use. Those read one event by id and still get every
 * column. Most of a list's bytes were descriptions (2026-10-14). The words
 * came back for the first lines on a card (the owner, 2026-10-31).
 */
const LIST_COLUMNS =
  'id, title, description, detail_summary, start_time, end_time, location, city, url, registration_url, event_format, organization_id, host_name, feed_id, series_id, photo_path, photo_alt, timezone, all_day, state, audience, cancelled_at';

/**
 * Each event's tags and tallies, embedded in the same read. They were two
 * more reads, by id, once the events had come: a second round trip before
 * Home or Events could draw (2026-10-22).
 */
const EMBEDDED =
  'event_tags(tag_id), event_rsvp_counts(going_count, interested_count), event_cohosts(organization_id), event_days(day, starts, ends)';

/**
 * Reads that are the same for every viewer (the tag taxonomy, the calendar
 * feeds' time zones), kept 15 minutes and shared by every screen that asks,
 * so each Events or Home visit does not read them again. A failed read is not
 * kept.
 */
const SHARED_FOR_MS = 15 * 60_000;
/** Event list reads kept 10 minutes per query; cleared on sign-out, pause, block, RSVP, or calendar write. */
export const EVENTS_FRESH_MS = 10 * 60_000;
type SharedRead<T> = Promise<{ data: T[] | null; error: Failure | null }>;
const sharedReads = new Map<string, { at: number; read: SharedRead<unknown> }>();
const eventsCache = new Map<string, { at: number; events: ClubEvent[]; tabVersion: number }>();
let eventsGeneration = 0;

function shared<T>(key: string, read: () => SharedRead<T>): SharedRead<T> {
  const held = sharedReads.get(key);
  if (held && Date.now() - held.at < SHARED_FOR_MS) return held.read as SharedRead<T>;
  const next = read().then((result) => {
    if (result.error) sharedReads.delete(key);
    return result;
  });
  sharedReads.set(key, { at: Date.now(), read: next });
  next.catch(() => {
    sharedReads.delete(key);
  });
  return next;
}

/** Clear cached event list reads (including RSVP tallies) without dropping directory or map caches. */
export function forgetEventLists(): void {
  eventsGeneration += 1;
  eventsCache.clear();
}

onForgetSharedReads(() => {
  sharedReads.clear();
  forgetEventLists();
});
onCalendarChanged(forgetEventLists);
onDirectoryChanged(forgetEventLists);
onRsvpChanged(forgetEventLists);

interface EventRow {
  id: string;
  title: string;
  /** The reader's own answer, when a read asks for it (fetchEventsAndOwnRsvps). */
  event_rsvps?: { member_id: string; status: unknown }[] | null;
  /** Not in a list's read (LIST_COLUMNS). */
  description?: string;
  description_html?: string;
  access_details?: string | null;
  /** Only selected on a single-event read (20261117130000; granted to authenticated only). */
  attachments?: unknown;
  detail_summary?: string | null;
  start_time: string;
  end_time: string | null;
  location: string;
  city: string | null;
  url: string | null;
  registration_url: string | null;
  meeting_url?: string | null;
  postal_code?: string | null;
  short_link?: string | null;
  event_format: string | null;
  organization_id: string | null;
  host_name: string | null;
  /** Null for an event added by hand (20261005020000). */
  feed_id: string | null;
  series_id: string | null;
  /** When it was cancelled (20261127100000). */
  cancelled_at?: string | null;
  photo_path: string | null;
  photo_alt: string | null;
  more_photos?: EventPhoto[] | null;
  /** The event's own zone, when its source gave one (20261021000000). */
  timezone: string | null;
  all_day: boolean;
  /** Two letters, in person only (20261021040000). */
  state: string | null;
  /** Who can see it (20261022180000). */
  audience?: EventAudience | null;
  /** Imported events an administrator changed (20261012060000). Not in a list's read. */
  admin_override?: Record<string, unknown> | null;
  feed_values?: Record<string, unknown> | null;
  /** Embedded (EMBEDDED). No row in the counts view is nobody yet. */
  event_tags?: { tag_id: string }[] | null;
  event_rsvp_counts?: Omit<CountRow, 'event_id'>[] | null;
  event_cohosts?: { organization_id: string }[] | null;
  /** Each day's own hours (20261128220000); times as "09:00:00". */
  event_days?: { day: string; starts: string; ends: string }[] | null;
}

interface TagRow {
  id: string;
  slug: string;
  name: string;
  parent_id: string | null;
}

interface CountRow {
  event_id: string;
  going_count: number;
  interested_count: number;
}

/** A tag id -> the resolved tag, with its category flattened onto it. */
export type Taxonomy = Map<string, EventTag>;

/** Build the lookup the row mapper needs from the flat tag table. */
export function buildTaxonomy(rows: TagRow[]): Taxonomy {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const taxonomy: Taxonomy = new Map();
  for (const row of rows) {
    // Categories are the roots of the tree and are never applied to an event
    // themselves; only their children are.
    if (!row.parent_id) continue;
    const parent = byId.get(row.parent_id);
    taxonomy.set(row.id, {
      slug: row.slug,
      name: row.name,
      // A tag whose parent is missing would be a broken foreign key, which the
      // schema forbids. Falling back to the tag's own identity keeps a chip
      // rendering rather than crashing the list if it ever happens.
      categorySlug: parent?.slug ?? row.slug,
      categoryName: parent?.name ?? row.name,
    });
  }
  return taxonomy;
}

export interface EventJoinInputs {
  events: EventRow[];
  eventTags: { event_id: string; tag_id: string }[];
  taxonomy: Taxonomy;
  counts: CountRow[];
  /** Feed id -> IANA zone, so each event is formatted in its own. */
  timezones: Map<string, string>;
}

/**
 * The one row -> domain mapping. Exported so nothing writes a second one, and
 * so the join can be tested without a database.
 */
export function toEvents(inputs: EventJoinInputs): ClubEvent[] {
  const tagsByEvent = new Map<string, EventTag[]>();
  for (const link of inputs.eventTags) {
    const tag = inputs.taxonomy.get(link.tag_id);
    if (!tag) continue;
    const existing = tagsByEvent.get(link.event_id);
    if (existing) existing.push(tag);
    else tagsByEvent.set(link.event_id, [tag]);
  }

  const countsByEvent = new Map(inputs.counts.map((row) => [row.event_id, row]));

  return inputs.events.map((row) => {
    const counts = countsByEvent.get(row.id);
    return {
      id: row.id,
      title: row.title,
      description: row.description ?? '',
      descriptionHtml: row.description_html ?? '',
      accessDetails: row.access_details ?? null,
      ...(row.attachments !== undefined
        ? { attachments: parseEventAttachments(row.attachments) }
        : {}),
      detailSummary: row.detail_summary ?? null,
      startTime: row.start_time,
      endTime: row.end_time,
      // A hand-added event has no feed, and is read in Pacific: the form says
      // so, and it is the right answer for every organization the club has,
      // which is also why it stands in for a feed with no row here.
      timezone:
        row.timezone ??
        (row.feed_id ? inputs.timezones.get(row.feed_id) : undefined) ??
        HAND_ADDED_TIMEZONE,
      allDay: row.all_day,
      state: row.state,
      location: row.location,
      city: row.city,
      url: row.url,
      registrationUrl: row.registration_url,
      meetingUrl: row.meeting_url ?? null,
      postalCode: row.postal_code ?? null,
      shortLink: row.short_link ?? null,
      format: row.event_format as ClubEvent['format'],
      organizationId: row.organization_id,
      hostName: row.host_name,
      cohostIds: (row.event_cohosts ?? []).map((c) => c.organization_id),
      ...(row.event_days?.length
        ? {
            days: [...row.event_days]
              .sort((a, b) => a.day.localeCompare(b.day))
              .map((d) => ({ day: d.day, starts: d.starts.slice(0, 5), ends: d.ends.slice(0, 5) })),
          }
        : {}),
      handAdded: row.feed_id === null,
      seriesId: row.series_id,
      cancelled: Boolean(row.cancelled_at),
      photoPath: row.photo_path,
      photoAlt: row.photo_alt,
      morePhotos: row.more_photos ?? [],
      audience: row.audience ?? 'club',
      // The description's HTML moves with its words, so it is not listed apart.
      adminChanged: Object.keys(row.admin_override ?? {}).filter((f) => f !== 'description_html'),
      calendarValues: row.feed_values ?? null,
      // Sorted so a card's chips do not reshuffle between renders.
      tags: (tagsByEvent.get(row.id) ?? []).sort((a, b) => a.name.localeCompare(b.name)),
      // An event nobody has RSVPed to has no row in the counts view rather
      // than a row of zeroes. See the view's own header.
      goingCount: counts?.going_count ?? 0,
      interestedCount: counts?.interested_count ?? 0,
    };
  });
}

export interface EventsState {
  events: ClubEvent[];
  loading: boolean;
  /** The database's own sentence where there is one, not a rewritten summary. */
  error: string | null;
  /** Read again, after a change made on this screen (an administrator's revert). */
  reload?: () => void;
}

/**
 * Every event, with its tags and its public tallies.
 *
 * Date and detail restrictions run on the server. Each read is paged so neither
 * accumulated history nor supporting tags and counts can truncate the result.
 */
export interface EventQuery {
  from?: string;
  to?: string;
  id?: string;
  organizationId?: string;
  /**
   * Only these events (a member's own RSVPs), read a hundred at a time.
   * Null waits: the ids are not known yet. "Been to" read every past event
   * in the club to keep the few the member went to (2026-10-14).
   */
  ids?: readonly string[] | null;
}

/**
 * Read a set of events by id and/or short link in one batched `visible_events`
 * query (falling back to `events` on an older database), sharing the cached tag
 * taxonomy and feed timezones. Used by ClubLinkCard batching so multiple cards
 * on screen (both `/events/<id>` and `/e/<short_link>`) make one request
 * instead of one per card or two round trips per short link.
 */
export async function fetchEventsByRefs(
  ids: readonly string[],
  shortLinks: readonly string[] = [],
): Promise<ClubEvent[]> {
  return (await fetchEventsAndOwnRsvps(ids, shortLinks, null)).events;
}

/**
 * fetchEventsByRefs, carrying the signed-in `memberId`'s own answers in the
 * same read, so a card needs no `event_rsvps` read of its own. A found event
 * missing from `rsvps` has no answer.
 */
export async function fetchEventsAndOwnRsvps(
  ids: readonly string[],
  shortLinks: readonly string[],
  memberId: string | null,
): Promise<{ events: ClubEvent[]; rsvps: Map<string, RsvpStatus> }> {
  const uniqueIds = [...new Set(ids)];
  const uniqueLinks = [...new Set(shortLinks.map((link) => link.toLowerCase()))];
  if (uniqueIds.length === 0 && uniqueLinks.length === 0) return { events: [], rsvps: new Map() };
  const supabase = getSupabase();
  const taxonomyRead = shared<TagRow>('tags', () =>
    readPages<TagRow>((first, last) =>
      supabase.from('tags').select('id, slug, name, parent_id').order('id').range(first, last),
    ),
  );
  const feedsRead = shared<{ id: string; timezone: string }>('data_feeds', () =>
    readPages<{ id: string; timezone: string }>((first, last) =>
      supabase.from('data_feeds').select('id, timezone').order('id').range(first, last),
    ),
  );
  // "members read own rsvps" is event_rsvps' only read rule: the reader's
  // own answer alone comes. PostgREST refuses a filter on what an RPC embeds.
  const columns = `${LIST_COLUMNS}, short_link, ${EMBEDDED}${memberId ? ', event_rsvps(member_id,status)' : ''}`;
  const runPaged = (
    source: 'visible_events' | 'events',
    apply: (
      query: ReturnType<ReturnType<typeof supabase.from>['select']>,
    ) => ReturnType<ReturnType<typeof supabase.from>['select']>,
  ) =>
    readPages<EventRow>((first, last) => {
      const base = (
        source === 'events' ? supabase.from('events') : supabase.rpc('visible_events')
      ).select(columns);
      const query = apply(base as unknown as ReturnType<ReturnType<typeof supabase.from>['select']>)
        .order('start_time')
        .order('id');
      return query.range(first, last) as PromiseLike<{
        data: EventRow[] | null;
        error: Failure | null;
      }>;
    });
  const readWithFallback = async (
    apply: (
      query: ReturnType<ReturnType<typeof supabase.from>['select']>,
    ) => ReturnType<ReturnType<typeof supabase.from>['select']>,
  ) => {
    const seen = await runPaged('visible_events', apply);
    return seen.error?.code === 'PGRST202' ? runPaged('events', apply) : seen;
  };
  const readEvents = async () => {
    if (uniqueLinks.length === 0) {
      return readInBatches<EventRow>(uniqueIds, (batch) =>
        readWithFallback((q) => q.in('id', batch)),
      );
    }
    if (uniqueIds.length === 0) {
      return readInBatches<EventRow>(uniqueLinks, (batch) =>
        readWithFallback((q) => q.in('short_link', batch)),
      );
    }
    // Both ids and short links in the same tick: one `visible_events` call when
    // they fit in one PostgREST filter, falling back to two batched reads if huge.
    const safeForOr = (value: string) => /^[a-z0-9-]+$/i.test(value);
    if (
      uniqueIds.length + uniqueLinks.length <= 100 &&
      uniqueIds.every(safeForOr) &&
      uniqueLinks.every(safeForOr)
    ) {
      return readWithFallback((q) =>
        q.or(`id.in.(${uniqueIds.join(',')}),short_link.in.(${uniqueLinks.join(',')})`),
      );
    }
    const [byId, byLink] = await Promise.all([
      readInBatches<EventRow>(uniqueIds, (batch) => readWithFallback((q) => q.in('id', batch))),
      readInBatches<EventRow>(uniqueLinks, (batch) =>
        readWithFallback((q) => q.in('short_link', batch)),
      ),
    ]);
    if (byId.error) return byId;
    if (byLink.error) return byLink;
    const seenIds = new Set<string>();
    const combined: EventRow[] = [];
    for (const row of [...(byId.data ?? []), ...(byLink.data ?? [])]) {
      if (seenIds.has(row.id)) continue;
      seenIds.add(row.id);
      combined.push(row);
    }
    return { data: combined, error: null };
  };
  const [events, tags, feeds] = await Promise.all([readEvents(), taxonomyRead, feedsRead]);
  if (events.error) throw new Error(describeError(events.error, 'Could not load events.'));
  const failure = [tags, feeds].find((result) => result.error);
  if (failure?.error) throw new Error(describeError(failure.error, 'Could not load events.'));
  const rows = events.data ?? [];
  const rsvps = new Map<string, RsvpStatus>();
  for (const row of rows) {
    // A session may change while the batch is pending. Never attribute an
    // embedded answer to the account that queued it without matching the id.
    const status = row.event_rsvps?.find((answer) => answer.member_id === memberId)?.status;
    if (status === 'going' || status === 'interested') rsvps.set(row.id, status);
  }
  const found = toEvents({
    events: rows,
    eventTags: rows.flatMap((row) =>
      (row.event_tags ?? []).map(({ tag_id }) => ({ event_id: row.id, tag_id })),
    ),
    taxonomy: buildTaxonomy(tags.data ?? []),
    counts: rows.flatMap((row) =>
      (row.event_rsvp_counts ?? []).map((count) => ({ event_id: row.id, ...count })),
    ),
    timezones: new Map(
      ((feeds.data ?? []) as { id: string; timezone: string }[]).map((f) => [f.id, f.timezone]),
    ),
  });
  return { events: found, rsvps };
}

/**
 * Read a set of events by id in one batched `visible_events` query (falling back
 * to `events` on an older database).
 */
export function fetchEventsByIds(ids: readonly string[]): Promise<ClubEvent[]> {
  return fetchEventsByRefs(ids, []);
}

export function useEvents({ from, to, id, organizationId, ids }: EventQuery = {}): EventsState {
  // A stable key, so a new array of the same ids does not read again.
  const idsKey = ids === undefined ? undefined : ids === null ? null : [...ids].sort().join(',');
  const query = JSON.stringify([from, to, id, organizationId, idsKey]);
  const tabVersion = useTabReadVersion();
  const cached = !id ? eventsCache.get(query) : undefined;
  const freshCached =
    cached?.tabVersion === tabVersion && Date.now() - cached.at < EVENTS_FRESH_MS
      ? cached
      : undefined;
  const [state, setState] = useState<EventsState>(() =>
    freshCached
      ? { events: freshCached.events, loading: false, error: null }
      : { events: [], loading: true, error: null },
  );
  // The query whose events are drawn. Read again (a kept tab showing, a
  // reload), they stay up until the new read lands.
  const shown = useRef<string | null>(freshCached ? query : null);
  // Bumped to read again; part of the effect's dependencies for that reason.
  const [round, setRound] = useState(0);
  const lastRound = useRef(0);
  const reload = useCallback(() => {
    eventsCache.delete(query);
    setRound((n) => n + 1);
  }, [query]);
  const kept = useKeptRead();

  useEffect(() => {
    const reloaded = round !== lastRound.current;
    lastRound.current = round;
    if (idsKey === null) {
      shown.current = null;
      setState({ events: [], loading: true, error: null });
      return;
    }
    if (idsKey === '') {
      shown.current = query;
      setState({ events: [], loading: false, error: null });
      return;
    }
    if (!id && !reloaded) {
      const held = eventsCache.get(query);
      if (held?.tabVersion === tabVersion && Date.now() - held.at < EVENTS_FRESH_MS) {
        shown.current = query;
        setState({ events: held.events, loading: false, error: null });
        return;
      }
    }
    // A kept tab shown again within the minute (lib/kept-reads.ts).
    const read = `${query}#${round}`;
    // An empty selection can clear the rows while the last read is still fresh.
    const again = shown.current === query;
    if (again && kept.fresh(read)) return;
    const landed = kept.start(read);
    const started = eventsGeneration;
    const controller = new AbortController();
    const { signal } = controller;
    // Read through a call, not a property: the type checker narrows
    // `signal.aborted` to false after the first check and then flags every
    // later one as dead code.
    const aborted = () => signal.aborted;
    const only = idsKey === undefined ? null : idsKey === '' ? [] : idsKey.split(',');

    // A failed refresh keeps what is drawn.
    const fail = (error: string) => {
      if (!again) setState({ events: [], loading: false, error });
    };

    async function load() {
      if (!again) setState({ events: [], loading: true, error: null });
      try {
        const supabase = getSupabase();
        // Not waiting on the events: neither depends on which were read.
        const taxonomyRead = shared<TagRow>('tags', () =>
          readPages<TagRow>((first, last) =>
            supabase
              .from('tags')
              .select('id, slug, name, parent_id')
              .order('id')
              .range(first, last),
          ),
        );
        const feedsRead = shared<{ id: string; timezone: string }>('data_feeds', () =>
          readPages<{ id: string; timezone: string }>((first, last) =>
            supabase.from('data_feeds').select('id, timezone').order('id').range(first, last),
          ),
        );
        // An organization's page lists the events it co-hosts too.
        let cohosted: string[] = [];
        if (organizationId) {
          const links = (await supabase
            .from('event_cohosts')
            .select('event_id')
            .eq('organization_id', organizationId)
            .abortSignal(signal)) as { data: { event_id: string }[] | null };
          if (aborted()) return;
          cohosted = (links.data ?? []).map((link) => link.event_id);
        }
        const readRange = (
          batch: string[] | null,
          extras: { accessDetails: boolean; attachments: boolean } = {
            accessDetails: Boolean(id),
            attachments: Boolean(id),
          },
        ) =>
          readPages<EventRow>((first, last) => {
            // The row mapper accepts the optional detail fields; list reads
            // stay on LIST_COLUMNS and never pull attachments.
            const extraCols = [
              extras.accessDetails ? 'access_details' : null,
              extras.attachments ? 'attachments' : null,
            ].filter(Boolean);
            const columns = (
              id
                ? extraCols.length > 0
                  ? `${EVENT_COLUMNS}, ${extraCols.join(', ')}`
                  : EVENT_COLUMNS
                : LIST_COLUMNS
            ) as typeof EVENT_COLUMNS;
            let query = supabase
              .from('events')
              .select(`${columns}, ${EMBEDDED}`)
              .order('start_time')
              .order('id');
            // One that began before and still runs too: a camp on its second day.
            if (from) query = query.or(`start_time.gte.${from},end_time.gte.${from}`);
            if (to) query = query.lte('start_time', to);
            if (id) query = query.eq('id', id);
            if (organizationId) {
              query =
                cohosted.length > 0
                  ? query.or(`organization_id.eq.${organizationId},id.in.(${cohosted.join(',')})`)
                  : query.eq('organization_id', organizationId);
            }
            if (batch) query = query.in('id', batch);
            return query.range(first, last).abortSignal(signal);
          });
        let events = only
          ? await readInBatches<EventRow>(only, readRange).then((result) => ({
              error: result.error,
              data: (result.data ?? []).sort(
                (a, b) => a.start_time.localeCompare(b.start_time) || a.id.localeCompare(b.id),
              ),
            }))
          : await readRange(null);
        // Fall back if an older database lacks an optional detail column (42703)
        // or the viewer's role lacks column privilege on attachments (42501).
        if (id && events.error) {
          let includeAccess = true;
          let includeAttachments = true;
          for (let attempt = 0; attempt < 2 && events.error; attempt++) {
            const { code, message } = events.error;
            if (
              includeAttachments &&
              (code === '42501' || (code === '42703' && message.includes('attachments')))
            ) {
              includeAttachments = false;
              events = await readRange(null, {
                accessDetails: includeAccess,
                attachments: includeAttachments,
              });
            } else if (includeAccess && code === '42703' && message.includes('access_details')) {
              includeAccess = false;
              events = await readRange(null, {
                accessDetails: includeAccess,
                attachments: includeAttachments,
              });
            } else {
              break;
            }
          }
        }
        if (aborted()) return;
        if (events.error) {
          fail(describeError(events.error, 'Could not load events.'));
          return;
        }
        const rows = events.data ?? [];
        const [tags, feeds] = await Promise.all([taxonomyRead, feedsRead]);
        if (aborted()) return;

        const failure = [tags, feeds].find((result) => result.error);
        if (failure?.error) {
          fail(describeError(failure.error, 'Could not load events.'));
          return;
        }

        const built = toEvents({
          events: rows,
          eventTags: rows.flatMap((row) =>
            (row.event_tags ?? []).map(({ tag_id }) => ({ event_id: row.id, tag_id })),
          ),
          taxonomy: buildTaxonomy(tags.data ?? []),
          counts: rows.flatMap((row) =>
            (row.event_rsvp_counts ?? []).map((count) => ({ event_id: row.id, ...count })),
          ),
          timezones: new Map(
            ((feeds.data ?? []) as { id: string; timezone: string }[]).map((f) => [
              f.id,
              f.timezone,
            ]),
          ),
        });
        if (!id && started === eventsGeneration) {
          eventsCache.set(query, { at: Date.now(), events: built, tabVersion });
        }
        shown.current = query;
        setState({
          events: built,
          loading: false,
          error: null,
        });
        landed();
      } catch (e) {
        if (aborted()) return;
        fail(describeThrown(e, 'Could not load events.'));
      }
    }

    void load();
    return () => {
      controller.abort();
    };
  }, [from, to, id, organizationId, idsKey, query, round, kept, tabVersion]);

  return { ...state, reload };
}

/* ------------------------------------------------------------ viewer state */

export interface ViewerState {
  rsvps: Map<string, RsvpStatus>;
  /**
   * Event id -> when that event is, for the RSVPs above.
   *
   * Embedded in the same query rather than fetched separately, so a screen that
   * needs to tell an RSVP that is still ahead from one that is behind — Me's
   * counters — can do it without loading the whole calendar to find two dates.
   */
  whens: Map<string, EventWhen>;
  loading: boolean;
  error: string | null;
  /** Re-read after a write, so a second tab or a failed mutation cannot drift. */
  reload: () => void;
}

/** One row of the RSVP query, with the event's date embedded. */
interface RsvpRow {
  event_id: string;
  status: RsvpStatus;
  /**
   * PostgREST returns an object for this embed, because an RSVP belongs to
   * exactly one event — but the generated client types it as an array, the way
   * it types every embed. Both shapes are accepted here rather than asserted
   * away, so a change at either end surfaces as a missing date instead of as
   * `undefined.start_time` at runtime.
   */
  events: EmbeddedWhen | EmbeddedWhen[] | null;
}

interface EmbeddedWhen {
  start_time: string;
  end_time: string | null;
  all_day: boolean;
}

/** When the embedded event is, whichever shape it arrived in. */
function embeddedWhen(row: RsvpRow): EventWhen | null {
  const embedded = Array.isArray(row.events) ? row.events[0] : row.events;
  if (!embedded?.start_time) return null;
  return {
    startTime: embedded.start_time,
    endTime: embedded.end_time ?? null,
    allDay: embedded.all_day,
  };
}

/** How long a member's own event RSVPs stay cached across screens. */
export const VIEWER_EVENTS_FRESH_MS = 2 * 60_000;

interface ViewerData {
  rsvps: Map<string, RsvpStatus>;
  whens: Map<string, EventWhen>;
}

type ViewerReadResult = { data: ViewerData; error: null } | { data: null; error: string };

let viewerCache: { memberId: string; data: ViewerData; at: number } | null = null;
let viewerInFlight: { memberId: string; read: Promise<ViewerReadResult> } | null = null;

/** Forget the shared viewer RSVP cache (on RSVP/calendar changes, sign-out, or reload). */
let viewerGeneration = 0;
// Hidden tabs detach their effects. Keep acknowledged changes until a
// successful read supersedes them, even if no Events screen is listening.
let viewerSession = 0;
let savedAnswers: { memberId: string; changes: Map<string, RsvpStatus | null> } | null = null;
function rememberAnswer(
  session: number,
  memberId: string,
  eventId: string,
  answer: RsvpStatus | null,
) {
  if (session !== viewerSession) return;
  if (savedAnswers?.memberId !== memberId) savedAnswers = { memberId, changes: new Map() };
  savedAnswers.changes.set(eventId, answer);
}

const viewerListeners = new Set<() => void>();
function subscribeViewer(refresh: () => void) {
  viewerListeners.add(refresh);
  return () => {
    viewerListeners.delete(refresh);
  };
}
function viewerVersion() {
  return viewerGeneration;
}
export function forgetViewerEvents(): void {
  viewerGeneration++;
  viewerCache = null;
  viewerInFlight = null;
  for (const refresh of viewerListeners) refresh();
}

onForgetSharedReads(() => {
  viewerSession++;
  savedAnswers = null;
  forgetViewerEvents();
});
onRsvpChanged(forgetViewerEvents);
onCalendarChanged(forgetViewerEvents);
onDirectoryChanged(forgetViewerEvents);

function freshViewerData(memberId: string | null): ViewerData | null {
  if (!memberId || viewerCache?.memberId !== memberId) return null;
  return Date.now() - viewerCache.at < VIEWER_EVENTS_FRESH_MS ? viewerCache.data : null;
}

/**
 * The viewer's cached RSVP for one event when `useViewerEvents` already holds a
 * fresh read for this member; undefined when not cached.
 */
export function cachedViewerRsvp(
  memberId: string | null,
  eventId: string,
): RsvpStatus | null | undefined {
  const cached = freshViewerData(memberId);
  if (!cached) return undefined;
  return cached.rsvps.get(eventId) ?? null;
}

function readViewerEvents(memberId: string): Promise<ViewerReadResult> {
  const cached = freshViewerData(memberId);
  if (cached) return Promise.resolve({ data: cached, error: null });
  if (viewerInFlight?.memberId === memberId) return viewerInFlight.read;
  const generation = viewerGeneration;
  const read = (async (): Promise<ViewerReadResult> => {
    try {
      const supabase = getSupabase();
      const mine = await supabase
        .from('event_rsvps')
        .select('event_id, status, events(start_time, end_time, all_day)');
      if (mine.error) {
        return { data: null, error: describeError(mine.error, 'Could not load your events.') };
      }
      const rows = mine.data as unknown as RsvpRow[];
      const rsvps = new Map(rows.map((row) => [row.event_id, row.status]));
      // A row whose event has gone is dropped rather than carried with a null
      // date: an RSVP to an event that no longer exists is not something a
      // counter should claim the member has coming up.
      const dated = rows.flatMap((row) => {
        const when = embeddedWhen(row);
        return when ? [[row.event_id, when] as const] : [];
      });
      const data: ViewerData = { rsvps, whens: new Map(dated) };
      if (generation === viewerGeneration) {
        viewerCache = { memberId, data, at: Date.now() };
        if (savedAnswers?.memberId === memberId) savedAnswers = null;
      }
      return { data, error: null };
    } catch (e) {
      return { data: null, error: describeThrown(e, 'Could not load your events.') };
    }
  })();
  viewerInFlight = { memberId, read };
  void read.finally(() => {
    if (viewerInFlight?.read === read) viewerInFlight = null;
  });
  return read;
}

/**
 * What the signed-in member has already said about events.
 *
 * Both tables are own-row-only, so these queries need no `where` on member_id:
 * RLS is already the filter. Writing one anyway would suggest the policy is
 * advisory.
 */
export function useViewerEvents(memberId: string | null): ViewerState {
  const generation = useSyncExternalStore(subscribeViewer, viewerVersion, viewerVersion);
  const [empty] = useState<ViewerData>(() => ({ rsvps: new Map(), whens: new Map() }));
  const [state, setState] = useState(() => {
    const cached = freshViewerData(memberId);
    return {
      memberId,
      data: cached,
      loading: Boolean(memberId && !cached),
      error: null as string | null,
    };
  });
  const kept = useKeptRead();
  useEffect(() => {
    const key = JSON.stringify([memberId, generation]);
    if (!memberId || kept.fresh(key)) return;
    let live = true;
    const landed = kept.start(key);
    if (savedAnswers?.memberId === memberId) {
      const changes = new Map(savedAnswers.changes);
      setState((previous) => {
        const current = previous.memberId === memberId ? previous.data : null;
        const rsvps = new Map(current?.rsvps);
        const whens = new Map(current?.whens);
        for (const [event, answer] of changes) {
          if (answer) rsvps.set(event, answer);
          else {
            rsvps.delete(event);
            whens.delete(event);
          }
        }
        return { memberId, data: { rsvps, whens }, error: null, loading: false };
      });
    }
    void readViewerEvents(memberId).then((result) => {
      if (!live || generation !== viewerGeneration) return;
      setState((previous) => ({
        memberId,
        data: result.data ?? (previous.memberId === memberId ? previous.data : null),
        error: result.error,
        loading: false,
      }));
      if (result.data) landed();
    });
    return () => {
      live = false;
    };
  }, [memberId, kept, generation]);
  const current = memberId && state.memberId === memberId ? state : null;
  return {
    rsvps: current?.data?.rsvps ?? empty.rsvps,
    whens: current?.data?.whens ?? empty.whens,
    loading: current?.loading ?? Boolean(memberId),
    error: current?.error ?? null,
    reload: forgetViewerEvents,
  };
}

/* --------------------------------------------------------------- mutations */

export interface WriteResult {
  ok: boolean;
  error?: string;
}

/**
 * Say Interested, say Going, or take it back.
 *
 * `status: null` deletes the row rather than storing a third state. "I am not
 * going" and "I have not said" are the same fact to everybody else, and a row
 * that recorded the difference would have to be excluded from every count.
 *
 * The upsert conflict target is (event_id, member_id), which is the table's own
 * unique constraint: changing your mind is an update of one row, never a second
 * row that the counts would then double.
 */
/** The policy is the membership: a paused member's RSVP is refused, not lost. */
const RSVP_REFUSAL = {
  attempt: 'Your answer was not saved.',
  refused: 'Only an active member can answer.',
  missing: 'That event is not there any more.',
};

export function setRsvp(
  eventId: string,
  memberId: string,
  status: RsvpStatus | null,
): Promise<WriteResult> {
  if (status !== null) trackAction('rsvp_started');
  return trialOutcome(
    writeRsvp(eventId, memberId, status),
    status === null ? 'rsvp_cancelled' : 'rsvp_confirmed',
    'rsvp_failed',
  );
}

async function writeRsvp(
  eventId: string,
  memberId: string,
  status: RsvpStatus | null,
): Promise<WriteResult> {
  const session = viewerSession;
  try {
    const supabase = getSupabase();
    if (status === null) {
      const { error } = await supabase
        .from('event_rsvps')
        .delete()
        .eq('event_id', eventId)
        .eq('member_id', memberId);
      if (error) return { ok: false, error: describeError(error, RSVP_REFUSAL) };
      rememberAnswer(session, memberId, eventId, null);
      rsvpChanged();
      keptReadsStale();
      return { ok: true };
    }
    const { error } = await supabase
      .from('event_rsvps')
      .upsert(
        { event_id: eventId, member_id: memberId, status },
        { onConflict: 'event_id,member_id' },
      );
    if (error) return { ok: false, error: describeError(error, RSVP_REFUSAL) };
    rememberAnswer(session, memberId, eventId, status);
    rsvpChanged();
    keptReadsStale();
    // Going: "Get a reminder before it starts?" (AskAfterSending).
    if (status === 'going') {
      noteSent('going');
      earnedWheelies(WHEELIE_POINTS.going, 'for saying you’re going');
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: describeThrown(e, RSVP_REFUSAL) };
  }
}

/**
 * Confirm the save to screen readers without waiting for the next read.
 */
export function rsvpSaved(status: RsvpStatus | null): string {
  if (status === 'going') return 'You are going.';
  if (status === 'interested') return 'Marked as interested.';
  return 'Taken back.';
}

/* ------------------------------------------------------ added by hand */

/** What the event form hands to `save_event`; the database checks all of it again. */
export interface EventDraftPayload {
  /** Null to add a new event. */
  id: string | null;
  organizationId: string | null;
  /** Who hosts it when no organization does. Ignored by the database when one does. */
  hostName: string;
  title: string;
  description: string;
  accessDetails?: string;
  /** ISO, already converted from the Pacific wall-clock time typed. */
  startTime: string;
  endTime: string | null;
  format: EventFormat;
  location: string;
  city: string;
  /** Two letters, or null to keep the saved one. */
  state: string | null;
  url: string;
  registrationUrl: string;
  /** Who can see it, saved in the same call (20261227210000). Left out, it stays as it is. */
  audience?: AudienceChoice;
}

const SAVE_EVENT_REFUSAL = {
  attempt: 'The event was not saved.',
  refused: 'You cannot add or change this event.',
  missing: 'That event is not on the calendar any more.',
};

function audienceArgs(choice: AudienceChoice | undefined) {
  if (!choice) return {};
  const lists = audienceLists(choice);
  return {
    audience: choice.audience,
    audience_groups: lists.groups,
    audience_organizations: lists.organizations,
    audience_people: lists.people,
  };
}

/** Adds or changes a hand-added event, through `save_event` (20261005020000). Resolves to its id. */
export function saveEvent(
  draft: EventDraftPayload,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  return trialOutcome(writeEvent(draft), draft.id === null ? 'event_created' : null);
}

async function writeEvent(
  draft: EventDraftPayload,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const { data, error } = (await getSupabase().rpc('save_event', {
      event: draft.id,
      organization: draft.organizationId,
      host: draft.hostName,
      title: draft.title,
      description: draft.description,
      ...(draft.accessDetails === undefined ? {} : { access_details: draft.accessDetails }),
      starts: draft.startTime,
      ends: draft.endTime,
      format: draft.format,
      place: draft.location,
      city: draft.city,
      link: draft.url,
      registration: draft.registrationUrl,
      state: draft.state,
      ...audienceArgs(draft.audience),
    })) as { data: string | null; error: Failure | null };
    if (error || !data) {
      return { ok: false, error: describeError(error ?? { message: '' }, SAVE_EVENT_REFUSAL) };
    }
    calendarChanged();
    return { ok: true, id: data };
  } catch (e) {
    return { ok: false, error: describeThrown(e, SAVE_EVENT_REFUSAL) };
  }
}

/**
 * The starts of a repeating event's dates, from five weeks back, in order:
 * for its page to say how often it repeats and when next (the owner,
 * 2026-11-06). Only the dates the viewer can see; empty if it fails.
 */
export async function fetchSeriesStarts(seriesId: string): Promise<string[]> {
  try {
    const since = new Date(Date.now() - 35 * 86_400_000).toISOString();
    const { data, error } = (await getSupabase()
      .from('events')
      .select('start_time')
      .eq('series_id', seriesId)
      .gte('start_time', since)
      .order('start_time')
      .limit(30)) as { data: { start_time: string }[] | null; error: Failure | null };
    return error ? [] : (data ?? []).map((row) => row.start_time);
  } catch {
    return [];
  }
}

export type { EventAttachment };

function parseEventAttachments(raw: unknown): EventAttachment[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry: unknown) => {
    const { title, url } = (entry ?? {}) as { title?: unknown; url?: unknown };
    return typeof url === 'string' && typeof title === 'string' ? [{ title, url }] : [];
  });
}

/**
 * The files attached to the invitation an event came from, a meeting's notes
 * document for one (the owner, 2026-11-17; 20261117130000). Only a signed-in
 * member may read them, and only on an event they can see; empty if there
 * are none or the read fails.
 */
export async function fetchEventAttachments(eventId: string): Promise<EventAttachment[]> {
  try {
    const { data, error } = (await getSupabase()
      .from('events')
      .select('attachments')
      .eq('id', eventId)
      .maybeSingle()) as { data: { attachments: unknown } | null; error: Failure | null };
    if (error) return [];
    return parseEventAttachments(data?.attachments);
  } catch {
    return [];
  }
}

/** One email that added or changed the calendar invitation an event came from. */
export interface InvitationEmail {
  id: string;
  receivedAt: string;
  outcome: 'added' | 'updated' | 'held' | 'cancelled' | 'refused' | 'approved' | 'discarded';
  reason: string | null;
  senderEmail: string;
  verified: boolean;
  /** What the email said the event is. */
  title: string | null;
  starts: string | null;
  allDay: boolean;
  timezone: string;
  place: string | null;
  link: string | null;
  description: string | null;
  repeats: boolean;
  /** Who approved or discarded it, for those two. */
  decidedByName: string | null;
}

interface InvitationEmailRow {
  id: string;
  received_at: string;
  outcome: InvitationEmail['outcome'];
  reason: string | null;
  sender_email: string;
  verified: boolean;
  title: string | null;
  starts: string | null;
  all_day: boolean;
  timezone: string;
  place: string | null;
  link: string | null;
  description: string | null;
  repeats: boolean;
  decided_by_name: string | null;
}

/**
 * The emails behind an event that came from a calendar invitation, newest
 * first (the owner, 2026-11-17; 20261117150000). The database gives them only
 * to somebody who may change the event; empty for everybody else, for an
 * event added by hand, and if the read fails.
 */
export async function fetchInvitationEmails(eventId: string): Promise<InvitationEmail[]> {
  try {
    const { data, error } = (await getSupabase().rpc('event_invitation_emails', {
      p_event: eventId,
    })) as { data: InvitationEmailRow[] | null; error: Failure | null };
    if (error || !Array.isArray(data)) return [];
    return data.map((row) => ({
      id: row.id,
      receivedAt: row.received_at,
      outcome: row.outcome,
      reason: row.reason,
      senderEmail: row.sender_email,
      verified: row.verified,
      title: row.title,
      starts: row.starts,
      allDay: row.all_day,
      timezone: row.timezone,
      place: row.place,
      link: row.link,
      description: row.description,
      repeats: row.repeats,
      decidedByName: row.decided_by_name,
    }));
  } catch {
    return [];
  }
}

/**
 * Gives an event its video call link, or none (20261106070000): after the
 * event is saved, as its cover is, and on a date of a repeating event to that
 * date and every later one.
 */
export async function setEventMeetingLink(
  eventId: string,
  link: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const refusal = {
    attempt: 'The video call link was not saved.',
    refused: 'You cannot change this event.',
    missing: 'That event is not on the calendar any more.',
  };
  try {
    const { error } = await getSupabase().rpc('set_event_meeting_link', {
      event: eventId,
      link,
    });
    if (error) return { ok: false, error: describeError(error, refusal) };
    calendarChanged();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

/**
 * An event's ZIP code (20261121040000), set on its own after the event is
 * saved, as the video call link is; '' clears it. A repeating event's later
 * dates take it too.
 */
export async function setEventPostalCode(
  eventId: string,
  code: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const refusal = {
    attempt: 'The ZIP code was not saved.',
    refused: 'You cannot change this event.',
    missing: 'That event is not on the calendar any more.',
  };
  try {
    const { error } = await getSupabase().rpc('set_event_postal_code', { event: eventId, code });
    if (error) return { ok: false, error: describeError(error, refusal) };
    calendarChanged();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

/**
 * All day, or not (20261128210000): this date and, in a series, the later ones.
 * The form sends its times as midnight to the last day's 23:59.
 */
export async function setEventAllDay(
  eventId: string,
  allDay: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const refusal = {
    attempt: 'All day was not saved.',
    refused: 'You cannot change this event.',
    missing: 'That event is not on the calendar any more.',
  };
  try {
    const { error } = await getSupabase().rpc('set_event_all_day', {
      event: eventId,
      all_day: allDay,
    });
    if (error) return { ok: false, error: describeError(error, refusal) };
    calendarChanged();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

/**
 * Each day's own hours for a multi-day event (20261128220000), or none: this
 * date and, in a series, the later ones. The event then runs from the first
 * day's start to the last day's end.
 */
export async function setEventDays(
  eventId: string,
  days: EventDay[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  const refusal = {
    attempt: 'Each day’s hours were not saved.',
    refused: 'You cannot change this event.',
    missing: 'That event is not on the calendar any more.',
  };
  try {
    const { error } = await getSupabase().rpc('set_event_days', { event: eventId, days });
    if (error) return { ok: false, error: describeError(error, refusal) };
    calendarChanged();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

/** How a new event repeats (20261011050000). Null ends: it never does. */
export interface RepeatRule {
  unit: 'day' | 'week' | 'month';
  /** Every this many days, weeks or months; 1 to 30. */
  every: number;
  /** The last day it may fall on, as YYYY-MM-DD in Pacific. */
  endsOn: string | null;
  /** How many dates in all, the first included; 2 to 100. */
  endsAfter: number | null;
}

/**
 * Adds a repeating event through `save_event_series`: the first date is saved
 * by save_event, with all its checks, and the dates up to three months ahead
 * are made from it. Resolves to the first date's id.
 */
export function saveEventSeries(
  draft: Omit<EventDraftPayload, 'id'>,
  repeat: RepeatRule,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  return trialOutcome(writeEventSeries(draft, repeat), 'event_created');
}

async function writeEventSeries(
  draft: Omit<EventDraftPayload, 'id'>,
  repeat: RepeatRule,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const { data, error } = (await getSupabase().rpc('save_event_series', {
      organization: draft.organizationId,
      host: draft.hostName,
      title: draft.title,
      description: draft.description,
      ...(draft.accessDetails === undefined ? {} : { access_details: draft.accessDetails }),
      starts: draft.startTime,
      ends: draft.endTime,
      format: draft.format,
      place: draft.location,
      city: draft.city,
      link: draft.url,
      registration: draft.registrationUrl,
      repeat_unit: repeat.unit,
      repeat_every: repeat.every,
      ends_on: repeat.endsOn,
      ends_after: repeat.endsAfter,
      state: draft.state,
      ...audienceArgs(draft.audience),
    })) as { data: string | null; error: Failure | null };
    if (error || !data) {
      return { ok: false, error: describeError(error ?? { message: '' }, SAVE_EVENT_REFUSAL) };
    }
    calendarChanged();
    return { ok: true, id: data };
  } catch (e) {
    return { ok: false, error: describeThrown(e, SAVE_EVENT_REFUSAL) };
  }
}

/**
 * Makes an event already on the calendar repeat (`make_event_repeat`,
 * 20261106090000): this date is the first, and the dates up to three months
 * ahead are made from it. Resolves to how many were made.
 */
export async function makeEventRepeat(
  eventId: string,
  repeat: RepeatRule,
): Promise<{ ok: true; made: number } | { ok: false; error: string }> {
  const refusal = {
    attempt: 'The event was not made to repeat.',
    refused: 'You cannot change this event.',
    missing: 'That event is not on the calendar any more.',
  };
  try {
    const { data, error } = (await getSupabase().rpc('make_event_repeat', {
      event: eventId,
      repeat_unit: repeat.unit,
      repeat_every: repeat.every,
      ends_on: repeat.endsOn,
      ends_after: repeat.endsAfter,
    })) as { data: number | null; error: Failure | null };
    if (error) return { ok: false, error: describeError(error, refusal) };
    calendarChanged();
    return { ok: true, made: data ?? 0 };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

/**
 * Deletes this date of a repeating event and every later one, and the series
 * makes no more (`delete_event_and_later`).
 */
export async function deleteEventAndLater(eventId: string): Promise<WriteResult> {
  const refusal = {
    attempt: 'The dates were not deleted.',
    refused: 'You cannot delete this event.',
    missing: 'That event is not on the calendar any more.',
  };
  try {
    const { error } = await getSupabase().rpc('delete_event_and_later', { event: eventId });
    if (!error) calendarChanged();
    return error ? { ok: false, error: describeError(error, refusal) } : { ok: true };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

/** The long edge a cover is kept at: the event page draws it full width, at most 720 CSS px. */
const COVER_EDGE = 1600;
const COVER_REFUSAL = {
  attempt: 'The picture was not saved.',
  refused: 'You cannot change this event.',
  missing: 'That event is not on the calendar any more.',
};

/**
 * What to do with an event's cover picture when it is saved: keep it, put a
 * new one in, or take it off. `alt` is what a screen reader says for it.
 */
export type CoverChange =
  | { kind: 'keep'; path: string | null; alt: string }
  | { kind: 'new'; file: File; alt: string }
  | { kind: 'remove' };

/**
 * Gives an event a cover picture, or none (20261011070000). On a date of a
 * repeating event it applies to that date and every later one.
 *
 * Upload, then point the row at it, then delete the file it replaced — the
 * logo's order (lib/organization-management.ts), for the same reason. The
 * database hands back a file to delete only when no date still shows it.
 * Shrunk and re-encoded first, which also drops the location and camera
 * details a phone writes into a photograph (lib/image.ts).
 */
export async function saveEventCover(
  eventId: string,
  change: CoverChange,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = getSupabase();
  try {
    let path: string | null = null;
    let alt: string | null = null;
    if (change.kind === 'new') {
      const { blob, ext } = await preparePhoto(change.file, COVER_EDGE, '#ffffff');
      path = `events/${eventId}/${crypto.randomUUID()}.${ext}`;
      const upload = await supabase.storage
        .from(PHOTOS_BUCKET)
        .upload(path, blob, { upsert: false, contentType: blob.type });
      if (upload.error) return { ok: false, error: describeError(upload.error, COVER_REFUSAL) };
      alt = change.alt;
    } else if (change.kind === 'keep') {
      path = change.path;
      alt = change.alt;
    }
    const { data, error } = (await supabase.rpc('set_event_photo', {
      event: eventId,
      photo_path: path,
      photo_alt: alt,
    })) as { data: string | null; error: Failure | null };
    if (error) {
      if (change.kind === 'new' && path) await supabase.storage.from(PHOTOS_BUCKET).remove([path]);
      return { ok: false, error: describeError(error, COVER_REFUSAL) };
    }
    if (data && data !== path) {
      // Its failure is not reported: the event's picture is saved either way.
      await supabase.storage.from(PHOTOS_BUCKET).remove([data]);
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, error: describeThrown(e, COVER_REFUSAL) };
  }
}

/** A picture besides the cover (20261031060000). */
export interface EventPhoto {
  path: string;
  alt: string;
  /** In the words, named there as `photo:<id>`, not in the row (20261204210000). */
  inline?: boolean;
}

export const MAX_MORE_PHOTOS = 6;
/** Pictures pasted into an event's words, About it and Accessibility together. */
export const MAX_INLINE_PHOTOS = 20;

/** One of an event's other pictures on the form: one it has, or one chosen. */
export type MorePhotoChange =
  | { kind: 'keep'; path: string; alt: string; inline?: boolean }
  | { kind: 'new'; id: string; file: File; alt: string; inline?: boolean };

/**
 * Sets an event's other pictures, the cover's order and rules: upload, point
 * the row at them, then delete what nothing names any more. Applies to later
 * dates of a repeating event, as the cover does.
 */
export async function saveMorePhotos(
  eventId: string,
  changes: readonly MorePhotoChange[],
): Promise<{ ok: true } | { ok: false; error: string }> {
  const storage = getSupabase().storage.from(PHOTOS_BUCKET);
  const uploaded: string[] = [];
  const undo = async () => {
    if (uploaded.length > 0) await storage.remove(uploaded);
  };
  try {
    const photos: EventPhoto[] = [];
    for (const change of changes) {
      const inline = change.inline ? { inline: true } : {};
      if (change.kind === 'keep') {
        photos.push({ path: change.path, alt: change.alt, ...inline });
        continue;
      }
      const { blob, ext } = await preparePhoto(change.file, COVER_EDGE, '#ffffff');
      // Named by the id the words already use for it (lib/event-inline-photos.ts).
      const path = `events/${eventId}/${change.id}.${ext}`;
      const upload = await storage.upload(path, blob, { upsert: false, contentType: blob.type });
      if (upload.error) {
        await undo();
        return { ok: false, error: describeError(upload.error, COVER_REFUSAL) };
      }
      uploaded.push(path);
      photos.push({ path, alt: change.alt, ...inline });
    }
    const { data, error } = (await getSupabase().rpc('set_event_more_photos', {
      event: eventId,
      photos,
    })) as { data: string[] | null; error: Failure | null };
    if (error) {
      await undo();
      return { ok: false, error: describeError(error, COVER_REFUSAL) };
    }
    // Its failure is not reported: the event's pictures are saved either way.
    if (data && data.length > 0) await storage.remove(data);
    return { ok: true };
  } catch (e) {
    await undo();
    return { ok: false, error: describeThrown(e, COVER_REFUSAL) };
  }
}

/**
 * An administrator's change to an imported event (20261012060000): only the
 * fields that differ from the organization's calendar are kept as changes,
 * and they survive the nightly import until reverted.
 */
export async function adminChangeImportedEvent(
  eventId: string,
  draft: Omit<EventDraftPayload, 'id'>,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const { error } = await getSupabase().rpc('admin_change_imported_event', {
      event: eventId,
      organization: draft.organizationId,
      host: draft.hostName,
      title: draft.title,
      description: draft.description,
      ...(draft.accessDetails === undefined ? {} : { access_details: draft.accessDetails }),
      starts: draft.startTime,
      ends: draft.endTime,
      format: draft.format,
      place: draft.location,
      city: draft.city,
      link: draft.url,
      registration: draft.registrationUrl,
    });
    if (error) return { ok: false, error: describeError(error, SAVE_EVENT_REFUSAL) };
    return { ok: true, id: eventId };
  } catch (e) {
    return { ok: false, error: describeThrown(e, SAVE_EVENT_REFUSAL) };
  }
}

/** Puts an imported event back as its organization's calendar has it. */
export async function revertImportedEvent(eventId: string): Promise<WriteResult> {
  const refusal = {
    attempt: 'The event was not reverted.',
    refused: 'Only an administrator can change an imported event.',
    missing: 'That event is not on the calendar any more.',
  };
  try {
    const { error } = await getSupabase().rpc('admin_revert_imported_event', { event: eventId });
    return error ? { ok: false, error: describeError(error, refusal) } : { ok: true };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

/** Deletes a hand-added event, with its RSVPs. Its group chat stays. */
export async function deleteEvent(eventId: string): Promise<WriteResult> {
  const refusal = {
    attempt: 'The event was not deleted.',
    refused: 'You cannot delete this event.',
    missing: 'That event is not on the calendar any more.',
  };
  try {
    const { error } = await getSupabase().rpc('delete_event', { event: eventId });
    if (!error) calendarChanged();
    return error ? { ok: false, error: describeError(error, refusal) } : { ok: true };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

/**
 * Cancels an event, or one date of a repeating one (`cancel_event`,
 * 20261127100000): it stays listed as Cancelled, who said Going or Interested
 * is told, and their answers go. `told` is how many were told.
 */
export async function cancelEvent(eventId: string): Promise<WriteResult & { told?: number }> {
  const refusal = {
    attempt: 'The date was not cancelled.',
    refused: 'You cannot cancel this event.',
    missing: 'That event is not on the calendar any more.',
  };
  try {
    const { data, error } = (await getSupabase().rpc('cancel_event', { event: eventId })) as {
      data: number | null;
      error: Failure | null;
    };
    if (error) return { ok: false, error: describeError(error, refusal) };
    calendarChanged();
    return { ok: true, told: data ?? 0 };
  } catch (e) {
    return { ok: false, error: describeThrown(e, refusal) };
  }
}

/** One date of a repeating event, for its Manage dates page. */
export interface SeriesDate {
  id: string;
  title: string;
  startTime: string;
  endTime: string | null;
  timezone: string | null;
  allDay: boolean;
  cancelled: boolean;
  handAdded: boolean;
  goingCount: number;
  interestedCount: number;
}

interface SeriesDateRow {
  id: string;
  title: string;
  start_time: string;
  end_time: string | null;
  timezone: string | null;
  all_day: boolean;
  cancelled_at: string | null;
  feed_id: string | null;
  event_rsvp_counts?: Omit<CountRow, 'event_id'>[] | null;
}

/**
 * The dates of a repeating event still to come, in order, cancelled ones too:
 * the ones the viewer can see. The series makes them three months ahead.
 */
export async function fetchSeriesDates(
  seriesId: string,
): Promise<{ ok: true; value: SeriesDate[] } | { ok: false; error: string }> {
  try {
    const { data, error } = (await getSupabase()
      .from('events')
      .select(
        'id, title, start_time, end_time, timezone, all_day, cancelled_at, feed_id, event_rsvp_counts(going_count, interested_count)',
      )
      .eq('series_id', seriesId)
      .gt('start_time', new Date().toISOString())
      .order('start_time')
      .limit(120)) as { data: SeriesDateRow[] | null; error: Failure | null };
    if (error)
      return { ok: false, error: describeError(error, { attempt: 'Could not load the dates.' }) };
    return {
      ok: true,
      value: (data ?? []).map((row) => ({
        id: row.id,
        title: row.title,
        startTime: row.start_time,
        endTime: row.end_time,
        timezone: row.timezone,
        allDay: row.all_day,
        cancelled: Boolean(row.cancelled_at),
        handAdded: row.feed_id === null,
        goingCount: row.event_rsvp_counts?.[0]?.going_count ?? 0,
        interestedCount: row.event_rsvp_counts?.[0]?.interested_count ?? 0,
      })),
    };
  } catch (e) {
    return { ok: false, error: describeThrown(e, { attempt: 'Could not load the dates.' }) };
  }
}

/* ------------------------------------------------------------- attendees */

interface AttendeeRow {
  member_id: string;
  status: RsvpStatus;
  display_name: string;
  photo_path: string | null;
  photo_alt: string | null;
  avatar_color: string | null;
  city: string | null;
  level_range: string;
  exact_level: string | null;
  /** Optional: absent from a database before 20261015000000. */
  injury_type?: string | null;
  condition_name?: string | null;
  type: string;
}

export function toAttendee(row: AttendeeRow): EventAttendee {
  return {
    memberId: row.member_id,
    status: row.status,
    displayName: row.display_name,
    photoPath: row.photo_path,
    photoAlt: row.photo_alt,
    avatarColor: row.avatar_color,
    city: row.city,
    levelRange: row.level_range,
    exactLevel: row.exact_level,
    injuryType: (row.injury_type ?? null) as EventAttendee['injuryType'],
    conditionName: row.condition_name ?? null,
    type: memberType(row.type),
  };
}

export interface AttendeesState {
  attendees: EventAttendee[];
  loading: boolean;
  error: string | null;
}

/**
 * Who is going, for one event.
 *
 * Reads `event_attendees`, which is granted to `authenticated` only and yields
 * nothing unless the viewer is themselves an active member. A member who opted
 * out of being browsed is counted by `ClubEvent.goingCount` but has no row
 * here, so the list can legitimately be shorter than the tally.
 */
export function useEventAttendees(eventId: string | undefined): AttendeesState {
  const [state, setState] = useState<AttendeesState>({
    attendees: [],
    loading: true,
    error: null,
  });

  useEffect(() => {
    if (!eventId) {
      setState({ attendees: [], loading: false, error: null });
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    const aborted = () => signal.aborted;

    async function load() {
      try {
        const supabase = getSupabase();
        const { data, error } = await supabase
          .from('event_attendees')
          .select(
            'member_id, status, display_name, photo_path, photo_alt, avatar_color, city, level_range, exact_level, injury_type, condition_name, type',
          )
          .eq('event_id', eventId)
          .order('display_name')
          .abortSignal(signal);
        if (aborted()) return;
        if (error) {
          setState({
            attendees: [],
            loading: false,
            error: describeError(error, 'Could not load who is going.'),
          });
          return;
        }
        setState({
          attendees: (data as AttendeeRow[]).map(toAttendee),
          loading: false,
          error: null,
        });
      } catch (e) {
        if (aborted()) return;
        setState({
          attendees: [],
          loading: false,
          error: describeThrown(e, 'Could not load who is going.'),
        });
      }
    }

    void load();
    return () => {
      controller.abort();
    };
  }, [eventId]);

  return state;
}

export interface AttendeesByEventState {
  /** Event id -> the members going or interested, as this viewer may see them. */
  byEvent: Map<string, EventAttendee[]>;
  loading: boolean;
  error: string | null;
  /** Read again, after an RSVP: the faces stay up until the new read lands. */
  reload: () => void;
}

/**
 * Who is going, for one event: its own page, or a card's count once it is
 * opened. A card otherwise says only how many, from event_rsvp_counts (the
 * owner, 2026-10-31): reading the faces for a whole list grew with every RSVP.
 * The view refuses everything unless the viewer is an
 * active member, so a signed-out or suspended caller gets an empty map rather
 * than an error to render.
 */
const ATTENDEE_COLUMNS =
  'event_id, member_id, status, display_name, photo_path, photo_alt, avatar_color, city, level_range, exact_level, injury_type, condition_name, type';

/** Ids are sent a hundred at a time, to keep each URL bounded. */
export function useAttendeesByEvent(eventIds: readonly string[]): AttendeesByEventState {
  const [state, setState] = useState<Omit<AttendeesByEventState, 'reload'>>({
    byEvent: new Map(),
    loading: true,
    error: null,
  });
  // Bumped to read again; part of the effect's dependencies for that reason.
  const [round, setRound] = useState(0);
  const reload = useCallback(() => {
    setRound((n) => n + 1);
  }, []);
  // The events whose faces are drawn; read again, they stay up meanwhile.
  const shown = useRef<string | null>(null);
  // A stable key, so a new array holding the same ids does not read again.
  const key = [...eventIds].sort().join(',');

  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` is the reload trigger.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const aborted = () => signal.aborted;
    const ids = key === '' ? [] : key.split(',');
    // Another set of events: say so, so a screen waiting on the faces waits.
    const again = shown.current === key;
    if (!again) setState((current) => (current.loading ? current : { ...current, loading: true }));

    async function load() {
      try {
        const supabase = getSupabase();
        const read = (batch: string[]) =>
          supabase
            .from('event_attendees')
            .select(ATTENDEE_COLUMNS)
            .in('event_id', batch)
            .order('display_name')
            .abortSignal(signal);
        const batches: string[][] = [];
        for (let i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
        const results = await Promise.all(batches.map(read));
        const error = results.find((result) => result.error)?.error ?? null;
        const data = results.flatMap((result) => result.data ?? []);
        if (aborted()) return;
        if (error) {
          if (!again) {
            setState({
              byEvent: new Map(),
              loading: false,
              error: describeError(error, 'Could not load who is going.'),
            });
          }
          return;
        }

        const byEvent = new Map<string, EventAttendee[]>();
        // Each batch comes back in name order. An event's rows are all in one
        // batch, so every event's list is already in order.
        const rows = data as (AttendeeRow & { event_id: string })[];
        for (const row of rows) {
          const attendee = toAttendee(row);
          const existing = byEvent.get(row.event_id);
          if (existing) existing.push(attendee);
          else byEvent.set(row.event_id, [attendee]);
        }
        shown.current = key;
        setState({ byEvent, loading: false, error: null });
      } catch (e) {
        if (aborted() || again) return;
        setState({
          byEvent: new Map(),
          loading: false,
          error: describeThrown(e, 'Could not load who is going.'),
        });
      }
    }

    void load();
    return () => {
      controller.abort();
    };
  }, [key, round]);

  return { ...state, reload };
}
