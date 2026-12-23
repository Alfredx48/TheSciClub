import { describe, expect, it } from 'vitest';
import {
  activeFilterCount,
  dateWindowRange,
  filterEvents,
  followedHostIds,
  isOnline,
  isPastEvent,
  isSport,
  matchesEventSearch,
  selectsExactly,
  toggleFilter,
  type ViewerEventState,
} from '@/routes/events/filters';
import { makeEvent, makeTag } from '@/test/factory';
import { EMPTY_EVENT_FILTERS, type EventFilters, type Organization } from '@/types/domain';

function organization(id: string, name = id): Organization {
  return {
    id,
    shortCode: id.toUpperCase(),
    name,
    city: 'San Jose',
    description: '',
    tags: [],
    canInvite: false,
    logoPath: null,
  };
}

/** Mid-afternoon on Saturday 5 September 2026, local time. */
const NOW = new Date(2026, 8, 5, 14, 0, 0);

function viewer(partial: Partial<ViewerEventState> = {}): ViewerEventState {
  return { rsvps: new Map(), ...partial };
}

function withFilters(overrides: Partial<EventFilters> = {}): EventFilters {
  return { ...EMPTY_EVENT_FILTERS, ...overrides };
}

/** An ISO timestamp `days` from NOW, at noon local time. */
function daysFromNow(days: number): string {
  return new Date(2026, 8, 5 + days, 12, 0, 0).toISOString();
}

describe('dateWindowRange', () => {
  it('starts at midnight today, not at now', () => {
    // Otherwise an event that began an hour ago vanishes, and the list appears
    // to lose events as the afternoon goes on.
    const range = dateWindowRange('next7', NOW);
    expect(new Date(range?.from ?? '').getHours()).toBe(0);
    expect(new Date(range?.from ?? '').getDate()).toBe(5);
  });

  it('spans the same number of days whenever it is asked', () => {
    // The bug this replaced: the long window ran to the end of the calendar
    // month, so the default view held twenty days of events on the 11th and one
    // day on the 30th — while a full next month sat just outside it.
    const spanInDays = (when: 'next7' | 'next30', day: number) => {
      const now = new Date(2026, 8, day, 14, 0, 0);
      const range = dateWindowRange(when, now);
      const from = new Date(range?.from ?? '').getTime();
      const to = new Date(range?.to ?? '').getTime();
      return Math.round((to - from) / 86_400_000);
    };
    for (const day of [1, 11, 20, 28, 30]) {
      expect(spanInDays('next30', day)).toBe(30);
      expect(spanInDays('next7', day)).toBe(7);
    }
  });

  it('crosses a month boundary rather than stopping at it', () => {
    // Asked on 28 September, "next 30 days" reaches well into October.
    const range = dateWindowRange('next30', new Date(2026, 8, 28, 14, 0, 0));
    expect(new Date(range?.to ?? '').getMonth()).toBe(9);
  });

  it('crosses a year boundary too', () => {
    const range = dateWindowRange('next30', new Date(2026, 11, 20, 9, 0, 0));
    expect(new Date(range?.to ?? '').getFullYear()).toBe(2027);
  });

  it('bounds "any" at today, so the widest view does not open on last month', () => {
    // It used to be unbounded at both ends, and the browsing segments sort
    // ascending, so "Any time" led with the oldest row in the database.
    const range = dateWindowRange('any', NOW);
    expect(range?.to).toBeUndefined();
    expect(new Date(range?.from ?? '').getDate()).toBe(5);
    expect(new Date(range?.from ?? '').getHours()).toBe(0);
  });

  it('makes past and this-month disjoint', () => {
    const pastEnd = dateWindowRange('past', NOW)?.to ?? '';
    const monthStart = dateWindowRange('next30', NOW)?.from ?? '';
    expect(pastEnd).not.toBe('');
    expect(monthStart).not.toBe('');
    // Past ends strictly before the forward window opens, so no event is in both.
    expect(pastEnd.localeCompare(monthStart)).toBeLessThan(0);
  });
});

describe('matchesEventSearch', () => {
  const event = makeEvent({
    title: 'Wheelchair rugby',
    location: 'James Kenney Center',
    city: 'Berkeley',
    description: 'Weekly practice',
  });

  it('finds every word somewhere in what is written about it, in any case', () => {
    expect(matchesEventSearch(event, 'RUGBY berkeley')).toBe(true);
    expect(matchesEventSearch(event, 'kenney practice')).toBe(true);
    expect(matchesEventSearch(event, 'rugby oakland')).toBe(false);
  });

  it('finds it by who hosts it, and keeps everything for an empty search', () => {
    expect(matchesEventSearch(event, 'borp', 'BORP')).toBe(true);
    expect(matchesEventSearch(event, '   ')).toBe(true);
  });
});

describe('filterEvents', () => {
  it('keeps an event that started earlier today', () => {
    const earlier = makeEvent({ startTime: new Date(2026, 8, 5, 13, 0, 0).toISOString() });
    expect(
      filterEvents([earlier], withFilters({ when: 'next7' }), 'upcoming', viewer(), NOW),
    ).toHaveLength(1);
  });

  it('drops an event beyond the window', () => {
    const nextYear = makeEvent({ startTime: daysFromNow(400) });
    expect(
      filterEvents([nextYear], withFilters({ when: 'next30' }), 'upcoming', viewer(), NOW),
    ).toHaveLength(0);
  });

  it('keeps a camp in the list until its last day, and a months-long season out of it', () => {
    const camp = makeEvent({ id: 'camp', startTime: daysFromNow(-1), endTime: daysFromNow(3) });
    const season = makeEvent({
      id: 'season',
      startTime: daysFromNow(-9),
      endTime: daysFromNow(60),
    });
    const over = makeEvent({ id: 'over', startTime: daysFromNow(-4), endTime: daysFromNow(-1) });
    const shown = (when: 'next30' | 'past') =>
      filterEvents([camp, season, over], withFilters({ when }), 'upcoming', viewer(), NOW).map(
        ({ id }) => id,
      );
    expect(shown('next30')).toEqual(['camp']);
    expect(shown('past')).toEqual(['over', 'season']);
  });

  it('sorts soonest first', () => {
    const later = makeEvent({ id: 'later', startTime: daysFromNow(5) });
    const sooner = makeEvent({ id: 'sooner', startTime: daysFromNow(1) });
    const result = filterEvents([later, sooner], withFilters(), 'upcoming', viewer(), NOW);
    expect(result.map((e) => e.id)).toEqual(['sooner', 'later']);
  });

  it('sorts past events newest first', () => {
    const old = makeEvent({ id: 'old', startTime: daysFromNow(-40) });
    const recent = makeEvent({ id: 'recent', startTime: daysFromNow(-2) });
    const result = filterEvents(
      [old, recent],
      withFilters({ when: 'past' }),
      'upcoming',
      viewer(),
      NOW,
    );
    expect(result.map((e) => e.id)).toEqual(['recent', 'old']);
  });

  describe('empty selections mean "do not narrow", never "match nothing"', () => {
    const events = [makeEvent({ city: 'San Jose' }), makeEvent({ city: 'Santa Cruz' })];

    it('keeps everything when no city is ticked', () => {
      expect(
        filterEvents(events, withFilters({ cities: [] }), 'upcoming', viewer(), NOW),
      ).toHaveLength(2);
    });

    it('narrows when one is', () => {
      const result = filterEvents(
        events,
        withFilters({ cities: ['San Jose'] }),
        'upcoming',
        viewer(),
        NOW,
      );
      expect(result.map((e) => e.city)).toEqual(['San Jose']);
    });

    it('ORs several rather than ANDing them', () => {
      const result = filterEvents(
        events,
        withFilters({ cities: ['San Jose', 'Santa Cruz'] }),
        'upcoming',
        viewer(),
        NOW,
      );
      expect(result).toHaveLength(2);
    });
  });

  it('matches an event carrying any one of the selected tags', () => {
    const rugby = makeEvent({ tags: [makeTag('wheelchair-rugby')] });
    const coffee = makeEvent({ tags: [makeTag('peer-support', 'support')] });
    const result = filterEvents(
      [rugby, coffee],
      withFilters({ tags: ['wheelchair-rugby', 'travel'] }),
      'upcoming',
      viewer(),
      NOW,
    );
    expect(result).toEqual([rugby]);
  });

  describe('segments', () => {
    it('"going" shows only what the viewer said they are going to', () => {
      const going = makeEvent({ id: 'a', startTime: daysFromNow(1) });
      const interested = makeEvent({ id: 'b' });
      const state = viewer({
        rsvps: new Map([
          ['a', 'going' as const],
          ['b', 'interested' as const],
        ]),
      });
      const result = filterEvents([going, interested], withFilters(), 'going', state, NOW);
      expect(result.map((e) => e.id)).toEqual(['a']);
    });

    it('"going" ignores the date window', () => {
      // Somebody checking what they have committed to means all of it. A trip
      // four months out must not vanish because the window says "this week".
      const faraway = makeEvent({ id: 'trip', startTime: daysFromNow(120) });
      const state = viewer({ rsvps: new Map([['trip', 'going' as const]]) });
      expect(
        filterEvents([faraway], withFilters({ when: 'next7' }), 'going', state, NOW),
      ).toHaveLength(1);
    });

    it('"going" is what is ahead, and nothing else', () => {
      // It carried its past occurrences under a Past heading for a day. The
      // heading was the tell: a list whose name is future tense should not need
      // a sign inside it saying half of it is not.
      const lastWeek = makeEvent({ id: 'last-week', startTime: daysFromNow(-7) });
      const tomorrow = makeEvent({ id: 'tomorrow', startTime: daysFromNow(1) });
      const nextMonth = makeEvent({ id: 'next-month', startTime: daysFromNow(30) });
      const state = viewer({
        rsvps: new Map([
          ['last-week', 'going' as const],
          ['tomorrow', 'going' as const],
          ['next-month', 'going' as const],
        ]),
      });

      const result = filterEvents(
        [lastWeek, tomorrow, nextMonth],
        withFilters(),
        'going',
        state,
        NOW,
      );
      expect(result.map((e) => e.id)).toEqual(['tomorrow', 'next-month']);
    });

    it('"interested" drops what is over too, and still ignores the window', () => {
      const yesterday = makeEvent({ id: 'yesterday', startTime: daysFromNow(-1) });
      const faraway = makeEvent({ id: 'faraway', startTime: daysFromNow(120) });
      const state = viewer({
        rsvps: new Map([
          ['yesterday', 'interested' as const],
          ['faraway', 'interested' as const],
        ]),
      });

      const result = filterEvents(
        [yesterday, faraway],
        withFilters({ when: 'next7' }),
        'interested',
        state,
        NOW,
      );
      expect(result.map((e) => e.id)).toEqual(['faraway']);
    });

    it('"been-to" is the mirror: what you said yes to and has happened', () => {
      const lastMonth = makeEvent({ id: 'last-month', startTime: daysFromNow(-30) });
      const lastWeek = makeEvent({ id: 'last-week', startTime: daysFromNow(-7) });
      const tomorrow = makeEvent({ id: 'tomorrow', startTime: daysFromNow(1) });
      const state = viewer({
        rsvps: new Map([
          ['last-month', 'going' as const],
          ['last-week', 'going' as const],
          ['tomorrow', 'going' as const],
        ]),
      });

      const result = filterEvents(
        [lastMonth, lastWeek, tomorrow],
        withFilters(),
        'been-to',
        state,
        NOW,
      );
      // Newest first: what you did most recently is what you are looking for.
      expect(result.map((e) => e.id)).toEqual(['last-week', 'last-month']);
    });

    it('"been-to" leaves out what you only marked interested', () => {
      // Something weighed up and not committed to is not a record of anything.
      const wentTo = makeEvent({ id: 'went', startTime: daysFromNow(-3) });
      const considered = makeEvent({ id: 'considered', startTime: daysFromNow(-3) });
      const state = viewer({
        rsvps: new Map([
          ['went', 'going' as const],
          ['considered', 'interested' as const],
        ]),
      });
      const result = filterEvents([wentTo, considered], withFilters(), 'been-to', state, NOW);
      expect(result.map((e) => e.id)).toEqual(['went']);
    });

    it('"sport" takes the whole category, not one tag', () => {
      const rugby = makeEvent({ tags: [makeTag('wheelchair-rugby', 'sport')] });
      const kayak = makeEvent({ tags: [makeTag('kayaking', 'sport')] });
      const coffee = makeEvent({ tags: [makeTag('peer-support', 'support')] });
      expect(
        filterEvents([rugby, kayak, coffee], withFilters(), 'sport', viewer(), NOW),
      ).toHaveLength(2);
    });

    it('"online" includes hybrid', () => {
      // "Online" asks "can I be at this without getting there". Hybrid says yes.
      const online = makeEvent({ format: 'online' });
      const hybrid = makeEvent({ format: 'hybrid' });
      const inPerson = makeEvent({ format: 'in_person' });
      expect(
        filterEvents([online, hybrid, inPerson], withFilters(), 'online', viewer(), NOW),
      ).toHaveLength(2);
    });
  });

  it('excludes an event of unknown format when a format is selected', () => {
    // Null is "we could not tell", which is not a claim that it is in person.
    const unknown = makeEvent({ format: null });
    expect(
      filterEvents([unknown], withFilters({ formats: ['in_person'] }), 'upcoming', viewer(), NOW),
    ).toHaveLength(0);
  });
});

// The owner, 2026-10-31: within 50 miles of home unless widened.
describe('distance from home', () => {
  const near = makeEvent({ id: 'near', startTime: daysFromNow(1), format: 'in_person' });
  const far = makeEvent({ id: 'far', startTime: daysFromNow(2), format: 'in_person' });
  const online = makeEvent({ id: 'online', startTime: daysFromNow(3), format: 'online' });
  const nearby = new Set(['near']);
  const ids = (events: { id: string }[]) => events.map((e) => e.id);

  it('keeps what is in range', () => {
    expect(
      ids(filterEvents([near, far, online], withFilters(), 'upcoming', viewer({ nearby }), NOW)),
    ).toEqual(['near']);
  });

  // The owner, 2026-10-27: measured from the host's city by events_within_miles,
  // which also answers one with no known place at any distance.
  it('measures online and hybrid events like the rest', () => {
    const hybrid = makeEvent({ id: 'hybrid', startTime: daysFromNow(4), format: 'hybrid' });
    expect(
      ids(
        filterEvents(
          [near, far, online, hybrid],
          withFilters(),
          'upcoming',
          viewer({ nearby: new Set(['near', 'online']) }),
          NOW,
        ),
      ),
    ).toEqual(['near', 'online']);
  });

  it('keeps every distance when none is asked, or when home is not known', () => {
    const all = ['near', 'far', 'online'];
    const events = [near, far, online];
    expect(
      ids(
        filterEvents(
          events,
          withFilters({ withinMiles: null }),
          'upcoming',
          viewer({ nearby }),
          NOW,
        ),
      ),
    ).toEqual(all);
    expect(
      ids(filterEvents(events, withFilters(), 'upcoming', viewer({ nearby: null }), NOW)),
    ).toEqual(all);
  });

  it("leaves a member's own RSVPs alone", () => {
    const rsvps = new Map([['far', 'going' as const]]);
    expect(
      ids(filterEvents([near, far], withFilters(), 'going', viewer({ rsvps, nearby }), NOW)),
    ).toEqual(['far']);
  });

  it('counts as a filter only when moved from 50 miles', () => {
    expect(activeFilterCount(withFilters({ withinMiles: 50 }))).toBe(0);
    expect(activeFilterCount(withFilters({ withinMiles: 20 }))).toBe(1);
    expect(activeFilterCount(withFilters({ withinMiles: null }))).toBe(1);
  });
});

describe('isOnline / isSport', () => {
  it('treat hybrid as online', () => {
    expect(isOnline(makeEvent({ format: 'hybrid' }))).toBe(true);
  });
  it('do not treat a support group as sport', () => {
    expect(isSport(makeEvent({ tags: [makeTag('peer-support', 'support')] }))).toBe(false);
  });
});

describe('activeFilterCount', () => {
  it('is zero for the defaults', () => {
    expect(activeFilterCount(EMPTY_EVENT_FILTERS)).toBe(0);
  });

  it('counts a non-default window as one', () => {
    expect(activeFilterCount(withFilters({ when: 'next7' }))).toBe(1);
  });

  it('counts each selected value', () => {
    expect(
      activeFilterCount(withFilters({ cities: ['San Jose'], tags: ['travel', 'kayaking'] })),
    ).toBe(3);
  });
});

describe('toggleFilter', () => {
  it('adds then removes', () => {
    const once = toggleFilter(EMPTY_EVENT_FILTERS, 'cities', 'San Jose');
    expect(once.cities).toEqual(['San Jose']);
    expect(toggleFilter(once, 'cities', 'San Jose').cities).toEqual([]);
  });

  it('does not mutate its input', () => {
    const before = withFilters({ cities: ['San Jose'] });
    toggleFilter(before, 'cities', 'Santa Cruz');
    expect(before.cities).toEqual(['San Jose']);
  });
});

describe('the interested segment', () => {
  const said = viewer({
    rsvps: new Map<string, 'interested' | 'going'>([
      ['a', 'interested'],
      ['b', 'going'],
    ]),
  });

  it('lists what the viewer marked interested, and nothing else', () => {
    // Dated ahead of NOW on purpose: the factory's default start time is in the
    // past now, and "Interested" is upcoming-only.
    const events = [
      makeEvent({ id: 'a', startTime: daysFromNow(3) }),
      makeEvent({ id: 'b', startTime: daysFromNow(3) }),
      makeEvent({ id: 'c', startTime: daysFromNow(3) }),
    ];
    expect(
      filterEvents(events, EMPTY_EVENT_FILTERS, 'interested', said, NOW).map((e) => e.id),
    ).toEqual(['a']);
  });

  it('ignores the date window, like "I am going" does', () => {
    // Somebody checking what they were weighing up means all of it. A list
    // that dropped next month's trip because the window says "this week" is
    // answering a question they did not ask.
    const now = new Date('2026-09-11T12:00:00Z');
    const nextYear = makeEvent({ id: 'a', startTime: '2027-09-11T17:00:00Z' });
    expect(
      filterEvents([nextYear], { ...EMPTY_EVENT_FILTERS, when: 'next7' }, 'interested', said, now),
    ).toHaveLength(1);
  });
});

describe('isPastEvent', () => {
  // As the event's public page (the owner, 2026-11-03): over once its end has
  // passed, or its start when it has none.
  const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();

  it('counts an event that ended earlier today as past', () => {
    const event = makeEvent({ startTime: at(-3), endTime: at(-1) });
    expect(isPastEvent(event, NOW)).toBe(true);
  });

  it('counts an event still running as not past', () => {
    expect(isPastEvent(makeEvent({ startTime: at(-1), endTime: at(1) }), NOW)).toBe(false);
  });

  it('counts an event running since yesterday as not past', () => {
    expect(isPastEvent(makeEvent({ startTime: at(-30), endTime: at(2) }), NOW)).toBe(false);
  });

  it('counts an event with no end as past once it has started', () => {
    expect(isPastEvent(makeEvent({ startTime: at(-1), endTime: null }), NOW)).toBe(true);
    expect(isPastEvent(makeEvent({ startTime: at(1), endTime: null }), NOW)).toBe(false);
  });

  it('counts yesterday as past and tomorrow as not', () => {
    expect(isPastEvent(makeEvent({ startTime: daysFromNow(-1) }), NOW)).toBe(true);
    expect(isPastEvent(makeEvent({ startTime: daysFromNow(1) }), NOW)).toBe(false);
  });
});

describe('the organizations you follow', () => {
  const hosting = [organization('ncs', 'NorCal SCI'), organization('arh', 'Adaptive Rec Hub')];

  it('keeps only the ones that are hosting something here', () => {
    // The argument is the organizations hosting in the current list, not the
    // directory. 18 of the 23 run nothing, so a chip built from the directory
    // could select five bodies with no events between them and show an empty
    // list — which reads as a broken filter rather than an honest answer.
    const following = new Set(['ncs', 'reeve', 'high-fives']);
    expect(followedHostIds(hosting, following)).toEqual(['ncs']);
  });

  it('is empty when none of what they follow is hosting', () => {
    expect(followedHostIds(hosting, new Set(['reeve']))).toEqual([]);
  });

  it('is empty when they follow nothing', () => {
    expect(followedHostIds(hosting, new Set())).toEqual([]);
  });
});

describe('whether the host filter is set to exactly a given set', () => {
  it('matches the same ids in a different order', () => {
    expect(selectsExactly(['b', 'a'], ['a', 'b'])).toBe(true);
  });

  it('does not match a superset or a subset', () => {
    expect(selectsExactly(['a', 'b', 'c'], ['a', 'b'])).toBe(false);
    expect(selectsExactly(['a'], ['a', 'b'])).toBe(false);
  });

  // The chip lighting up would say the list had been narrowed when it has not,
  // and pressing it would then clear a filter that was never applied.
  it('never matches an empty set, even against an empty selection', () => {
    expect(selectsExactly([], [])).toBe(false);
  });
});
