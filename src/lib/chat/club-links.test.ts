import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  firstClubLink,
  resetClubLinks,
  useClubEvent,
  useEventIdOf,
  useOwnRsvp,
} from '@/lib/chat/club-links';
import { calendarChanged, forgetSharedReads, rsvpChanged } from '@/lib/shared-reads';
import { makeEvent } from '@/test/factory';

const db = vi.hoisted(() => ({
  shortLinkBatches: [] as string[][],
  eventBatches: [] as string[][],
  rsvpBatches: [] as string[][],
}));

vi.mock('@/lib/events', () => ({
  fetchEventsByIds: (ids: readonly string[]) => {
    db.eventBatches.push([...ids]);
    return Promise.resolve(ids.map((id) => makeEvent({ id, title: `Event ${id}` })));
  },
}));

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: () => ({
      select: () => ({
        in: (_col: string, links: string[]) => {
          db.shortLinkBatches.push([...links]);
          return Promise.resolve({
            data: links.map((link) => ({ id: `id-${link}`, short_link: link })),
            error: null,
          });
        },
      }),
    }),
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          in: (_col: string, ids: string[]) => {
            if (table === 'event_rsvps') db.rsvpBatches.push([...ids]);
            return Promise.resolve({
              data: ids.map((id) => ({ event_id: id, status: 'going' })),
              error: null,
            });
          },
        }),
      }),
    }),
  }),
}));

beforeEach(() => {
  resetClubLinks();
  db.shortLinkBatches = [];
  db.eventBatches = [];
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

  it('batches short links, events, and RSVPs across cards in one tick and clears on calendar/RSVP/forget', async () => {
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
    expect(db.shortLinkBatches).toEqual([['picnic', 'ski']]);
    expect(db.eventBatches).toEqual([['e1', 'e2']]);
    expect(db.rsvpBatches).toEqual([['e1', 'e2']]);

    // Mounting another card for the same links hits the module cache.
    const second = renderHook(() => ({
      a: useEventIdOf('picnic'),
      e1: useClubEvent('e1'),
      r1: useOwnRsvp('e1', 'me'),
    }));
    expect(second.result.current.a).toBe('id-picnic');
    expect(second.result.current.e1?.id).toBe('e1');
    expect(second.result.current.r1.status).toBe('going');
    expect(db.shortLinkBatches).toHaveLength(1);
    expect(db.eventBatches).toHaveLength(1);
    expect(db.rsvpBatches).toHaveLength(1);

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
      expect(db.eventBatches).toHaveLength(2);
      expect(db.rsvpBatches).toHaveLength(2);
    });
    expect(db.shortLinkBatches).toHaveLength(1);

    // Calendar change and sign-out clear short links too.
    afterRsvp.unmount();
    calendarChanged();
    forgetSharedReads();
    const afterCalendar = renderHook(() => useEventIdOf('picnic'));
    await waitFor(() => {
      expect(afterCalendar.result.current).toBe('id-picnic');
    });
    expect(db.shortLinkBatches).toHaveLength(2);
  });
});
