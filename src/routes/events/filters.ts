/**
 * Which events are in the list.
 *
 * Pure functions over plain data, the same shape as src/routes/peers/filters.ts,
 * so the rules can be tested without a database or a component.
 *
 * Date windows are applied in the server query and each result is paged.
 * The remaining filters narrow that complete window in memory so changing
 * chips stays instant. RSVP segments fetch their own past or upcoming range.
 */

import { isEventOver } from '@/lib/event-over';
import { matchesSearch } from '@/lib/search';
import {
  type ClubEvent,
  type DateWindow,
  DEFAULT_WITHIN_MILES,
  type EventFilters,
  type EventFormat,
  type EventsSegment,
  type EventTag,
  type Organization,
} from '@/types/domain';

/** What the viewer has already said about these events. */
export interface ViewerEventState {
  /** Event id -> the viewer's own RSVP. Absent means they have not said. */
  rsvps: Map<string, 'interested' | 'going'>;
  /** Events within `withinMiles` of home, or null when that is not known. */
  nearby?: ReadonlySet<string> | null;
  /** Organization id -> what kind it is, for Host org type. */
  hostTypes?: ReadonlyMap<string, string>;
}

export const NO_VIEWER_STATE: ViewerEventState = { rsvps: new Map() };

export interface DateRange {
  /** Inclusive lower bound, ISO. Absent for `past`, which has no lower bound. */
  from?: string;
  /** Inclusive upper bound, ISO. Absent for `any`, which has no upper bound. */
  to?: string;
}

/**
 * The range a window selects, or null for "no bound at all".
 *
 * The forward windows start at midnight *today* rather than at `now`, so an
 * event that started an hour ago is still in the list — somebody checking at
 * 2pm has not missed a thing that began at 1pm, and dropping it makes the list
 * appear to lose events as the day goes on. They end at the last instant of the
 * final day so an 8pm event on the boundary is inside.
 *
 * Both are rolling counts of days, so the window a member sees is the same size
 * whenever they open the app. An earlier version ran the longer one to the end
 * of the calendar month instead, which meant the default view held twenty days
 * of events on the 11th and one day on the 30th.
 *
 * `past` is the mirror image and ends the instant before today begins, so the
 * two never overlap and no event is in both.
 *
 * Local midnight, not UTC midnight: the boundary somebody means by "this week"
 * is the one where their own day rolls over.
 */
export function dateWindowRange(when: DateWindow, now: Date = new Date()): DateRange | null {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);

  // "Any time" means any time from today, not any time there has ever been. It
  // used to have no bound at either end, and because the browsing segments sort
  // ascending it opened on the oldest thing in the database — so the widest
  // view of the calendar led with events that had already happened. Looking
  // backwards is what `past` is for, and the two should not overlap.
  if (when === 'any') {
    return { from: startOfToday.toISOString() };
  }

  if (when === 'past') {
    return { to: new Date(startOfToday.getTime() - 1).toISOString() };
  }

  // Inclusive of today, so `next7` is today plus the six that follow.
  const days = when === 'next7' ? 6 : 29;
  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 23, 59, 59, 999);

  return { from: startOfToday.toISOString(), to: to.toISOString() };
}

/** Past events read newest first (nearest to today); every other window reads soonest first. */
export function ascendingByDate(when: DateWindow): boolean {
  return when !== 'past';
}

/** Whether an event is over: its end has passed, as on its public page (isEventOver). */
export function isPastEvent(event: ClubEvent, now: Date = new Date()): boolean {
  return isEventOver(event, now.getTime());
}

function inDateWindow(event: ClubEvent, when: DateWindow, now: Date): boolean {
  const range = dateWindowRange(when, now);
  if (!range) return true;
  if (range.from && event.startTime < range.from) return isUnderWay(event, now);
  if (range.to && event.startTime > range.to) return false;
  return when !== 'past' || !isUnderWay(event, now);
}

/** Longer than this it is a season or a course, which is not on every day in between. */
const LONGEST = 14 * 24 * 60 * 60 * 1000;

/** Began on an earlier day and still going, as a camp is on its second day. */
function isUnderWay(event: ClubEvent, now: Date): boolean {
  if (!event.endTime || isPastEvent(event, now)) return false;
  return Date.parse(event.endTime) - Date.parse(event.startTime) <= LONGEST;
}

/**
 * Whether an event counts as attendable without travelling.
 *
 * Hybrid counts. Somebody reaching for "Online" is asking "can I be at this
 * without getting there", and a hybrid event answers yes — excluding it would
 * hide the exact events that exist to be reachable both ways.
 */
export function isOnline(event: ClubEvent): boolean {
  return event.format === 'online' || event.format === 'hybrid';
}

/** Whether an event is tagged anywhere under Sport & recreation. */
export function isSport(event: ClubEvent): boolean {
  return event.tags.some((tag) => tag.categorySlug === 'sport');
}

/**
 * The segments that list the viewer's own answers rather than a slice of the
 * feed, and so answer the date question for themselves rather than from the
 * window.
 *
 * `going` and `interested` are what is ahead of you; `been-to` is what is
 * behind. All three ignore the window, for the same reason: a trip four months
 * out must not vanish because the window says "this week", and neither must
 * last spring's rugby practice.
 */
export function isRsvpSegment(segment: EventsSegment): boolean {
  return segment === 'going' || segment === 'interested' || segment === 'been-to';
}

function matchesSegment(
  event: ClubEvent,
  segment: EventsSegment,
  viewer: ViewerEventState,
  now: Date,
) {
  switch (segment) {
    case 'going':
      return viewer.rsvps.get(event.id) === 'going';
    case 'interested':
      return viewer.rsvps.get(event.id) === 'interested';
    // Said yes to, and it has happened. Only 'going': "interested" is a thing
    // somebody weighed up and did not commit to, and a list of those is not a
    // record of anything.
    case 'been-to':
      return viewer.rsvps.get(event.id) === 'going' && isPastEvent(event, now);
    case 'sport':
      return isSport(event);
    case 'online':
      return isOnline(event);
    // `orgs` is not a list of events at all — it swaps the body for the
    // organization directory — so it never reaches here. `upcoming` is the
    // unnarrowed list, which the date window alone decides.
    default:
      return true;
  }
}

/**
 * Every narrowing rule, in one pass.
 *
 * An empty list in any of `formats`, `tags`, `cities` or `organizations` means
 * "do not narrow by this", never "match nothing". Treating an empty selection
 * as excluding everything would hand somebody a blank list for the very natural
 * act of unticking the last box, with no hint that unticking one more would
 * bring it all back.
 */
/**
 * The header's search (the owner, 2026-11-01): every word somewhere in what is
 * written about the event or who hosts it, as the directory's search does.
 */
export function matchesEventSearch(
  event: ClubEvent,
  query: string,
  organizationName?: string,
): boolean {
  return matchesSearch(
    [
      event.title,
      event.detailSummary,
      event.description,
      event.location,
      event.city,
      event.hostName,
      organizationName,
      ...event.tags.map((tag) => tag.name),
    ],
    query,
  );
}

export function filterEvents(
  events: ClubEvent[],
  filters: EventFilters,
  segment: EventsSegment,
  viewer: ViewerEventState = NO_VIEWER_STATE,
  now: Date = new Date(),
): ClubEvent[] {
  const kept = events.filter((event) => {
    // The two RSVP segments deliberately ignore the date window. Somebody
    // checking what they have committed to, or what they were weighing up,
    // means all of it — and a list that silently dropped next month's trip
    // because the window says "this week" would be answering a question they
    // did not ask.
    if (!isRsvpSegment(segment) && !inDateWindow(event, filters.when, now)) return false;
    if (!matchesSegment(event, segment, viewer, now)) return false;
    // Every format is measured (the owner, 2026-10-27): an online event from
    // its host's city, and one with no known place is in `nearby` already
    // (events_within_miles). A member's own RSVPs are theirs wherever they are.
    if (
      filters.withinMiles !== null &&
      viewer.nearby &&
      !isRsvpSegment(segment) &&
      !viewer.nearby.has(event.id)
    ) {
      return false;
    }

    if (filters.formats.length > 0) {
      if (!event.format || !filters.formats.includes(event.format)) return false;
    }
    if (filters.cities.length > 0) {
      if (!event.city || !filters.cities.includes(event.city)) return false;
    }
    if (filters.organizations.length > 0) {
      if (!event.organizationId || !filters.organizations.includes(event.organizationId)) {
        return false;
      }
    }
    if (filters.hostTypes.length > 0) {
      const type = event.organizationId ? viewer.hostTypes?.get(event.organizationId) : undefined;
      if (!type || !filters.hostTypes.includes(type)) return false;
    }
    if (filters.tags.length > 0) {
      if (!event.tags.some((tag) => filters.tags.includes(tag.slug))) return false;
    }
    return true;
  });

  // "Been to" is the record, and reads newest first: what you did most recently
  // is what you are most likely looking for.
  if (segment === 'been-to') {
    return kept.sort((a, b) => b.startTime.localeCompare(a.startTime));
  }

  // "I'm going" and "Interested" are what is ahead, and nothing else. They
  // carried their past occurrences under a Past heading for a day, and the
  // heading was the tell: a list whose name is future tense should not need a
  // sign inside it explaining that half of it is not. That half is `been-to`
  // now, reached from Me.
  if (isRsvpSegment(segment)) {
    return kept
      .filter((event) => !isPastEvent(event, now))
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  }

  const ascending = ascendingByDate(filters.when);
  return kept.sort((a, b) =>
    ascending ? a.startTime.localeCompare(b.startTime) : b.startTime.localeCompare(a.startTime),
  );
}

/** How many narrowing choices are on, for the dot on the filter button. */
export function activeFilterCount(filters: EventFilters): number {
  return (
    filters.formats.length +
    filters.tags.length +
    filters.cities.length +
    filters.organizations.length +
    filters.hostTypes.length +
    // The window and the distance are filters too, but only when not the default.
    (filters.when === 'next30' ? 0 : 1) +
    (filters.withinMiles === DEFAULT_WITHIN_MILES ? 0 : 1)
  );
}

/** The tag on multi-day camps (jobs/event-ingest/classify.js). */
export const CAMP_TAG = 'camp';

export const onlyCamps = (filters: EventFilters): boolean =>
  filters.tags.length === 1 && filters.tags[0] === CAMP_TAG;

/**
 * Multi-day camps, or no longer. People plan months ahead and travel for one, so it looks past
 * the next 30 days and the miles from home, where there is hardly ever a camp.
 */
export function toggleCamps(filters: EventFilters): EventFilters {
  return onlyCamps(filters)
    ? { ...filters, tags: [], when: 'next30', withinMiles: DEFAULT_WITHIN_MILES }
    : { ...filters, tags: [CAMP_TAG], when: 'any', withinMiles: null };
}

/** Toggle a value in one of the list-shaped filters. */
export function toggleFilter<
  K extends 'formats' | 'tags' | 'cities' | 'organizations' | 'hostTypes',
>(filters: EventFilters, key: K, value: EventFilters[K][number]): EventFilters {
  const current = filters[key] as string[];
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
  return { ...filters, [key]: next };
}

/**
 * The cities present in a set of events, most common first.
 *
 * Frequency order rather than alphabetical, because the point of the list is to
 * narrow a feed: a city with one event in it is not what somebody is looking
 * for, and eleven of those above "San Jose" is a list nobody scrolls.
 */
export function citiesIn(events: ClubEvent[]): string[] {
  return byFrequency(events.flatMap((event) => (event.city ? [event.city] : [])));
}

/** The formats actually present, so the sheet never offers a chip that matches nothing. */
export function formatsIn(events: ClubEvent[]): EventFormat[] {
  const seen = new Set(events.flatMap((event) => (event.format ? [event.format] : [])));
  return (['in_person', 'online', 'hybrid'] as const).filter((format) => seen.has(format));
}

function byFrequency(values: string[]): string[] {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([value]) => value);
}

/**
 * The distinct tags present on a set of events, category order preserved.
 *
 * Drawn from the events rather than from the taxonomy table so the sheet never
 * offers a chip that matches nothing — see the sheet's own header. Within a
 * category the order is first-seen, which is the taxonomy's `display_order`
 * because the list arrives sorted by it.
 */
export function tagsIn(events: ClubEvent[]): EventTag[] {
  const seen = new Map<string, EventTag>();
  for (const event of events) {
    for (const tag of event.tags) {
      if (!seen.has(tag.slug)) seen.set(tag.slug, tag);
    }
  }
  return [...seen.values()].sort(
    (a, b) => a.categoryName.localeCompare(b.categoryName) || a.name.localeCompare(b.name),
  );
}

/** The organization ids hosting any of these events, for the "Hosted by" group. */
export function organizationIdsIn(events: ClubEvent[]): Set<string> {
  return new Set(events.flatMap((event) => (event.organizationId ? [event.organizationId] : [])));
}

/* ------------------------------------------------- the ones you follow */

/**
 * Which of these organizations the viewer follows.
 *
 * Given the organizations *hosting something in the current list*, not all 23 —
 * which is the whole point of taking them as an argument rather than reading
 * the directory. 18 of the 23 run nothing at all, so a "ones you follow" filter
 * built from the directory could select five bodies with no events between them
 * and show an empty list, which reads as a broken filter rather than as an
 * honest answer about a calendar.
 */
export function followedHostIds(
  organizations: Organization[],
  following: ReadonlySet<string>,
): string[] {
  return organizations.filter((o) => following.has(o.id)).map((o) => o.id);
}

/**
 * Whether the host filter is currently set to exactly these ids.
 *
 * Set equality rather than "contains", because the chip is a toggle and has to
 * know whether pressing it again should clear. An empty `ids` is never a match:
 * a viewer who follows nothing that is hosting is not "showing the ones they
 * follow", they have no filter on at all, and lighting the chip up would say
 * the list had been narrowed when it had not.
 */
export function selectsExactly(selected: readonly string[], ids: readonly string[]): boolean {
  if (ids.length === 0 || selected.length !== ids.length) return false;
  const chosen = new Set(selected);
  return ids.every((id) => chosen.has(id));
}
