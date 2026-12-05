import { afterEach, describe, expect, it, vi } from 'vitest';

const asked = vi.fn();

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
      getSession: () => Promise.resolve({ data: { session: { user: { id: 'u1' } } } }),
    },
    rpc: (name: string) => {
      asked(name);
      return Promise.resolve({ data: true, error: null });
    },
  }),
}));

const { EVERY_MS, SOON_MS, startHere } = await import('@/lib/here');

let shown: DocumentVisibilityState = 'visible';
Object.defineProperty(document, 'visibilityState', { get: () => shown });

const settle = () => vi.advanceTimersByTimeAsync(0);

afterEach(() => {
  vi.useRealTimers();
  asked.mockClear();
});

describe('noting who has the club open', () => {
  // Every open copy sends this, so it must stay about once a minute, and never from a hidden tab.
  it('notes once a minute while on screen, not while hidden, and not twice on a quick return', async () => {
    vi.useFakeTimers();
    shown = 'visible';
    const stop = startHere(() => Date.now());
    await settle();
    expect(asked).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(EVERY_MS);
    expect(asked).toHaveBeenCalledTimes(2);

    shown = 'hidden';
    await vi.advanceTimersByTimeAsync(EVERY_MS * 3);
    expect(asked).toHaveBeenCalledTimes(2);

    shown = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(asked).toHaveBeenCalledTimes(3);

    // Away and back within seconds: the list is still right without another note.
    await vi.advanceTimersByTimeAsync(SOON_MS / 3);
    document.dispatchEvent(new Event('visibilitychange'));
    await settle();
    expect(asked).toHaveBeenCalledTimes(3);
    stop();
  });
});
