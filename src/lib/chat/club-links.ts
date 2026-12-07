import { useEffect, useState } from 'react';
import { clubPath } from '@/components/linked-text';
import { describeError, describeThrown, type Failure } from '@/lib/describe-error';
import { fetchEventsByIds } from '@/lib/events';
import { findLinks } from '@/lib/links';
import { markdownToPlain } from '@/lib/markdown';
import { onCalendarChanged, onForgetSharedReads, onRsvpChanged } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';
import type { ClubEvent, RsvpStatus } from '@/types/domain';

/**
 * A link to the club's own event or topic, drawn from the club's own data
 * (the owner, 2026-11-08): an event shared into a chat says when it is and
 * has its RSVP there, and a topic says what it is about. The page fetched
 * for an ordinary link's card only ever said "The Sci Club", since every
 * page in it is for members.
 *
 * Read with the reader's own rights, so a card shows nothing they could not
 * open. Nothing new in the database: a store app that has not updated keeps
 * the plain link.
 */
export type ClubLink =
  /** `ref` is the event's id, or its short link (/e/…). */
  | { kind: 'event'; ref: string; href: string }
  | { kind: 'topic'; roomId: string; topicId: string; href: string };

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const EVENT_PATH = new RegExp(`^/events/(${UUID})/?$`, 'i');
/** The link Share sends: thesciclub.com/e/ and its short link or id. */
const PUBLIC_EVENT_PATH = /^\/e\/([a-z0-9][a-z0-9-]{0,62})\/?$/i;
export const IS_UUID = new RegExp(`^${UUID}$`, 'i');
const TOPIC_PATH = new RegExp(`^/chat/rooms/([a-z0-9_-]+)/topics/(${UUID})/?$`, 'i');

export function toClubLink(href: string): ClubLink | null {
  const path = clubPath(href)?.replace(/[?#].*$/, '');
  if (!path) return null;
  const event = EVENT_PATH.exec(path);
  if (event?.[1]) return { kind: 'event', ref: event[1].toLowerCase(), href: path };
  const shared = PUBLIC_EVENT_PATH.exec(path);
  if (shared?.[1]) return { kind: 'event', ref: shared[1].toLowerCase(), href: path };
  const topic = TOPIC_PATH.exec(path);
  if (topic?.[1] && topic[2]) {
    return { kind: 'topic', roomId: topic[1], topicId: topic[2].toLowerCase(), href: path };
  }
  return null;
}

/**
 * The words of a post beside its link to the club's own event or topic, which is drawn as a
 * card: what somebody wrote when they posted an event on Home ("Who it is for, what to
 * bring…"), without the address the card stands for. Null when the link is all there is.
 */
export function wordsBesideClubLink(
  text: string | null | undefined,
  link: ClubLink,
): string | null {
  if (!text) return null;
  const words = text
    .replace(/https?:\/\/[^\s<>"]+/gi, (address) => {
      const found = toClubLink(address.replace(/[.,;:!?)\]]+$/, ''));
      return found?.kind === link.kind && found.href === link.href ? '' : address;
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return words === '' ? null : words;
}

/** The first link in the words that is the club's own event or topic. */
export function firstClubLink(text: string | null | undefined): ClubLink | null {
  if (!text) return null;
  for (const piece of findLinks(text)) {
    if (piece.kind !== 'link') continue;
    const found = toClubLink(piece.href);
    if (found) return found;
  }
  return null;
}

export interface ClubTopic {
  id: string;
  roomId: string;
  title: string;
  roomName: string | null;
  /** The opening post's words, plain, or null if it was removed. */
  opening: string | null;
  replyCount: number;
}

export type ClubTopicState =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'failed'; error: string }
  | { status: 'ready'; topic: ClubTopic };

interface TopicRow {
  id: string;
  room_id: string;
  title: string;
  reply_count: number | null;
  chat_rooms: { name: string | null } | null;
  opening: { body: string | null; removed_at: string | null }[] | null;
}

/** One topic, its room's name and its opening words. */
export function useClubTopic(topicId: string | null): ClubTopicState {
  const [state, setState] = useState<ClubTopicState>({ status: 'loading' });
  useEffect(() => {
    if (!topicId) return;
    const controller = new AbortController();
    setState({ status: 'loading' });
    void (async () => {
      try {
        const { data, error } = await getSupabase()
          .from('chat_topics')
          .select(
            'id, room_id, title, reply_count, chat_rooms(name), opening:chat_posts(body, removed_at)',
          )
          .eq('id', topicId)
          .order('created_at', { referencedTable: 'opening' })
          .order('id', { referencedTable: 'opening' })
          .limit(1, { referencedTable: 'opening' })
          .abortSignal(controller.signal)
          .maybeSingle();
        if (controller.signal.aborted) return;
        if (error) {
          setState({ status: 'failed', error: describeError(error, 'Could not read the topic.') });
          return;
        }
        const row = data as unknown as TopicRow | null;
        if (!row) {
          setState({ status: 'missing' });
          return;
        }
        const first = row.opening?.[0];
        const words = first && !first.removed_at && first.body ? markdownToPlain(first.body) : '';
        setState({
          status: 'ready',
          topic: {
            id: row.id,
            roomId: row.room_id,
            title: row.title,
            roomName: row.chat_rooms?.name ?? null,
            opening: words.trim() === '' ? null : words.trim(),
            replyCount: row.reply_count ?? 0,
          },
        });
      } catch (e) {
        if (controller.signal.aborted) return;
        setState({ status: 'failed', error: describeThrown(e, 'Could not read the topic.') });
      }
    })();
    return () => {
      controller.abort();
    };
  }, [topicId]);
  return state;
}

// ---------------------------------------------------------------------------
// Batched, module-cached lookups for ClubLinkCard
// ---------------------------------------------------------------------------
// Multiple cards on screen (a thread or Home) enqueue their lookups during the
// same tick and flush together in a single microtask: one short-link lookup,
// one `visible_events` query by ids, and one `event_rsvps` query for the member.
// Cached in memory until sign-out, calendar changes, or RSVP changes.

const shortLinkCache = new Map<string, string | null>();
const shortLinkInFlight = new Map<string, Promise<string | null>>();
const pendingShortLinks = new Map<
  string,
  { resolve: (id: string | null) => void; promise: Promise<string | null> }
>();
let shortLinkScheduled = false;

const eventCache = new Map<string, ClubEvent | null>();
const eventInFlight = new Map<string, Promise<ClubEvent | null>>();
const pendingEvents = new Map<
  string,
  { resolve: (event: ClubEvent | null) => void; promise: Promise<ClubEvent | null> }
>();
let eventScheduled = false;

const rsvpCache = new Map<string, RsvpStatus | null>();
const rsvpInFlight = new Map<string, Promise<RsvpStatus | null>>();
const pendingRsvps = new Map<
  string,
  Map<string, { resolve: (status: RsvpStatus | null) => void; promise: Promise<RsvpStatus | null> }>
>();
let rsvpScheduled = false;

let cacheGeneration = 0;
const refreshListeners = new Set<() => void>();

function notifyRefresh(): void {
  for (const listener of refreshListeners) listener();
}

/** Forget all cached event link lookups (sign-out, calendar change, tests). */
export function resetClubLinks(): void {
  cacheGeneration += 1;
  shortLinkCache.clear();
  shortLinkInFlight.clear();
  eventCache.clear();
  eventInFlight.clear();
  rsvpCache.clear();
  rsvpInFlight.clear();
  notifyRefresh();
}

function invalidateClubRsvps(): void {
  cacheGeneration += 1;
  eventCache.clear();
  eventInFlight.clear();
  rsvpCache.clear();
  rsvpInFlight.clear();
  notifyRefresh();
}

onForgetSharedReads(resetClubLinks);
onCalendarChanged(resetClubLinks);
onRsvpChanged(invalidateClubRsvps);

function flushShortLinks(): void {
  shortLinkScheduled = false;
  const batch = [...pendingShortLinks.entries()];
  pendingShortLinks.clear();
  if (batch.length === 0) return;
  const generation = cacheGeneration;
  const links = batch.map(([link]) => link);
  const supabase = getSupabase();
  const readFrom = (source: 'visible_events' | 'events') =>
    (source === 'events' ? supabase.from('events') : supabase.rpc('visible_events'))
      .select('id, short_link')
      .in('short_link', links) as PromiseLike<{
      data: { id: string; short_link: string | null }[] | null;
      error: Failure | null;
    }>;
  void (async () => {
    try {
      let answer = await readFrom('visible_events');
      if (answer.error?.code === 'PGRST202') answer = await readFrom('events');
      if (answer.error) {
        for (const [, waiter] of batch) waiter.resolve(null);
        return;
      }
      const found = new Map<string, string>();
      for (const row of answer.data ?? []) {
        if (row.short_link) found.set(row.short_link.toLowerCase(), row.id);
      }
      for (const [link, waiter] of batch) {
        const id = found.get(link) ?? null;
        if (generation === cacheGeneration) shortLinkCache.set(link, id);
        waiter.resolve(id);
      }
    } catch {
      for (const [, waiter] of batch) waiter.resolve(null);
    } finally {
      for (const [link, waiter] of batch) {
        if (shortLinkInFlight.get(link) === waiter.promise) shortLinkInFlight.delete(link);
      }
    }
  })();
}

function lookupShortLink(ref: string): Promise<string | null> {
  const key = ref.toLowerCase();
  if (shortLinkCache.has(key)) return Promise.resolve(shortLinkCache.get(key) ?? null);
  const running = shortLinkInFlight.get(key);
  if (running) return running;
  let resolve!: (id: string | null) => void;
  const promise = new Promise<string | null>((done) => {
    resolve = done;
  });
  shortLinkInFlight.set(key, promise);
  pendingShortLinks.set(key, { resolve, promise });
  if (!shortLinkScheduled) {
    shortLinkScheduled = true;
    queueMicrotask(flushShortLinks);
  }
  return promise;
}

function flushEvents(): void {
  eventScheduled = false;
  const batch = [...pendingEvents.entries()];
  pendingEvents.clear();
  if (batch.length === 0) return;
  const generation = cacheGeneration;
  const ids = batch.map(([id]) => id);
  void fetchEventsByIds(ids)
    .then((events) => {
      const byId = new Map(events.map((event) => [event.id, event]));
      for (const [id, waiter] of batch) {
        const found = byId.get(id) ?? null;
        if (generation === cacheGeneration) eventCache.set(id, found);
        waiter.resolve(found);
      }
    })
    .catch(() => {
      for (const [, waiter] of batch) waiter.resolve(null);
    })
    .finally(() => {
      for (const [id, waiter] of batch) {
        if (eventInFlight.get(id) === waiter.promise) eventInFlight.delete(id);
      }
    });
}

function lookupEvent(eventId: string): Promise<ClubEvent | null> {
  if (eventCache.has(eventId)) return Promise.resolve(eventCache.get(eventId) ?? null);
  const running = eventInFlight.get(eventId);
  if (running) return running;
  let resolve!: (event: ClubEvent | null) => void;
  const promise = new Promise<ClubEvent | null>((done) => {
    resolve = done;
  });
  eventInFlight.set(eventId, promise);
  pendingEvents.set(eventId, { resolve, promise });
  if (!eventScheduled) {
    eventScheduled = true;
    queueMicrotask(flushEvents);
  }
  return promise;
}

const rsvpKey = (memberId: string, eventId: string) => `${memberId}\n${eventId}`;

function flushRsvps(): void {
  rsvpScheduled = false;
  const groups = [...pendingRsvps.entries()];
  pendingRsvps.clear();
  const generation = cacheGeneration;
  for (const [memberId, group] of groups) {
    const batch = [...group.entries()];
    if (batch.length === 0) continue;
    const ids = batch.map(([eventId]) => eventId);
    void Promise.resolve(
      getSupabase()
        .from('event_rsvps')
        .select('event_id, status')
        .eq('member_id', memberId)
        .in('event_id', ids),
    )
      .then(({ data, error }) => {
        if (error) {
          for (const [, waiter] of batch) waiter.resolve(null);
          return;
        }
        const byEvent = new Map<string, RsvpStatus>();
        for (const row of data as { event_id: string; status: unknown }[]) {
          if (row.status === 'going' || row.status === 'interested') {
            byEvent.set(row.event_id, row.status);
          }
        }
        for (const [eventId, waiter] of batch) {
          const status = byEvent.get(eventId) ?? null;
          if (generation === cacheGeneration) rsvpCache.set(rsvpKey(memberId, eventId), status);
          waiter.resolve(status);
        }
      })
      .catch(() => {
        for (const [, waiter] of batch) waiter.resolve(null);
      })
      .finally(() => {
        for (const [eventId, waiter] of batch) {
          const key = rsvpKey(memberId, eventId);
          if (rsvpInFlight.get(key) === waiter.promise) rsvpInFlight.delete(key);
        }
      });
  }
}

function lookupRsvp(eventId: string, memberId: string): Promise<RsvpStatus | null> {
  const key = rsvpKey(memberId, eventId);
  if (rsvpCache.has(key)) return Promise.resolve(rsvpCache.get(key) ?? null);
  const running = rsvpInFlight.get(key);
  if (running) return running;
  let resolve!: (status: RsvpStatus | null) => void;
  const promise = new Promise<RsvpStatus | null>((done) => {
    resolve = done;
  });
  rsvpInFlight.set(key, promise);
  let group = pendingRsvps.get(memberId);
  if (!group) {
    group = new Map();
    pendingRsvps.set(memberId, group);
  }
  group.set(eventId, { resolve, promise });
  if (!rsvpScheduled) {
    rsvpScheduled = true;
    queueMicrotask(flushRsvps);
  }
  return promise;
}

/** The event's id from a link's id or short link; undefined while read, null if none. */
export function useEventIdOf(ref: string): string | null | undefined {
  const direct = IS_UUID.test(ref) ? ref : null;
  const key = ref.toLowerCase();
  const [version, setVersion] = useState(0);
  const [found, setFound] = useState<{ key: string; id: string | null } | null>(() =>
    !direct && shortLinkCache.has(key) ? { key, id: shortLinkCache.get(key) ?? null } : null,
  );
  useEffect(() => {
    if (direct) return;
    const bump = () => {
      setVersion((n) => n + 1);
    };
    refreshListeners.add(bump);
    return () => {
      refreshListeners.delete(bump);
    };
  }, [direct]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` re-reads after invalidation.
  useEffect(() => {
    if (direct) return;
    let cancelled = false;
    void lookupShortLink(key).then((id) => {
      if (!cancelled) setFound({ key, id });
    });
    return () => {
      cancelled = true;
    };
  }, [key, direct, version]);
  if (direct) return direct;
  return found?.key === key ? found.id : undefined;
}

/** One event for a ClubLinkCard, batched with other cards on screen and cached in memory. */
export function useClubEvent(eventId: string | null): ClubEvent | null | undefined {
  const [version, setVersion] = useState(0);
  const [found, setFound] = useState<{ id: string; event: ClubEvent | null } | null>(() =>
    eventId && eventCache.has(eventId)
      ? { id: eventId, event: eventCache.get(eventId) ?? null }
      : null,
  );
  useEffect(() => {
    const bump = () => {
      setVersion((n) => n + 1);
    };
    refreshListeners.add(bump);
    return () => {
      refreshListeners.delete(bump);
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` re-reads after calendar or RSVP changes.
  useEffect(() => {
    if (!eventId) return;
    let cancelled = false;
    void lookupEvent(eventId).then((event) => {
      if (!cancelled) setFound({ id: eventId, event });
    });
    return () => {
      cancelled = true;
    };
  }, [eventId, version]);
  if (!eventId) return null;
  return found?.id === eventId ? found.event : undefined;
}

/** The reader's own answer to one event, batched across cards and cached; undefined while read. */
export function useOwnRsvp(
  eventId: string | null,
  memberId: string | null,
): { status: RsvpStatus | null | undefined; set: (next: RsvpStatus | null) => void } {
  const key = eventId && memberId ? rsvpKey(memberId, eventId) : null;
  const [version, setVersion] = useState(0);
  const [found, setFound] = useState<{ key: string; status: RsvpStatus | null } | null>(() =>
    key && rsvpCache.has(key) ? { key, status: rsvpCache.get(key) ?? null } : null,
  );
  useEffect(() => {
    const bump = () => {
      setVersion((n) => n + 1);
    };
    refreshListeners.add(bump);
    return () => {
      refreshListeners.delete(bump);
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` re-reads after calendar or RSVP changes.
  useEffect(() => {
    if (!eventId || !memberId || !key) return;
    let cancelled = false;
    void lookupRsvp(eventId, memberId).then((status) => {
      if (!cancelled) setFound({ key, status });
    });
    return () => {
      cancelled = true;
    };
  }, [eventId, memberId, key, version]);

  const set = (next: RsvpStatus | null) => {
    if (!key) return;
    rsvpCache.set(key, next);
    setFound({ key, status: next });
  };
  if (!key) return { status: null, set };
  return { status: found?.key === key ? found.status : undefined, set };
}
