import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// 2026-12-07: every opening asked my_unproven_email, though an address once
// proved stays proved. "Nothing to confirm" is kept on the device a week.
const state = vi.hoisted(() => ({
  calls: 0,
  answer: null as string | null,
  userId: 'm1',
}));
vi.mock('@/lib/account', () => ({
  useAccount: () => ({ status: 'member', userId: state.userId }),
}));
vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    rpc: () => {
      state.calls += 1;
      return Promise.resolve({ data: state.answer, error: null });
    },
  }),
}));

// A fresh module is a fresh session: memory gone, the device's storage kept.
const open: (() => void)[] = [];
async function opening() {
  for (const close of open.splice(0)) close();
  vi.resetModules();
  const { useUnprovenEmail } = await import('@/lib/email-proof');
  const hook = renderHook(() => useUnprovenEmail(() => Promise.resolve()));
  open.push(hook.unmount);
  await waitFor(() => {
    expect(state.calls).toBeGreaterThan(0);
  });
  return hook;
}

beforeEach(() => {
  localStorage.clear();
  state.calls = 0;
  state.answer = null;
  state.userId = 'm1';
});

describe('an email to confirm', () => {
  it('asks once, then not again for a week once nothing is left to confirm', async () => {
    await opening();
    expect(state.calls).toBe(1);

    for (const close of open.splice(0)) close();
    vi.resetModules();
    const { useUnprovenEmail } = await import('@/lib/email-proof');
    const again = renderHook(() => useUnprovenEmail(() => Promise.resolve()));
    open.push(again.unmount);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(state.calls).toBe(1);
    expect(again.result.current).toBeNull();

    // A week on, or another member on the device: asked again.
    const kept = JSON.parse(localStorage.getItem('club:email-proved') ?? '{}') as { at: number };
    localStorage.setItem(
      'club:email-proved',
      JSON.stringify({ memberId: 'm1', at: kept.at - 8 * 86_400_000 }),
    );
    await opening();
    expect(state.calls).toBe(2);
    state.userId = 'm2';
    await opening();
    expect(state.calls).toBe(3);
  });

  it('keeps asking each session while an address is still to confirm', async () => {
    state.answer = 'sam@example.com';
    const first = await opening();
    await waitFor(() => {
      expect(first.result.current).toBe('sam@example.com');
    });
    await opening();
    expect(state.calls).toBe(2);
  });
});

it('cancels a pending Home reminder on unmount and checks on a settled visit', async () => {
  vi.resetModules();
  const { useUnprovenEmail } = await import('@/lib/email-proof');
  const before = location.href;
  const ready = () => Promise.resolve();
  vi.useFakeTimers();
  try {
    history.replaceState(null, '', '/home');
    const first = renderHook(() => useUnprovenEmail(ready));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    first.unmount();
    renderHook(() => useUnprovenEmail(ready));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1799);
    });
    expect(state.calls).toBe(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(state.calls).toBe(1);
  } finally {
    history.replaceState(null, '', before);
    vi.useRealTimers();
  }
});
