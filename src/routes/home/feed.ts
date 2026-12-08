import type { FeedItem, HomeSegment, HomeTopic } from '@/lib/home/types';
import { isPastEvent } from '@/routes/events/filters';
import { groupBySeries } from '@/routes/events/series-groups';
import { rankMembers } from '@/routes/peers/ranking';
import type { BrowseMember, ClubEvent } from '@/types/domain';

/**
 * What goes on Home, and in what order. All pure.
 *
 * The screen only draws what these return, so the mix is tested here and not
 * by rendering: a screen test that asserts an order is really a test of
 * `buildFeed`, and a slower one.
 */

/** How far ahead an event can be and still be worth putting in front of somebody. */
export const EVENT_HORIZON_DAYS = 30;

/**
 * Home's events stay within this many miles unless Filter says otherwise (the
 * owner, 2026-11-17): an archery day in Georgia is no suggestion for San Diego.
 */
export const HOME_EVENT_MILES = 100;

/** How many of the best-ranked members the day's suggestions rotate through. */
const PEOPLE_POOL = 12;

/** How many of each kind the Everything list mixes in, at most. */
const MIX_EVENTS = 4;
const MIX_PEOPLE = 3;
/** Topics before the first extra (the owner, 2026-11-18: two spots further down than it was). */
const FIRST_EXTRA_AFTER = 4;

/** And how many a single-kind pill lists. */
const SEGMENT_TOPICS = 40;
const SEGMENT_EVENTS = 8;
export const SEGMENT_PEOPLE = 6;

/**
 * Upcoming events in the next thirty days, one card per series: the closest
 * first when `milesAway` knows them (the owner, 2026-11-17), then soonest.
 *
 * One per series because NorCal SCI's calendar is mostly the same fifteen
 * things weekly. Four Friday swims in a row would push everything else off
 * the list. The lead is the next date, which is the one worth deciding about.
 *
 * `nearby` is the events within Events' default distance of home
 * (2026-10-21); null when that is not known, which narrows nothing. Online
 * events are measured from their host's city, as on Events.
 */
export function pickEvents(
  events: readonly ClubEvent[],
  now: Date = new Date(),
  nearby: ReadonlySet<string> | null = null,
  milesAway: ReadonlyMap<string, number> = new Map(),
): ClubEvent[] {
  // Not known (no place, or the member has none): after the ones that are.
  const away = (event: ClubEvent) => milesAway.get(event.id) ?? Number.POSITIVE_INFINITY;
  const horizon = now.getTime() + EVENT_HORIZON_DAYS * 86_400_000;
  const upcoming = events
    .filter((event) => !isPastEvent(event, now) && Date.parse(event.startTime) <= horizon)
    .filter((event) => !nearby || nearby.has(event.id))
    .sort(
      (a, b) =>
        away(a) - away(b) || a.startTime.localeCompare(b.startTime) || a.id.localeCompare(b.id),
    );
  // A calendar's weekly sail is often separate events with no series: one card
  // for it too, or closest-first fills Home with the same thing.
  const seen = new Set<string>();
  return groupBySeries(upcoming)
    .map((group) => group.lead)
    .filter((event) => {
      const same =
        event.seriesId ??
        (event.organizationId
          ? `${event.organizationId}|${event.title.trim().toLowerCase()}`
          : null);
      if (same === null) return true;
      if (seen.has(same)) return false;
      seen.add(same);
      return true;
    });
}

/** Days since 1970 on the viewer's own calendar, so the day turns at their midnight. */
function dayNumber(today: Date): number {
  return Math.floor(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()) / 86_400_000);
}

/**
 * Members worth meeting today.
 *
 * - Mentors only (the owner, 2026-11-18): they have filled out their profiles,
 *   so the card has something to say about them.
 * - Nobody the viewer already talks to directly: a suggestion to meet
 *   somebody you are already messaging is noise.
 * - Not the club's own account, which is not a person.
 * - Ranked by `rankMembers`, the Peers deck's own order, with the viewer's
 *   own `browse_members` row as the viewer. A viewer hidden from Peers has no
 *   row there, so they get mentors first, then the newest members.
 * - The day picks where to start in the top twelve. The suggestions change
 *   from one day to the next and never within one, so Home does not reshuffle
 *   under somebody who comes back to it after lunch.
 *
 * Seeded directory members are included, the same as on the Peers deck.
 */
export function suggestPeople(
  members: readonly BrowseMember[],
  viewerId: string | null,
  talkedTo: ReadonlySet<string>,
  today: Date = new Date(),
  count: number = MIX_PEOPLE,
): BrowseMember[] {
  const candidates = (
    viewerId ? members.filter((member) => member.id !== viewerId) : [...members]
  ).filter((member) => member.type === 'mentor' && !member.isAdmin && !talkedTo.has(member.id));
  const viewer = members.find((member) => member.id === viewerId) ?? null;
  const ranked = viewer
    ? rankMembers(candidates, viewer)
    : [...candidates].sort(
        (a, b) =>
          Number(b.type === 'mentor') - Number(a.type === 'mentor') ||
          b.createdAt.localeCompare(a.createdAt) ||
          a.id.localeCompare(b.id),
      );

  const pool = ranked.slice(0, PEOPLE_POOL);
  if (pool.length <= count) return pool;
  const start = dayNumber(today) % pool.length;
  return Array.from({ length: count }, (_, index) => pool[(start + index) % pool.length]).filter(
    (member): member is BrowseMember => member !== undefined,
  );
}

function topicItem(topic: HomeTopic): FeedItem {
  return topic.photo
    ? { kind: 'photo', key: `topic:${topic.id}`, topic }
    : { kind: 'topic', key: `topic:${topic.id}`, topic };
}

const eventItem = (event: ClubEvent): FeedItem => ({
  kind: 'event',
  key: `event:${event.id}`,
  event,
});

const personItem = (member: BrowseMember): FeedItem => ({
  kind: 'person',
  key: `person:${member.id}`,
  member,
});

export interface FeedSources {
  /** Newest activity first, as `toHomeTopics` returns them. */
  topics: readonly HomeTopic[];
  /** As `pickEvents` returns them. */
  events: readonly ClubEvent[];
  /** As `suggestPeople` returns them. */
  people: readonly BrowseMember[];
}

/**
 * The mix for Everything.
 *
 * Topics and photographs together, in the reader's order, because they are
 * what members wrote. After the fourth, then every second one, one extra: an
 * event, then a person, then an event, alternating until both run out, at most four events
 * and three people. Extras left when the topics run out go at the end, so a
 * quiet week still lists what is on and who to meet. With no topics at all
 * the list is the extras alone.
 */
export function buildFeed({ topics, events, people }: FeedSources): FeedItem[] {
  const eventsLeft = events.slice(0, MIX_EVENTS).map(eventItem);
  const peopleLeft = people.slice(0, MIX_PEOPLE).map(personItem);
  let nextIsEvent = true;
  const nextExtra = (): FeedItem | undefined => {
    const first = nextIsEvent ? eventsLeft : peopleLeft;
    const second = nextIsEvent ? peopleLeft : eventsLeft;
    nextIsEvent = !nextIsEvent;
    return first.shift() ?? second.shift();
  };

  const feed: FeedItem[] = [];
  topics.forEach((topic, index) => {
    feed.push(topicItem(topic));
    if (index >= FIRST_EXTRA_AFTER - 1 && (index - FIRST_EXTRA_AFTER + 1) % 2 === 0) {
      const extra = nextExtra();
      if (extra) feed.push(extra);
    }
  });
  for (let extra = nextExtra(); extra; extra = nextExtra()) feed.push(extra);

  // No item twice, whatever the sources handed over.
  const seen = new Set<string>();
  return feed.filter((item) => {
    if (seen.has(item.key)) return false;
    seen.add(item.key);
    return true;
  });
}

/** What each pill lists. */
export function inSegment(segment: HomeSegment, sources: FeedSources): FeedItem[] {
  switch (segment) {
    case 'everything':
      return buildFeed(sources);
    case 'questions':
      // With or without a photograph: a question with one is still a question.
      return sources.topics
        .filter((topic) => topic.isQuestion)
        .slice(0, SEGMENT_TOPICS)
        .map(topicItem);
    case 'topics':
      return sources.topics
        .filter((topic) => !topic.photo)
        .slice(0, SEGMENT_TOPICS)
        .map(topicItem);
    case 'photos':
      return sources.topics.filter((topic) => topic.photo).map(topicItem);
    case 'events':
      return sources.events.slice(0, SEGMENT_EVENTS).map(eventItem);
    case 'people':
      return sources.people.slice(0, SEGMENT_PEOPLE).map(personItem);
  }
}
