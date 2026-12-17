import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The four badges share one request, at most once per 5 s, none while hidden.
interface Account {
  status: string;
  userId: string | null;
}
const db = vi.hoisted(() => {
  const account: Account = { status: 'member', userId: 'u1' };
  return {
    pending: null as Promise<void> | null,
    calls: [] as string[],
    at: [] as number[],
    account,
    row: { chat_unread: 2, unseen: 5, unseen_outside_chat: 3, icon_kinds: 4 },
    icon: [] as number[],
    subscribed: [] as ((status: string) => void)[],
    handlers: new Map<string, (message?: { payload?: unknown }) => void>(),
    channels: [] as string[],
  };
});

vi.mock('@/lib/account', () => ({ useAccount: () => db.account }));
vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    auth: {
      getSession: () =>
        Promise.resolve({
          data: { session: db.account.userId ? { user: { id: db.account.userId } } : null },
          error: null,
        }),
    },
    realtime: {
      setAuth: () => Promise.resolve(),
    },
    rpc: (name: string) => {
      db.calls.push(name);
      db.at.push(Date.now());
      if (db.pending) return db.pending.then(() => ({ data: [db.row], error: null }));
      return Promise.resolve({ data: [db.row], error: null });
    },
    channel: (topic: string) => {
      db.channels.push(topic);
      const channel = {
        on: (
          _kind: string,
          config: { event: string },
          handler: (message?: { payload?: unknown }) => void,
        ) => {
          db.handlers.set(config.event, handler);
          return channel;
        },
        subscribe: (callback: (status: string) => void) => {
          db.subscribed.push(callback);
          return channel;
        },
      };
      return channel;
    },
    removeChannel: () => Promise.resolve('ok'),
  }),
}));
vi.mock('@/lib/push/notifications', () => ({
  showOnAppIcon: (n: number) => {
    db.icon.push(n);
    return Promise.resolve();
  },
}));

const {
  badgesChanged,
  holdBadgesFor,
  onMemberThreadEvent,
  onNotificationRow,
  resetBadgesForTest,
  useBadgeRealtime,
} = await import('@/lib/badges');
const { holdReturn, onPageReturn } = await import('@/lib/page-return');
const { unreadChanged, useUnreadThreads } = await import('@/lib/chat/unread');
const { announceNotificationsChanged, useUnseenNotifications } = await import(
  '@/lib/notifications'
);
const { useIconBadge } = await import('@/lib/icon-badge');

// Everything that draws a badge: the Chat dot, three bells, Me's dot, the icon.
function useEveryBadge() {
  const chat = useUnreadThreads().count;
  const bell = useUnseenNotifications();
  useUnseenNotifications();
  useUnseenNotifications();
  const me = useUnseenNotifications(true).count;
  useIconBadge();
  return { chat, bell: bell.count, loaded: bell.loaded, me };
}

const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  resetBadgesForTest();
  db.pending = null;
  db.calls = [];
  db.at = [];
  db.icon = [];
  db.subscribed = [];
  db.handlers.clear();
  db.channels = [];
  db.account = { status: 'member', userId: 'u1' };
  db.row = { chat_unread: 2, unseen: 5, unseen_outside_chat: 3, icon_kinds: 4 };
});
afterEach(() => {
  vi.useRealTimers();
});

describe('one badge request', () => {
  it('asks once on opening for every badge, and each draws its own number', async () => {
    const { result } = renderHook(useEveryBadge);
    await wait(0);
    expect(db.calls).toEqual(['my_badge_counts']);
    expect(result.current).toEqual({ chat: 2, bell: 5, loaded: true, me: 3 });
    expect(db.icon).toEqual([4]);
  });

  // 2026-12-07: a count on opening and another ~6 s in, when the tab bar's
  // channels first listened. Counted once they listen, the first is the catch-up.
  it('counts once on opening with the tab bar listening, and once more if it listens late', async () => {
    const listen = () => {
      act(() => {
        for (const subscribed of db.subscribed) subscribed('SUBSCRIBED');
      });
    };
    const opening = renderHook(() => {
      useBadgeRealtime();
      return useEveryBadge();
    });
    await wait(200);
    expect(db.calls).toEqual([]);
    listen();
    await wait(0);
    expect(db.calls).toEqual(['my_badge_counts']);
    expect(opening.result.current.bell).toBe(5);
    await wait(20_000);
    expect(db.calls).toHaveLength(1);
    opening.unmount();

    // Never listening in time: counted anyway, then again once they listen.
    resetBadgesForTest();
    db.calls = [];
    db.subscribed = [];
    renderHook(() => {
      useBadgeRealtime();
      return useEveryBadge();
    });
    await wait(1000);
    expect(db.calls).toHaveLength(1);
    listen();
    await wait(6500);
    expect(db.calls).toHaveLength(2);
  });

  it('counts a change after a quiet spell within a second, and a burst once', async () => {
    renderHook(useEveryBadge);
    await wait(0);
    await wait(10_000);
    act(unreadChanged);
    await wait(999);
    expect(db.calls).toHaveLength(1);
    await wait(1);
    expect(db.calls).toHaveLength(2);
    // Twenty changes at once, from everything that asks: one more count.
    await wait(10_000);
    act(() => {
      for (let i = 0; i < 5; i += 1) {
        unreadChanged();
        announceNotificationsChanged();
        badgesChanged();
        window.dispatchEvent(new Event('focus'));
      }
    });
    await wait(30_000);
    expect(db.calls).toHaveLength(3);
  });

  it('counts at most once per 5 s however busy, and always after the last change', async () => {
    const { result } = renderHook(useEveryBadge);
    await wait(0);
    // A busy member: a change every 1.2 s for a minute.
    for (let i = 0; i < 50; i += 1) {
      act(badgesChanged);
      await wait(1200);
    }
    db.row = { chat_unread: 0, unseen: 1, unseen_outside_chat: 1, icon_kinds: 1 };
    act(badgesChanged);
    await wait(30_000);
    const times = db.at.slice(1);
    for (let i = 1; i < times.length; i += 1) {
      expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeGreaterThanOrEqual(5000);
    }
    // 61 s of changes: the opening count and one per 5 s.
    expect(db.calls.length).toBeLessThanOrEqual(14);
    // The last change was counted.
    expect(result.current.chat).toBe(0);
  });

  it('counts nothing while the page is hidden, and once when it is back', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    renderHook(useEveryBadge);
    await wait(0);
    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    for (let i = 0; i < 30; i += 1) {
      act(() => {
        badgesChanged();
        announceNotificationsChanged();
      });
      await wait(2000);
    }
    expect(db.calls).toHaveLength(1);
    visibility.mockReturnValue('visible');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await wait(0);
    expect(db.calls).toHaveLength(2);
    await wait(30_000);
    expect(db.calls).toHaveLength(2);
    visibility.mockRestore();
  });

  it('back to a conversation: counts once, after its catch-up and read mark land', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    renderHook(useEveryBadge);
    await wait(0);
    visibility.mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    await wait(60_000);
    let land: () => void = () => undefined;
    const read = new Promise<void>((resolve) => {
      land = resolve;
    });
    // The screen's catch-up holds the return; the tab bar's realtime says so too.
    const stop = onPageReturn(() => {
      holdReturn(read);
      badgesChanged();
    });
    visibility.mockReturnValue('visible');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    await wait(3000);
    expect(db.calls).toHaveLength(1);
    await act(async () => {
      land();
      await Promise.resolve();
    });
    // The mark's echoes.
    act(badgesChanged);
    act(badgesChanged);
    await wait(30_000);
    expect(db.calls).toHaveLength(2);
    stop();
    visibility.mockRestore();
  });

  it('a send defers a pending recount without creating one of its own', async () => {
    renderHook(useEveryBadge);
    await wait(10_000);
    holdBadgesFor(Promise.resolve(), 'send');
    await wait(10_000);
    expect(db.calls).toHaveLength(1);
    let finish: () => void = () => undefined;
    const send = new Promise<void>((resolve) => {
      finish = resolve;
    });
    holdBadgesFor(send, 'send');
    badgesChanged();
    await wait(2000);
    expect(db.calls).toHaveLength(1);
    finish();
    await wait(4000);
    expect(db.calls).toHaveLength(2);
  });

  it('waits for this tab’s own read, then counts it and its echoes once', async () => {
    renderHook(useEveryBadge);
    await wait(0);
    await wait(10_000);
    let land: () => void = () => undefined;
    const read = new Promise<void>((resolve) => {
      land = resolve;
    });
    // The new message's notification arrives before the read is saved.
    act(() => {
      holdBadgesFor(read);
      badgesChanged();
    });
    await wait(3000);
    expect(db.calls).toHaveLength(1);
    db.row = { chat_unread: 0, unseen: 0, unseen_outside_chat: 0, icon_kinds: 0 };
    await act(async () => {
      land();
      await Promise.resolve();
    });
    // The read's own echoes: this member's row and their notification.
    act(badgesChanged);
    act(badgesChanged);
    await wait(30_000);
    expect(db.calls).toHaveLength(2);
  });

  it('counts nothing more once the last badge closes', async () => {
    const { unmount } = renderHook(useEveryBadge);
    await wait(0);
    act(unreadChanged);
    act(badgesChanged);
    expect(db.calls).toHaveLength(1);
    unmount();
    await wait(10_000);
    expect(db.calls).toHaveLength(1);
  });

  it('gives a suspended member the Chat dot only, and leaves the icon alone', async () => {
    db.account = { status: 'suspended', userId: 'u1' };
    const { result } = renderHook(useEveryBadge);
    await wait(0);
    expect(result.current).toEqual({ chat: 2, bell: 0, loaded: true, me: 0 });
    expect(db.icon).toEqual([]);
  });

  it('asks nothing for somebody who is not a member', async () => {
    db.account = { status: 'signed-out', userId: null };
    const { result } = renderHook(useEveryBadge);
    await wait(0);
    expect(db.calls).toEqual([]);
    expect(result.current).toEqual({ chat: 0, bell: 0, loaded: false, me: 0 });
  });

  it('delivers broadcast notifications, member-thread events, and reconnects on member:<id>', async () => {
    const notifications: { row: Record<string, unknown>; event: string }[] = [];
    const threads: string[] = [];
    const stopNotif = onNotificationRow((row, event) => notifications.push({ row, event }));
    const stopThread = onMemberThreadEvent((event) => threads.push(event));

    renderHook(() => {
      useBadgeRealtime();
      return useEveryBadge();
    });
    await wait(0);
    expect(db.channels).toEqual(['member:u1']);
    act(() => {
      for (const subscribed of db.subscribed) subscribed('SUBSCRIBED');
    });
    await wait(0);
    expect(db.calls).toHaveLength(1);

    await wait(6000);
    act(() => {
      db.handlers.get('notification')?.({
        payload: {
          op: 'INSERT',
          id: 'n1',
          kind: 'direct',
          count: 1,
          k: 'row',
          table: 'notifications',
          record: { id: 'n1', kind: 'direct', member_id: 'u1' },
        },
      });
    });
    expect(notifications).toEqual([
      { row: { id: 'n1', kind: 'direct', member_id: 'u1' }, event: 'INSERT' },
    ]);
    await wait(2500);
    expect(db.calls).toHaveLength(2);

    await wait(6000);
    act(() => {
      db.handlers.get('thread_member')?.({
        payload: {
          op: 'INSERT',
          thread_id: 't1',
          k: 'row',
          table: 'chat_thread_members',
          record: { thread_id: 't1', member_id: 'u1' },
        },
      });
      db.handlers.get('thread_member')?.({
        payload: {
          op: 'UPDATE',
          thread_id: 't1',
          k: 'row',
          table: 'chat_thread_members',
          record: { thread_id: 't1', member_id: 'u1' },
        },
      });
      // Another member's read receipt on the same channel is filtered out of badges/thread list.
      db.handlers.get('thread_member')?.({
        payload: {
          op: 'UPDATE',
          thread_id: 't1',
          k: 'row',
          table: 'chat_thread_members',
          record: { thread_id: 't1', member_id: 'other-member' },
        },
      });
    });
    expect(threads).toEqual(['INSERT', 'UPDATE']);
    await wait(2500);
    expect(db.calls).toHaveLength(3);

    // Reconnection catches up both badges and Chat's conversation list.
    await wait(6000);
    act(() => {
      for (const subscribed of db.subscribed) subscribed('SUBSCRIBED');
    });
    expect(threads).toEqual(['INSERT', 'UPDATE', 'RECONNECT']);
    await wait(2500);
    expect(db.calls).toHaveLength(4);

    stopNotif();
    stopThread();
  });

  it('adds jitter when asked so a group burst does not recount in the same millisecond', async () => {
    renderHook(useEveryBadge);
    await wait(0);
    await wait(10_000);
    act(() => {
      badgesChanged(1200);
    });
    await wait(2199);
    expect(db.calls).toHaveLength(1);
    await wait(1);
    expect(db.calls).toHaveLength(2);
  });

  it('does not open a member broadcast channel for a suspended account', async () => {
    db.account = { status: 'suspended', userId: 'u1' };
    renderHook(() => {
      useBadgeRealtime();
      return useEveryBadge();
    });
    await wait(0);
    expect(db.channels).toEqual([]);
    expect(db.calls).toEqual(['my_badge_counts']);
  });

  it('never shows one member the last one’s numbers', async () => {
    const { result, rerender } = renderHook(useEveryBadge);
    await wait(0);
    db.account = { status: 'member', userId: 'u2' };
    db.row = { chat_unread: 0, unseen: 1, unseen_outside_chat: 1, icon_kinds: 1 };
    rerender();
    await wait(0);
    expect(db.calls).toHaveLength(2);
    expect(result.current).toEqual({ chat: 0, bell: 1, loaded: true, me: 1 });
  });
});

it('keeps one recount in flight through a long stall and catches up once', async () => {
  let release!: () => void;
  db.pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  renderHook(useEveryBadge);
  await wait(1);
  for (let i = 0; i < 10; i++) {
    badgesChanged();
    await wait(5000);
  }
  expect(db.calls).toEqual(['my_badge_counts']);
  db.pending = null;
  release();
  await wait(6000);
  expect(db.calls).toEqual(['my_badge_counts', 'my_badge_counts']);
});

it('keeps the original badge deadline across a same-tab reload', async () => {
  const first = renderHook(useEveryBadge);
  await wait(1000);
  first.unmount();
  resetBadgesForTest();
  db.row.unseen = 7;
  const next = renderHook(useEveryBadge);
  await wait(3999);
  expect(next.result.current.bell).toBe(5);
  expect(db.calls).toHaveLength(1);
  await wait(1);
  expect(next.result.current.bell).toBe(7);
  expect(db.calls).toHaveLength(2);
});

it('never restores a different member’s counts on reload', async () => {
  const first = renderHook(useEveryBadge);
  await wait(100);
  first.unmount();
  resetBadgesForTest();
  db.account.userId = 'u2';
  db.row.unseen = 1;
  const next = renderHook(useEveryBadge);
  await wait(0);
  expect(next.result.current.bell).toBe(1);
  expect(db.calls).toHaveLength(2);
});

it('lets Home start first and counts at the original one-second deadline', async () => {
  const before = location.href;
  try {
    history.replaceState(null, '', '/home');
    renderHook(() => {
      useBadgeRealtime();
      return useEveryBadge();
    });
    await wait(200);
    act(() => {
      for (const subscribed of db.subscribed) subscribed('SUBSCRIBED');
    });
    await wait(799);
    expect(db.calls).toHaveLength(0);
    await wait(1);
    expect(db.calls).toEqual(['my_badge_counts']);
  } finally {
    history.replaceState(null, '', before);
  }
});
