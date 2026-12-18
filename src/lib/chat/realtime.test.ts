import { act, renderHook } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  keptForTest,
  openConversationCache,
  setKeptConversationsForTest,
} from '@/lib/chat/device-cache';
import { BROADCAST_HIDDEN_CLOSE_MS, resetLiveBroadcastForTest } from '@/lib/chat/live-broadcast';
import { HIDDEN_CLOSE_MS, useRealtimeRows } from '@/lib/chat/realtime';
import { resetPageReturnForTest } from '@/lib/page-return';

/**
 * What can and cannot be proved here.
 *
 * Delivery cannot: the channel is a fake, so nothing in this file says a
 * message written by one member reaches another. That is checked by eye, with
 * two browsers on two test numbers, and it is written down in HANDOFF.md as
 * something to redo when this changes.
 *
 * What can be proved is the part that is easy to drop and impossible to notice:
 * that the hook **refetches on every subscribe and on every focus**. Realtime
 * delivers nothing while the socket is down and replays nothing when it comes
 * back, so a hook that only listened would silently miss whatever was said
 * during a tunnel. A test that only checked "it subscribes" would pass on that
 * broken version.
 */

interface Handler {
  event: string;
  filter: string | undefined;
  fire: (payload?: {
    new?: Record<string, unknown>;
    old?: Record<string, unknown>;
    payload?: Record<string, unknown>;
  }) => void;
}

interface FakeChannel {
  topic: string;
  config?: unknown;
  handlers: Handler[];
  /** The callback `subscribe` was given, so a test can push a state at it. */
  status: (state: string, err?: { message?: string }) => void;
  on: (
    kind: string,
    config: { event: string; filter?: string },
    fire: Handler['fire'],
  ) => FakeChannel;
  subscribe: (callback: (state: string, err?: { message?: string }) => void) => FakeChannel;
}

const bus = vi.hoisted(() => ({
  channels: [] as FakeChannel[],
  removed: [] as string[],
  userId: '11111111-1111-1111-1111-111111111111',
}));

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    auth: {
      getSession: () =>
        Promise.resolve({ data: { session: { user: { id: bus.userId } } }, error: null }),
    },
    realtime: {
      setAuth: () => Promise.resolve(),
    },
    channel(topic: string, params?: { config?: unknown }): FakeChannel {
      const channel: FakeChannel = {
        topic,
        config: params?.config,
        handlers: [],
        status: () => undefined,
        on(_kind, config, fire) {
          channel.handlers.push({ event: config.event, filter: config.filter, fire });
          return channel;
        },
        subscribe(callback) {
          channel.status = callback;
          return channel;
        },
      };
      bus.channels.push(channel);
      return channel;
    },
    removeChannel(channel: FakeChannel) {
      bus.removed.push(channel.topic);
      return Promise.resolve('ok');
    },
  }),
}));

beforeEach(() => {
  bus.channels = [];
  bus.removed = [];
  resetLiveBroadcastForTest();
  resetPageReturnForTest();
});

afterEach(() => {
  vi.unstubAllEnvs();
  resetLiveBroadcastForTest();
});

const only = () => {
  const channel = bus.channels[0];
  if (!channel) throw new Error('nothing subscribed');
  return channel;
};

describe('useRealtimeRows (VITE_LIVE_UPDATES=postgres_changes fallback)', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_LIVE_UPDATES', 'postgres_changes');
  });
  it('watches inserts and updates, and not deletes', () => {
    const onChange = vi.fn();
    renderHook(() => {
      useRealtimeRows({ table: 'chat_messages', filter: 'thread_id=eq.t1', onChange });
    });
    // Nothing in Chat deletes: removal is a soft update that blanks the body
    // and keeps the row, so it arrives as an UPDATE.
    expect(only().handlers.map((h) => h.event)).toEqual(['INSERT', 'UPDATE']);
    expect(only().handlers.every((h) => h.filter === 'thread_id=eq.t1')).toBe(true);
  });

  it('hears deletes when asked, unfiltered, passing the old row on', () => {
    // Me's own staff row (20261125160000): Realtime cannot filter a delete.
    const onChange = vi.fn();
    const onDelete = vi.fn();
    renderHook(() => {
      useRealtimeRows({ table: 'club_partners', filter: 'member_id=eq.m1', onChange, onDelete });
    });
    const deletes = only().handlers.filter((h) => h.event === 'DELETE');
    expect(deletes.map((h) => h.filter)).toEqual([undefined]);
    deletes[0]?.fire({ old: { member_id: 'm2' } });
    expect(onDelete).toHaveBeenCalledWith({ member_id: 'm2' });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('carries no filter at all when it was not given one', () => {
    // The Chat list's subscription. RLS is what scopes it, not a filter.
    renderHook(() => {
      useRealtimeRows({ table: 'chat_messages', onChange: () => undefined });
    });
    expect(only().handlers.every((h) => h.filter === undefined)).toBe(true);
  });

  it('refetches the moment it subscribes, and on every reconnection', () => {
    const onChange = vi.fn();
    renderHook(() => {
      useRealtimeRows({ table: 'chat_posts', onChange });
    });
    expect(onChange).not.toHaveBeenCalled();

    only().status('SUBSCRIBED');
    expect(onChange).toHaveBeenCalledTimes(1);

    // A dropped socket coming back. Nothing said during the gap is replayed, so
    // the refetch is the only thing that recovers it.
    only().status('CLOSED');
    only().status('SUBSCRIBED');
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  // The first catch-up only covers the moment since the screen's own read
  // (2026-11-23: a topic read everything twice on opening); a reconnection
  // covers a gap of any length, so it still reads it all.
  it('gives the first subscribe to onFirstSubscribe, and every reconnection to onChange', () => {
    const onChange = vi.fn();
    const onFirstSubscribe = vi.fn();
    renderHook(() => {
      useRealtimeRows({ table: 'chat_posts', onChange, onFirstSubscribe });
    });
    only().status('SUBSCRIBED');
    expect(onFirstSubscribe).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    only().status('CLOSED');
    only().status('SUBSCRIBED');
    expect(onFirstSubscribe).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('refetches when the window comes back', () => {
    const onChange = vi.fn();
    renderHook(() => {
      useRealtimeRows({ table: 'chat_messages', onChange });
    });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('reads nothing while the page is hidden, and once per screen when it is back', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const posts = vi.fn();
    const rows = vi.fn();
    const onRow = vi.fn();
    renderHook(() => {
      useRealtimeRows({ table: 'chat_posts', onChange: posts });
      useRealtimeRows({ table: 'chat_messages', onChange: rows, onRow });
    });
    for (const channel of bus.channels) {
      for (const handler of channel.handlers) handler.fire({ new: { id: 'x' } });
      channel.status('SUBSCRIBED');
    }
    window.dispatchEvent(new Event('focus'));
    expect(posts).not.toHaveBeenCalled();
    expect(rows).not.toHaveBeenCalled();
    expect(onRow).not.toHaveBeenCalled();
    // Shown again: the page and the window both say so; each screen reads once.
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    expect(posts).toHaveBeenCalledTimes(1);
    expect(rows).toHaveBeenCalledTimes(1);
    expect(onRow).not.toHaveBeenCalled();
    visibility.mockRestore();
  });

  it('passes a change on', () => {
    const onChange = vi.fn();
    renderHook(() => {
      useRealtimeRows({ table: 'chat_topics', onChange });
    });
    for (const handler of only().handlers) handler.fire();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('hands a changed row to onRow, and keeps onChange for reconnects', () => {
    const onChange = vi.fn();
    const onRow = vi.fn();
    renderHook(() => {
      useRealtimeRows({ table: 'chat_messages', onChange, onRow });
    });
    only().handlers[0]?.fire({ new: { id: 'm1' } });
    expect(onRow).toHaveBeenCalledWith({ id: 'm1' }, 'INSERT');
    expect(onChange).not.toHaveBeenCalled();
    only().status('SUBSCRIBED');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('subscribes to nothing while there is nothing to watch', () => {
    // A screen whose id is not in the URL yet.
    renderHook(() => {
      useRealtimeRows({ table: 'chat_messages', onChange: () => undefined, enabled: false });
    });
    expect(bus.channels).toHaveLength(0);
  });

  it('gives every subscription its own channel and takes it down again', () => {
    // Two components can watch the same table at once — the Chat list watches every
    // message and an open conversation watches its own — and a shared topic is
    // how one unmounting takes the other's events with it.
    const first = renderHook(() => {
      useRealtimeRows({ table: 'chat_messages', onChange: () => undefined });
    });
    const second = renderHook(() => {
      useRealtimeRows({ table: 'chat_messages', onChange: () => undefined });
    });
    const topics = bus.channels.map((c) => c.topic);
    expect(new Set(topics).size).toBe(2);

    first.unmount();
    second.unmount();
    expect(bus.removed.sort()).toEqual(topics.sort());
  });

  it('does not rebuild the socket when only the callback changes', () => {
    // The callback is a new function on every render of the caller. Rebuilding
    // on it would tear the subscription down and up on every keystroke.
    const { rerender } = renderHook(
      ({ onChange }: { onChange: () => void }) => {
        useRealtimeRows({ table: 'chat_messages', onChange });
      },
      { initialProps: { onChange: () => undefined } },
    );
    rerender({ onChange: () => undefined });
    expect(bus.channels).toHaveLength(1);
  });

  it('uses the newest callback, not the one it subscribed with', () => {
    const stale = vi.fn();
    const fresh = vi.fn();
    const { rerender } = renderHook(
      ({ onChange }: { onChange: () => void }) => {
        useRealtimeRows({ table: 'chat_messages', onChange });
      },
      { initialProps: { onChange: stale } },
    );
    rerender({ onChange: fresh });
    only().status('SUBSCRIBED');
    expect(stale).not.toHaveBeenCalled();
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it('closes the channel after HIDDEN_CLOSE_MS hidden, and does one catch-up on return', () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    try {
      const onChange = vi.fn();
      renderHook(() => {
        useRealtimeRows({ table: 'chat_messages', onChange });
      });
      only().status('SUBSCRIBED');
      expect(onChange).toHaveBeenCalledTimes(1);

      visibility.mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(HIDDEN_CLOSE_MS - 1);
      expect(bus.removed).toHaveLength(0);

      vi.advanceTimersByTime(1);
      expect(bus.removed).toEqual([only().topic]);

      // Returning reopens a new channel and catches up once (not twice on SUBSCRIBED).
      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
      expect(bus.channels).toHaveLength(2);
      expect(onChange).toHaveBeenCalledTimes(2);

      bus.channels[1]?.status('SUBSCRIBED');
      expect(onChange).toHaveBeenCalledTimes(2);

      // A later socket drop and reconnect still catches up.
      bus.channels[1]?.status('CLOSED');
      bus.channels[1]?.status('SUBSCRIBED');
      expect(onChange).toHaveBeenCalledTimes(3);
    } finally {
      visibility.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe('per-member Broadcast mode (default when VITE_LIVE_UPDATES is unset)', () => {
  const flush = async () => {
    for (let i = 0; i < 6; i += 1) {
      await act(() => Promise.resolve());
    }
  };

  it('shares one private member:<uid> channel, routes by table+filter, and leaves chat_topics/chat_rooms to return-only', async () => {
    const msgRow = vi.fn();
    const otherMsg = vi.fn();
    const roomsReturn = vi.fn();

    renderHook(() => {
      useRealtimeRows({
        table: 'chat_messages',
        filter: 'thread_id=eq.t1',
        onChange: () => undefined,
        onRow: msgRow,
      });
      useRealtimeRows({
        table: 'chat_messages',
        filter: 'thread_id=eq.t2',
        onChange: otherMsg,
      });
      useRealtimeRows({
        table: 'chat_topics',
        onChange: roomsReturn,
      });
    });

    await flush();
    expect(bus.channels).toHaveLength(1);
    expect(only().topic).toBe(`member:${bus.userId}`);
    expect(only().config).toEqual({ private: true });

    const insert = only().handlers.find((h) => h.event === 'INSERT');
    insert?.fire({
      payload: {
        k: 'row',
        table: 'chat_messages',
        op: 'INSERT',
        record: { id: 'm1', thread_id: 't1' },
      },
    });
    expect(msgRow).toHaveBeenCalledWith({ id: 'm1', thread_id: 't1' }, 'INSERT');
    expect(otherMsg).not.toHaveBeenCalled();

    // Return-only table refreshes on visibility return without opening a live channel.
    document.dispatchEvent(new Event('visibilitychange'));
    expect(roomsReturn).toHaveBeenCalledTimes(1);
  });

  it('keeps member:<uid> connected on {"k":"blocks"} while refetching, and drops it on {"k":"paused"}', async () => {
    const refetch = vi.fn();

    renderHook(() => {
      useRealtimeRows({
        table: 'chat_messages',
        filter: 'thread_id=eq.t1',
        onChange: refetch,
      });
    });

    await flush();
    only().status('SUBSCRIBED');
    expect(refetch).toHaveBeenCalledTimes(1);

    const control = only().handlers.find((h) => h.event === 'control');
    control?.fire({ payload: { k: 'blocks' } });
    expect(refetch).toHaveBeenCalledTimes(2);
    // Block control clears caches and refetches without killing the live channel.
    expect(bus.removed).toEqual([]);

    control?.fire({ payload: { k: 'paused' } });
    expect(bus.removed).toContain(`member:${bus.userId}`);
  });

  it.each(['blocks', 'paused'])(
    'forgets the conversations kept on the device on {"k":"%s"}',
    async (k) => {
      const kept = openConversationCache({ idb: new IDBFactory() });
      setKeptConversationsForTest(kept);
      try {
        renderHook(() => {
          useRealtimeRows({ table: 'chat_messages', onChange: () => undefined });
        });
        await flush();
        only().status('SUBSCRIBED');
        await kept.write(keptForTest(bus.userId, 't1'), kept.token());
        // A save of what was read before the frame, landing after it.
        const before = kept.token();
        only()
          .handlers.find((h) => h.event === 'control')
          ?.fire({ payload: { k } });
        await kept.write(keptForTest(bus.userId, 't2'), before);
        expect(await kept.read(bus.userId, 't1')).toBeUndefined();
        expect(await kept.read(bus.userId, 't2')).toBeUndefined();
      } finally {
        setKeptConversationsForTest(null);
      }
    },
  );

  it('tells the return that a block came, or the channel closed, while hidden', async () => {
    const back = vi.fn();
    renderHook(() => {
      useRealtimeRows({
        table: 'chat_messages',
        filter: 'thread_id=eq.t1',
        onChange: () => undefined,
        onReturn: back,
      });
    });
    await flush();
    only().status('SUBSCRIBED');
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    vi.useFakeTimers();
    const away = (forMs: number, meanwhile: () => void = () => undefined) => {
      visibility.mockReturnValue('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
      meanwhile();
      vi.advanceTimersByTime(forMs);
      visibility.mockReturnValue('visible');
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      away(10_000);
      expect(back).toHaveBeenLastCalledWith({ missed: false });

      // Blocked from another device while the phone was locked.
      away(10_000, () => {
        only()
          .handlers.find((h) => h.event === 'control')
          ?.fire({ payload: { k: 'blocks' } });
      });
      expect(back).toHaveBeenLastCalledWith({ missed: true });
      away(10_000);
      expect(back).toHaveBeenLastCalledWith({ missed: false });

      // Away long enough for the channel to close: its frames went unheard.
      away(BROADCAST_HIDDEN_CLOSE_MS + 1000);
      expect(back).toHaveBeenLastCalledWith({ missed: true });
      expect(back).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
      visibility.mockRestore();
    }
  });

  it('leaves the channel when Realtime refuses it as unauthorized', async () => {
    renderHook(() => {
      useRealtimeRows({ table: 'notifications', onChange: () => undefined });
    });
    await flush();
    only().status('CHANNEL_ERROR', { message: 'Unauthorized' });
    expect(bus.removed).toContain(`member:${bus.userId}`);
  });
});
