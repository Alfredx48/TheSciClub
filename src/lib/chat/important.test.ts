import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useThreadImportant } from './important';

const db = vi.hoisted(() => ({
  rpc: vi.fn(() => Promise.resolve({ data: null, error: null })),
  subscribe: vi.fn<(change: () => void) => void>(),
}));
vi.mock('@/lib/supabase', () => ({ getSupabase: () => db }));
vi.mock('@/lib/chat/realtime', async () => {
  const { useEffect } = await import('react');
  return {
    useRealtimeRows({ onChange }: { onChange: () => void }) {
      useEffect(() => {
        db.subscribe(onChange);
        onChange();
      }, [onChange]);
    },
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('reads once on a connected channel and catches up after a later reconnect', async () => {
  vi.useFakeTimers();
  renderHook(() => useThreadImportant('group', true));
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(db.rpc).toHaveBeenCalledTimes(1);
  expect(db.subscribe).toHaveBeenCalledTimes(2);
  await act(async () => {
    for (const [change] of db.subscribe.mock.calls) change();
    await vi.advanceTimersByTimeAsync(1000);
  });
  expect(db.rpc).toHaveBeenCalledTimes(2);
});
