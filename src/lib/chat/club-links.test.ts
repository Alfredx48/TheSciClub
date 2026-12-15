import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  firstClubLink,
  prefetchClubEventLinks,
  resetClubLinks,
  useClubEvent,
  useEventIdOf,
  useOwnRsvp,
} from '@/lib/chat/club-links';
import { calendarChanged, forgetSharedReads, rsvpChanged } from '@/lib/shared-reads';
import { makeEvent } from '@/test/factory';

const db = vi.hoisted(() => ({
  refBatches: [] as { ids: string[]; shortLinks: string[]; memberId?: string }[],
  rsvpBatches: [] as string[][],
}));

vi.mock('@/lib/events', () => ({
  cachedViewerRsvp: () => undefined,
  fetchEventsAndOwnRsvps: (
    ids: readonly string[],
    shortLinks: readonly string[],
    memberId: string | null,
  ) => {
    db.refBatches.push({
      ids: [...ids],
      shortLinks: [...shortLinks],
      ...(memberId ? { memberId } : {}),
    });
    const events = [
      ...ids.map((id) => makeEvent({ id, title: `Event ${id}` })),
      ...shortLinks.map((shortLink) =>
        makeEvent({ id: `id-${shortLink}`, shortLink, title: `Event ${shortLink}` }),
      ),
    ];
    const rsvps = new Map(memberId ? events.map((event) => [event.id, 'going' as const]) : []);
    return Promise.resolve({ events, rsvps });
  },
}));

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    from: (table: string) => ({
      select: () => ({
        eq: () => {
          const allPromise = Promise.resolve({
            data: ['e1', 'e2', 'id-picnic', 'id-ski', '11111111-1111-4111-8111-111111111111'].map(
              (id) => ({
                event_id: id,
                status: 'going',
              }),
            ),
            error: null,
          });
          return {
            order: () => ({
              range: () => {
                if (table === 'event_rsvps') db.rsvpBatches.push(['*']);
                return allPromise;
              },
            }),
            in: (_col: string, ids: string[]) => {
              if (table === 'event_rsvps') db.rsvpBatches.push([...ids]);
              return Promise.resolve({
                data: ids.map((id) => ({ event_id: id, status: 'going' })),
                error: null,
              });
            },
          };
        },
      }),
    }),
  }),
}));

beforeEach(() => {
  resetClubLinks();
  db.refBatches = [];
  db.rsvpBatches = [];
});

const ID = '4f9644cd-1b2a-4c3d-8e9f-0a1b2c3d4e5f';

// The owner, 2026-11-08: a link to a topic showed only "The Sci Club", and an
// event shared into a chat did not say when it was.
describe("a link to the club's own event or topic", () => {
  it('is found in a message by its page, shared link or short link, and nothing else is', () => {
    expect(
      firstClubLink(
        `This looks like a good option, see https://reeve.org and https://thesciclub.com/chat/rooms/skin/topics/${ID}`,
      ),
    ).toEqual({
      kind: 'topic',
      roomId: 'skin',
      topicId: ID,
      href: `/chat/rooms/skin/topics/${ID}`,
    });
    expect(firstClubLink(`https://thesciclub.com/events/${ID}`)).toMatchObject({ ref: ID });
    expect(
      firstClubLink('BORP picnic\nSat, Nov 14 · 10:00am\nhttps://thesciclub.com/e/borp-picnic'),
    ).toMatchObject({ kind: 'event', ref: 'borp-picnic' });
    for (const other of [
      `https://example.com/events/${ID}`,
      `https://thesciclub.com/events/${ID}/guests`,
      'https://thesciclub.com/events/organizations/x',
      'nothing here',
    ]) {
      expect(firstClubLink(other)).toBeNull();
    }
  });

  it('batches short links, events, and RSVPs across cards in one read and updates sibling cards on RSVP', async () => {
    const first = renderHook(() => ({
      a: useEventIdOf('picnic'),
      b: useEventIdOf('ski'),
      e1: useClubEvent('e1'),
      e2: useClubEvent('e2'),
      r1: useOwnRsvp('e1', 'me'),
      r2: useOwnRsvp('e2', 'me'),
    }));
    await waitFor(() => {
      expect(first.result.current.a).toBe('id-picnic');
      expect(first.result.current.b).toBe('id-ski');
      expect(first.result.current.e1?.id).toBe('e1');
      expect(first.result.current.e2?.id).toBe('e2');
      expect(first.result.current.r1.status).toBe('going');
      expect(first.result.current.r2.status).toBe('going');
    });
    // Both ids and short links share ONE event read, carrying the cards'
    // answers, and short-link events are already in cache so mounting
    // SharedEventCard makes no second read.
    expect(db.refBatches).toEqual([
      { ids: ['e1', 'e2'], shortLinks: ['picnic', 'ski'], memberId: 'me' },
    ]);
    expect(db.rsvpBatches).toHaveLength(0);

    // Mounting another card for the resolved short link or same event hits cache.
    const second = renderHook(() => ({
      a: useEventIdOf('picnic'),
      picnicEvent: useClubEvent('id-picnic'),
      e1: useClubEvent('e1'),
      r1: useOwnRsvp('e1', 'me'),
    }));
    expect(second.result.current.a).toBe('id-picnic');
    expect(second.result.current.picnicEvent?.id).toBe('id-picnic');
    expect(second.result.current.e1?.id).toBe('e1');
    expect(second.result.current.r1.status).toBe('going');
    expect(db.refBatches).toHaveLength(1);
    expect(db.rsvpBatches).toHaveLength(0);

    // Answering RSVP on one card updates any sibling card for that event at once.
    act(() => {
      first.result.current.r1.set('interested');
    });
    expect(first.result.current.r1.status).toBe('interested');
    expect(second.result.current.r1.status).toBe('interested');

    // RSVP change invalidates events and RSVPs without touching short links.
    first.unmount();
    second.unmount();
    rsvpChanged();
    const afterRsvp = renderHook(() => ({
      a: useEventIdOf('picnic'),
      e1: useClubEvent('e1'),
      r1: useOwnRsvp('e1', 'me'),
    }));
    await waitFor(() => {
      expect(afterRsvp.result.current.r1.status).toBe('going');
    });
    expect(db.refBatches).toHaveLength(2);
    expect(db.refBatches[1]).toEqual({ ids: ['e1'], shortLinks: [], memberId: 'me' });
    expect(db.rsvpBatches).toHaveLength(0);

    // Calendar change and sign-out clear short links too.
    afterRsvp.unmount();
    calendarChanged();
    forgetSharedReads();
    const afterCalendar = renderHook(() => useEventIdOf('picnic'));
    await waitFor(() => {
      expect(afterCalendar.result.current).toBe('id-picnic');
    });
    expect(db.refBatches).toHaveLength(3);
    expect(db.refBatches[2]).toEqual({ ids: [], shortLinks: ['picnic'] });
  });

  it('prefetchClubEventLinks reads deferred cards and mixed short links, with answers, in one read', async () => {
    const id1 = '11111111-1111-4111-8111-111111111111';
    const id2 = '22222222-2222-4222-8222-222222222222';
    prefetchClubEventLinks([id1, id2], 'me');
    const firstWave = renderHook(() => ({
      e1: useClubEvent(id1),
      r1: useOwnRsvp(id1, 'me'),
    }));
    await waitFor(() => {
      expect(firstWave.result.current.e1?.id).toBe(id1);
      expect(firstWave.result.current.r1.status).toBe('going');
    });
    const secondWave = renderHook(() => ({
      e2: useClubEvent(id2),
      r2: useOwnRsvp(id2, 'me'),
    }));
    expect(secondWave.result.current.e2?.id).toBe(id2);
    expect(secondWave.result.current.r2.status).toBe('going');
    expect(db.refBatches).toEqual([{ ids: [id1, id2], shortLinks: [], memberId: 'me' }]);
    expect(db.rsvpBatches).toEqual([]);

    // A mixed UUID + short-link feed reads no list of every answer the member gave.
    firstWave.unmount();
    secondWave.unmount();
    resetClubLinks();
    db.refBatches = [];
    db.rsvpBatches = [];
    prefetchClubEventLinks([id1, 'picnic'], 'me');
    const mixed = renderHook(() => ({
      e1: useClubEvent(id1),
      slugId: useEventIdOf('picnic'),
      r1: useOwnRsvp(id1, 'me'),
    }));
    await waitFor(() => {
      expect(mixed.result.current.e1?.id).toBe(id1);
      expect(mixed.result.current.slugId).toBe('id-picnic');
      expect(mixed.result.current.r1.status).toBe('going');
    });
    const resolvedCard = renderHook(() => ({
      event: useClubEvent('id-picnic'),
      rsvp: useOwnRsvp('id-picnic', 'me'),
    }));
    expect(resolvedCard.result.current.event?.id).toBe('id-picnic');
    expect(resolvedCard.result.current.rsvp.status).toBe('going');
    expect(db.refBatches).toEqual([{ ids: [id1], shortLinks: ['picnic'], memberId: 'me' }]);
    expect(db.rsvpBatches).toEqual([]);

    // A card for an event already read without answers still asks for its own.
    resolvedCard.unmount();
    mixed.unmount();
    const later = renderHook(() => useOwnRsvp('e9', 'me'));
    await waitFor(() => {
      expect(later.result.current.status).toBe('going');
    });
    expect(db.rsvpBatches).toEqual([['e9']]);
  });
});
