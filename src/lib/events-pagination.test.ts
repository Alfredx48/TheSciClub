import { act, renderHook, waitFor } from '@testing-library/react';
import { Activity, createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchEventsAndOwnRsvps,
  setRsvp,
  useAttendeesByEvent,
  useEvents,
  useViewerEvents,
} from '@/lib/events';
import { keptReadsStale } from '@/lib/kept-reads';
import { calendarChanged } from '@/lib/shared-reads';
import { pagedDatabase } from '@/test/paged-database';

const state = vi.hoisted(() => {
  const counted = {
    tables: {} as Record<string, Record<string, unknown>[]>,
    made: [] as { requests: unknown[] }[],
    /** Every table read, with the columns asked for. */
    selects: [] as [string, string][],
  };
  return { ...counted, requests: () => counted.made.reduce((n, db) => n + db.requests.length, 0) };
});
vi.mock('@/lib/supabase', () => ({
  getSupabase: () => {
    const db = pagedDatabase(state.tables);
    state.made.push(db);
    const from = db.from;
    return {
      ...db,
      rpc: (name: string) => {
        if (name !== 'visible_events') throw new Error(name);
        return from('events');
      },
      from: (table: string) => {
        if (table === 'event_rsvps') {
          const ok = Promise.resolve({ error: null });
          const del = { eq: () => del, then: ok.then.bind(ok) };
          return {
            select: () =>
              state.tables.event_rsvps
                ? { data: state.tables.event_rsvps, error: null }
                : { data: null, error: { message: 'unavailable' } },
            upsert: () => ok,
            delete: () => del,
          };
        }
        const query = from(table);
        const select = query.select;
        query.select = (...args: unknown[]) => {
          state.selects.push([table, String(args[0])]);
          return select();
        };
        return query;
      },
    };
  },
}));

beforeEach(() => {
  // Six tags and a tally on every event, embedded as the read asks for them.
  const events = Array.from({ length: 2005 }, (_, index) => ({
    id: `event-${String(index).padStart(4, '0')}`,
    title: `Event ${index}`,
    description: '',
    start_time: index < 1000 ? '2020-01-01T00:00:00Z' : '2027-01-01T00:00:00Z',
    feed_id: null,
    event_tags: Array.from({ length: 6 }, (_, tag) => ({ tag_id: `tag-${tag}` })),
    event_rsvp_counts: [{ going_count: 2, interested_count: 3 }],
  }));
  state.tables = {
    events,
    tags: [
      ...Array.from({ length: 6 }, (_, tag) => ({
        id: `tag-${tag}`,
        name: `Tag ${tag}`,
        slug: `tag-${tag}`,
        parent_id: 'parent',
      })),
      { id: 'parent', name: 'Sport', slug: 'sport', parent_id: null },
    ],
    data_feeds: [],
  };
});

describe('large calendars', () => {
  it('matches each event answer to the account that requested the cards', async () => {
    const rows = state.tables.events;
    if (!rows?.[0] || !rows[1]) throw new Error('Expected two fixtures');
    rows[0].event_rsvps = [{ member_id: 'other', status: 'going' }];
    rows[1].event_rsvps = [{ member_id: 'me', status: 'interested' }];
    const { events, rsvps } = await fetchEventsAndOwnRsvps(['event-0000', 'event-0001'], [], 'me');
    expect(events).toHaveLength(2);
    expect([...rsvps]).toEqual([['event-0001', 'interested']]);
  });

  it('includes upcoming events beyond 1000 old rows, with complete tags and counts', async () => {
    const { result } = renderHook(() => useEvents({ from: '2026-10-08T00:00:00Z' }));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.error).toBeNull();
    expect(result.current.events).toHaveLength(1005);
    const latest = result.current.events.at(-1);
    expect(latest?.id).toBe('event-2004');
    expect(latest?.tags).toHaveLength(6);
    expect(latest?.goingCount).toBe(2);
  });
  it('reads the tags and tallies with the events, not after them', async () => {
    state.selects.length = 0;
    const { result } = renderHook(() => useEvents({ from: '2026-10-08T00:00:00Z' }));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    const tables = state.selects.map(([table]) => table);
    expect(tables).not.toContain('event_tags');
    expect(tables).not.toContain('event_rsvp_counts');
    const columns = state.selects.find(([table]) => table === 'events')?.[1] ?? '';
    expect(columns).toContain('event_tags(tag_id)');
    expect(columns).toContain('event_rsvp_counts(going_count, interested_count)');
  });
  it('reads a detail by ID even when it is beyond the first API page', async () => {
    const { result } = renderHook(() => useEvents({ id: 'event-2004' }));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.events.map((event) => event.id)).toEqual(['event-2004']);
  });
  it('paginates history instead of silently dropping dates', async () => {
    const { result } = renderHook(() => useEvents({ to: '2026-10-08T00:00:00Z' }));
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.events).toHaveLength(1000);
  });
});

describe('a kept tab showing again', () => {
  // Hidden and shown, as KeptTabs does: the reads run again, and every render
  // in between still has what was drawn.
  async function hideAndShow<T>(hook: () => T, loading: (value: T) => boolean) {
    const tab = { mode: 'visible' as 'visible' | 'hidden' };
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(Activity, { mode: tab.mode, children });
    const seen: boolean[] = [];
    const { result, rerender } = renderHook(
      () => {
        const value = hook();
        seen.push(loading(value));
        return value;
      },
      { wrapper },
    );
    await waitFor(() => {
      expect(loading(result.current)).toBe(false);
    });
    const before = state.requests();
    seen.length = 0;
    tab.mode = 'hidden';
    rerender();
    // Another screen was open meanwhile (or a calendar write invalidated the 10-min event cache).
    keptReadsStale();
    calendarChanged();
    tab.mode = 'visible';
    rerender();
    await waitFor(() => {
      expect(state.requests()).toBeGreaterThan(before);
    });
    await act(async () => {
      await Promise.resolve();
    });
    return { seen, result };
  }

  it('keeps the events drawn while they are read again', async () => {
    const { seen, result } = await hideAndShow(
      () => useEvents({ from: '2026-10-08T00:00:00Z' }),
      (value) => value.loading,
    );
    expect(seen).not.toContain(true);
    expect(result.current.events).toHaveLength(1005);
  });

  it('reads the same event again after an empty selection cleared the form', async () => {
    const { result, rerender } = renderHook(
      (editing: boolean) => useEvents(editing ? { id: 'event-0000' } : { ids: [] }),
      { initialProps: true },
    );
    await waitFor(() => {
      expect(result.current.events[0]?.id).toBe('event-0000');
    });
    const reads = state.requests();
    rerender(false);
    expect(result.current.events).toEqual([]);
    expect(state.requests()).toBe(reads);
    rerender(true);
    await waitFor(() => {
      expect(result.current.events[0]?.id).toBe('event-0000');
    });
  });

  it('keeps the faces drawn while they are read again', async () => {
    state.tables = {
      ...state.tables,
      event_attendees: [{ event_id: 'event-2004', member_id: 'm1', display_name: 'Ana' }],
    };
    const { seen, result } = await hideAndShow(
      () => useAttendeesByEvent(['event-2004']),
      (value) => value.loading,
    );
    expect(seen).not.toContain(true);
    expect(result.current.byEvent.get('event-2004')).toHaveLength(1);
  });

  it('reuses cached event lists within 10 minutes across tab switches without re-reading', async () => {
    const tab = { mode: 'visible' as 'visible' | 'hidden' };
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(Activity, { mode: tab.mode, children });
    const { result, rerender } = renderHook(() => useEvents({ from: '2026-10-08T00:00:00Z' }), {
      wrapper,
    });
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    const before = state.requests();

    tab.mode = 'hidden';
    rerender();
    keptReadsStale();
    tab.mode = 'visible';
    rerender();
    await act(async () => {
      await Promise.resolve();
    });
    expect(state.requests()).toBe(before);
    expect(result.current.events).toHaveLength(1005);
  });

  it('keeps saved and previously loaded answers when the refresh fails', async () => {
    state.tables.event_rsvps = [{ event_id: 'one', status: 'going' }];
    const { result } = renderHook(() => useViewerEvents('me'));
    await waitFor(() => {
      expect(result.current.rsvps.get('one')).toBe('going');
    });
    delete state.tables.event_rsvps;
    await act(async () => {
      await setRsvp('two', 'me', 'interested');
    });
    await waitFor(() => {
      expect(result.current.error).toBeTruthy();
    });
    const reopened = renderHook(() => useViewerEvents('me'));
    await waitFor(() => {
      expect(reopened.result.current.rsvps.get('two')).toBe('interested');
    });
    expect([...result.current.rsvps]).toEqual([
      ['one', 'going'],
      ['two', 'interested'],
    ]);
  });

  it('re-reads fresh RSVP counts after setRsvp instead of serving stale cached tallies', async () => {
    const target = state.tables.events?.find((row) => row.id === 'event-2004');
    if (target) target.event_rsvp_counts = [{ going_count: 2, interested_count: 4 }];

    const tab = { mode: 'visible' as 'visible' | 'hidden' };
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(Activity, { mode: tab.mode, children });
    const { result, rerender } = renderHook(() => useEvents({ from: '2026-10-08T00:00:00Z' }), {
      wrapper,
    });
    await waitFor(() => {
      expect(result.current.loading).toBe(false);
    });
    expect(result.current.events.find((e) => e.id === 'event-2004')).toMatchObject({
      goingCount: 2,
      interestedCount: 4,
    });

    tab.mode = 'hidden';
    rerender();

    // Database updates when the member switches from Interested to Going on Event Detail.
    if (target) target.event_rsvp_counts = [{ going_count: 3, interested_count: 3 }];
    const saved = await setRsvp('event-2004', 'member-1', 'going');
    expect(saved).toEqual({ ok: true });

    tab.mode = 'visible';
    rerender();

    await waitFor(() => {
      expect(result.current.events.find((e) => e.id === 'event-2004')).toMatchObject({
        goingCount: 3,
        interestedCount: 3,
      });
    });
  });
});
