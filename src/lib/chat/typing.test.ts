import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLiveBroadcastForTest } from '@/lib/chat/live-broadcast';
import {
  FORGET_AFTER,
  hearReads,
  QUIET_AFTER,
  READ_EVERY,
  SAY_EVERY,
  sayRead,
  useTyping,
} from '@/lib/chat/typing';
import { forgetSharedReads } from '@/lib/shared-reads';

/**
 * The timing, which is the part that goes wrong unseen: dots that never go
 * when a "stopped" is lost, or a writer who floods the channel at every key.
 * Who may join the channel is the database's (supabase/tests/who-is-typing.sql).
 */

type Hear = (message: { payload?: Record<string, unknown> }) => void;

interface FakeChannel {
  topic: string;
  config: unknown;
  hear: Record<string, Hear>;
  sent: { event: string; member: unknown }[];
  reads: unknown[];
  on: (kind: string, filter: { event: string }, hear: Hear) => FakeChannel;
  subscribe: (callback: (status: string) => void) => FakeChannel;
  send: (message: { event: string; payload: { member: unknown; at?: unknown } }) => Promise<string>;
}

const bus = vi.hoisted(() => ({
  channels: [] as FakeChannel[],
  pending: null as Promise<unknown> | null,
  rpcs: [] as { name: string; args: Record<string, unknown> }[],
}));

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    auth: {
      getSession: () => Promise.resolve({ data: { session: { user: { id: 'me' } } }, error: null }),
    },
    realtime: { setAuth: () => Promise.resolve() },
    rpc(name: string, args: Record<string, unknown>) {
      bus.rpcs.push({ name, args });
      if (bus.pending) return bus.pending;
      return Promise.resolve({ data: null, error: null });
    },
    channel(topic: string, params: { config: unknown }): FakeChannel {
      const channel: FakeChannel = {
        topic,
        config: params.config,
        hear: {},
        sent: [],
        reads: [],
        on(_kind, filter, hear) {
          channel.hear[filter.event] = hear;
          return channel;
        },
        subscribe(callback) {
          callback('SUBSCRIBED');
          return channel;
        },
        send(message) {
          channel.sent.push({ event: message.event, member: message.payload.member });
          if (message.event === 'read') channel.reads.push(message.payload.at);
          return Promise.resolve('ok');
        },
      };
      bus.channels.push(channel);
      return channel;
    },
    removeChannel: () => Promise.resolve('ok'),
  }),
}));

beforeEach(() => {
  vi.useFakeTimers();
  bus.channels = [];
  bus.rpcs = [];
  bus.pending = null;
  resetLiveBroadcastForTest();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetLiveBroadcastForTest();
  vi.useRealTimers();
});

const only = () => {
  const channel = bus.channels[0];
  if (!channel) throw new Error('no channel');
  return channel;
};

describe('useTyping', () => {
  it('skips quick sends but announces sustained typing in large groups', () => {
    vi.stubEnv('VITE_LIVE_UPDATES', 'postgres_changes');
    const { result } = renderHook(() => useTyping('large-typing', 'me', false, true));
    const channel = only();
    result.current.typed(true);
    result.current.typed(false);
    vi.advanceTimersByTime(250);
    expect(channel.sent).toEqual([]);
    result.current.typed(true);
    vi.advanceTimersByTime(200);
    expect(channel.sent).toEqual([{ event: 'typing', member: 'me' }]);
  });

  it('joins privately, shows others until they stop or go quiet, and says typing sparingly in postgres_changes fallback', () => {
    vi.stubEnv('VITE_LIVE_UPDATES', 'postgres_changes');
    const { result } = renderHook(() => useTyping('thread-1', 'me'));
    const channel = only();
    expect(channel.topic).toBe('typing:thread-1');
    expect(channel.config).toMatchObject({ private: true });

    // Heard: shown; one's own echo is not.
    act(() => {
      channel.hear.typing?.({ payload: { member: 'ben' } });
      channel.hear.typing?.({ payload: { member: 'me' } });
    });
    expect(result.current.typing).toEqual(['ben']);
    act(() => {
      channel.hear.stopped?.({ payload: { member: 'ben' } });
    });
    expect(result.current.typing).toEqual([]);

    // A lost "stopped": the dots go on their own.
    act(() => {
      channel.hear.typing?.({ payload: { member: 'ann' } });
    });
    act(() => {
      vi.advanceTimersByTime(FORGET_AFTER - 1);
    });
    expect(result.current.typing).toEqual(['ann']);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.typing).toEqual([]);

    // Writing: once per SAY_EVERY however many keys, and stopped once quiet.
    act(() => {
      result.current.typed(true);
      result.current.typed(true);
    });
    expect(channel.sent).toEqual([{ event: 'typing', member: 'me' }]);
    act(() => {
      vi.advanceTimersByTime(SAY_EVERY);
      result.current.typed(true);
    });
    expect(channel.sent).toHaveLength(2);
    act(() => {
      vi.advanceTimersByTime(QUIET_AFTER);
    });
    expect(channel.sent.at(-1)).toEqual({ event: 'stopped', member: 'me' });

    // An emptied box (or a send) says stopped at once.
    act(() => {
      result.current.typed(true);
      result.current.typed(false);
    });
    expect(channel.sent.slice(-2).map((s) => s.event)).toEqual(['typing', 'stopped']);
  });

  it('keeps typing pulses from piling up and drops stale retries during an outage', async () => {
    const { result } = renderHook(() => useTyping('filtered', 'me', true));
    let finish: () => void = () => undefined;
    bus.pending = new Promise((resolve) => {
      finish = () => {
        resolve({ error: { code: '57014' } });
      };
    });
    act(() => {
      result.current.typed(true);
      vi.advanceTimersByTime(SAY_EVERY);
      result.current.typed(true);
    });
    expect(bus.rpcs).toHaveLength(1);
    await act(async () => {
      finish();
      await vi.advanceTimersByTimeAsync(SAY_EVERY);
    });
    bus.pending = null;
    act(() => {
      result.current.typed(true);
    });
    expect(bus.rpcs).toHaveLength(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(FORGET_AFTER);
    });
    expect(bus.rpcs.filter((call) => call.args.p_said === 'typing')).toHaveLength(1);
    act(() => {
      result.current.typed(true);
    });
    expect(bus.rpcs.filter((call) => call.args.p_said === 'typing')).toHaveLength(2);
  });

  it('says typing phone to phone by default, still hears the member channel, and goes through the database only for a blocker', async () => {
    const { result, rerender } = renderHook(
      ({ blocker }: { blocker: boolean }) => useTyping('thread-2', 'me', blocker),
      { initialProps: { blocker: false } },
    );
    // Its own conversation: the first test's line lingers (LINGER) under fake timers.
    for (let i = 0; i < 6; i += 1) {
      await act(() => Promise.resolve());
    }

    const line = bus.channels.find((c) => c.topic === 'typing:thread-2');
    const member = bus.channels.find((c) => c.topic === 'member:me');
    if (!line || !member) throw new Error('both channels');
    expect(line.config).toMatchObject({ private: true });

    // Heard both ways: phone to phone, and over the member channel (a
    // blocker's typing, and apps from before, through the database).
    act(() => {
      line.hear.typing?.({ payload: { member: 'ann' } });
      member.hear.typing?.({
        payload: { k: 'typing', thread_id: 'thread-2', member: 'ben', said: 'typing' },
      });
      // Typing for another thread is ignored.
      member.hear.typing?.({
        payload: { k: 'typing', thread_id: 'thread-other', member: 'cat', said: 'typing' },
      });
    });
    expect(result.current.typing).toEqual(['ann', 'ben']);

    // Said phone to phone: the database is not asked.
    act(() => {
      result.current.typed(true);
      result.current.typed(false);
    });
    expect(line.sent.map((s) => s.event)).toEqual(['typing', 'stopped']);
    expect(bus.rpcs).toEqual([]);

    // Having blocked somebody here: through the database, which keeps it from them.
    rerender({ blocker: true });
    act(() => {
      result.current.typed(true);
      result.current.typed(false);
    });
    expect(line.sent).toHaveLength(2);
    expect(bus.rpcs).toEqual([
      { name: 'chat_send_typing', args: { p_thread: 'thread-2', p_said: 'typing' } },
      { name: 'chat_send_typing', args: { p_thread: 'thread-2', p_said: 'stopped' } },
    ]);
  });
});

describe('sayRead', () => {
  it('forgets queued marks and lingering channels at sign-out', () => {
    const stop = hearReads('signed-out', () => undefined);
    const channel = bus.channels.find((c) => c.topic === 'typing:signed-out');
    sayRead('signed-out', 'me', '2026-12-16T10:00:00Z', true);
    stop();
    forgetSharedReads();
    vi.advanceTimersByTime(1500);
    expect(channel?.reads).toEqual([]);
  });

  it('cancels a queued receipt when peer broadcasts become unsafe', () => {
    const { rerender } = renderHook(
      (blocked: boolean) => useTyping('private-group', 'me', blocked, true),
      { initialProps: false },
    );
    const channel = bus.channels.find((c) => c.topic === 'typing:private-group');
    sayRead('private-group', 'me', '2026-12-16T10:00:00Z', true);
    rerender(true);
    vi.advanceTimersByTime(1500);
    expect(channel?.reads).toEqual([]);
  });

  it('defers and combines large group marks even on the first message', () => {
    const stop = hearReads('large', () => undefined);
    const channel = bus.channels.find((c) => c.topic === 'typing:large');
    sayRead('large', 'me', '2026-12-16T10:00:00Z', true);
    sayRead('large', 'me', '2026-12-16T10:00:01Z', true);
    vi.advanceTimersByTime(500);
    expect(channel?.reads).toEqual([]);
    stop();
    vi.advanceTimersByTime(950);
    expect(channel?.reads).toEqual(['2026-12-16T10:00:01Z']);
  });

  it('says the first mark at once, then only the newest each READ_EVERY, never one twice', () => {
    const stop = hearReads('thread-reads', () => undefined);
    const channel = bus.channels.find((c) => c.topic === 'typing:thread-reads');
    if (!channel) throw new Error('no channel');
    const t1 = '2026-12-16T10:00:00.000001+00:00';
    const t2 = '2026-12-16T10:00:00.000002+00:00';
    const t3 = '2026-12-16T10:00:01.000000+00:00';

    sayRead('thread-reads', 'me', t1);
    expect(channel.reads).toEqual([t1]);
    // A burst of messages read: one pulse with the newest mark.
    sayRead('thread-reads', 'me', t1);
    sayRead('thread-reads', 'me', t2);
    sayRead('thread-reads', 'me', t3);
    expect(channel.reads).toEqual([t1]);
    vi.advanceTimersByTime(READ_EVERY);
    expect(channel.reads).toEqual([t1, t3]);
    // The same mark again (a return to the app) is not said again.
    sayRead('thread-reads', 'me', t3);
    vi.advanceTimersByTime(READ_EVERY);
    expect(channel.reads).toEqual([t1, t3]);
    stop();
  });
});
