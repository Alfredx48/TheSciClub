import { act, renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountContext } from '@/lib/account-context';
import { useMemberFamily } from '@/lib/family';
import { useBrowseMember } from '@/lib/members';
import { directoryChanged, FACES_FRESH_MS, photoBroke } from '@/lib/shared-reads';

/** A profile left open: its one row, read again for a changed photo. */

const db = vi.hoisted(() => {
  const row: Record<string, unknown> = { id: 'b', type: 'peer', display_name: 'Bea', state: 'CA' };
  return { row, linked: false, reads: [] as string[], fail: false };
});

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: () =>
      Promise.resolve({
        data: db.linked
          ? [
              {
                link_id: 'link',
                member_id: 'c',
                display_name: 'Cal',
                photo_path: null,
                relation: 'family',
                state: 'linked',
              },
            ]
          : [],
        error: null,
      }),
    auth: {
      getSession: () => Promise.resolve({ data: { session: { user: { id: 'me' } } } }),
    },
    from: () => {
      let columns = '';
      const query = {
        select: (c: string) => {
          columns = c;
          return query;
        },
        eq: () => query,
        abortSignal: () => query,
        maybeSingle: () => {
          db.reads.push(columns);
          return Promise.resolve(
            db.fail
              ? { data: null, error: { message: 'down' } }
              : { data: { ...db.row }, error: null },
          );
        },
      };
      return query;
    },
  }),
}));

const settle = async () => {
  for (let i = 0; i < 10; i += 1) {
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
};

afterEach(() => {
  vi.restoreAllMocks();
  db.row = { id: 'b', type: 'peer', display_name: 'Bea', state: 'CA', photo_path: 'b/old.webp' };
  db.reads = [];
  db.fail = false;
});

describe('an open profile', () => {
  // The robots, 2026-11-04: a profile left open kept the old photo.
  it('rechecks access when shown again, and draws a changed one', async () => {
    db.row.photo_path = 'b/old.webp';
    const open = renderHook(() => useBrowseMember('b'));
    await settle();
    const first = open.result.current.member;
    expect(first?.photoPath).toBe('b/old.webp');
    const start = Date.now();
    const shownAt = (at: number) => {
      vi.spyOn(Date, 'now').mockReturnValue(at);
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
    };
    shownAt(start + FACES_FRESH_MS);
    await settle();
    expect(db.reads).toEqual(['*', '*']);
    expect(open.result.current.member).toEqual(first);
    db.row.photo_path = 'b/new.webp';
    shownAt(start + 2 * FACES_FRESH_MS);
    await settle();
    expect(open.result.current.member?.photoPath).toBe('b/new.webp');
    expect(open.result.current.member?.displayName).toBe('Bea');
    vi.restoreAllMocks();
  });

  it('keeps what it shows through a failed re-read after a broken photo', async () => {
    db.row.photo_path = 'b/old.webp';
    const open = renderHook(() => useBrowseMember('b'));
    await settle();
    db.fail = true;
    act(() => {
      photoBroke();
    });
    await settle();
    expect(db.reads).toHaveLength(2);
    expect(open.result.current.member?.photoPath).toBe('b/old.webp');
    expect(open.result.current.error).toBeNull();
  });
});

it('shows a recently checked profile only to the same member and clears it on a block', async () => {
  const openAs = (userId: string) =>
    renderHook(() => useBrowseMember('b'), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(
          AccountContext.Provider,
          {
            value: { status: 'member', userId, displayName: null, isAdmin: false },
          },
          children,
        ),
    });
  const first = openAs('me');
  await settle();
  first.unmount();
  const other = openAs('other');
  expect(other.result.current.member).toBeNull();
  other.unmount();
  const again = openAs('me');
  expect(again.result.current.member).toBeNull();
  await settle();
  expect(again.result.current.member?.id).toBe('b');
  again.unmount();
  directoryChanged();
  expect(openAs('me').result.current.member).toBeNull();
});

it('rechecks a recently visited profile after another visit, never from an offline full profile', async () => {
  const open = (id: string) =>
    renderHook(() => useBrowseMember(id), {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(
          AccountContext.Provider,
          { value: { status: 'member', userId: 'me', displayName: null, isAdmin: false } },
          children,
        ),
    });
  const one = open('b');
  await settle();
  one.unmount();
  db.row.id = 'c';
  const two = open('c');
  await settle();
  two.unmount();
  db.row.id = 'b';
  const back = open('b');
  expect(back.result.current.member).toBeNull();
  await settle();
  expect(back.result.current.member?.id).toBe('b');
  back.unmount();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  expect(open('b').result.current.member).toBeNull();
  await settle();
});

it('draws the first profile again on Back with the route still mounted', async () => {
  const route = renderHook((id: string) => useBrowseMember(id), {
    initialProps: 'b',
    wrapper: ({ children }: { children: ReactNode }) =>
      createElement(
        AccountContext.Provider,
        { value: { status: 'member', userId: 'me', displayName: null, isAdmin: false } },
        children,
      ),
  });
  await settle();
  db.row.id = 'c';
  route.rerender('c');
  await settle();
  expect(route.result.current.member?.id).toBe('c');
  db.row.id = 'b';
  route.rerender('b');
  expect(route.result.current.member).toBeNull();
  await settle();
  expect(route.result.current.member?.id).toBe('b');
  await settle();
});

it('removes a blocked relative while the open profile stays visible to the reader', async () => {
  db.linked = true;
  const profile = renderHook(() => {
    const current = useBrowseMember('b');
    const { family } = useMemberFamily('b', current.visit);
    return { current, family };
  });
  await settle();
  expect(profile.result.current.family[0]?.memberId).toBe('c');
  db.linked = false;
  act(() => {
    directoryChanged();
  });
  expect(profile.result.current.family).toEqual([]);
  await settle();
  expect(profile.result.current.current.member?.id).toBe('b');
  expect(profile.result.current.family).toEqual([]);
});
