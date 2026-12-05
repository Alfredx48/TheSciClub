import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLiveBroadcastForTest } from '@/lib/chat/live-broadcast';
import { FORGET_AFTER, QUIET_AFTER, SAY_EVERY, useTyping } from '@/lib/chat/typing';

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
  on: (kind: string, filter: { event: string }, hear: Hear) => FakeChannel;
  subscribe: (callback: (status: string) => void) => FakeChannel;
  send: (message: { event: string; payload: { member: unknown } }) => Promise<string>;
}

const bus = vi.hoisted(() => ({
  channels: [] as FakeChannel[],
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
      return Promise.resolve({ data: null, error: null });
    },
    channel(topic: string, params: { config: unknown }): FakeChannel {
      const channel: FakeChannel = {
        topic,
        config: params.config,
        hear: {},
        sent: [],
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

  it('uses member:<uid> and chat_send_typing RPC by default without opening typing:<thread>', async () => {
    const { result } = renderHook(() => useTyping('thread-1', 'me'));
    for (let i = 0; i < 6; i += 1) {
      await act(() => Promise.resolve());
    }

    expect(bus.channels).toHaveLength(1);
    expect(only().topic).toBe('member:me');

    act(() => {
      only().hear.typing?.({
        payload: { k: 'typing', thread_id: 'thread-1', member: 'ben', said: 'typing' },
      });
      // Typing for another thread is ignored.
      only().hear.typing?.({
        payload: { k: 'typing', thread_id: 'thread-other', member: 'ann', said: 'typing' },
      });
    });
    expect(result.current.typing).toEqual(['ben']);

    act(() => {
      result.current.typed(true);
      result.current.typed(false);
    });
    expect(bus.rpcs).toEqual([
      { name: 'chat_send_typing', args: { p_thread: 'thread-1', p_said: 'typing' } },
      { name: 'chat_send_typing', args: { p_thread: 'thread-1', p_said: 'stopped' } },
    ]);
  });
});
