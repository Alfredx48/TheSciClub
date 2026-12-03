import { afterEach, describe, expect, it, vi } from 'vitest';

const asked = vi.fn();
let answer = false;

vi.mock('@/lib/supabase', () => ({
  getSupabase: () => ({
    auth: {
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
      getSession: () => Promise.resolve({ data: { session: { user: { id: 'u1' } } } }),
    },
    rpc: (name: string) => {
      asked(name);
      return Promise.resolve({ data: answer, error: null });
    },
  }),
}));

const { NOT_YET_MS, startActiveDay } = await import('@/lib/active-day');

const press = async () => {
  window.dispatchEvent(new Event('keydown'));
  // The session read and the request are both awaited inside.
  await new Promise((resolve) => setTimeout(resolve, 0));
};

afterEach(() => {
  localStorage.clear();
  asked.mockClear();
});

describe('noting the day a member used the club', () => {
  // Every keystroke of the joining form was a request until 2026-12-02.
  it('asks again only after a while for somebody who is not a member yet, then once for a member', async () => {
    let at = new Date('2026-12-02T20:00:00Z').getTime();
    const stop = startActiveDay(() => new Date(at));

    answer = false;
    await press();
    await press();
    await press();
    expect(asked).toHaveBeenCalledTimes(1);

    at += NOT_YET_MS + 1;
    answer = true;
    await press();
    await press();
    expect(asked).toHaveBeenCalledTimes(2);
    stop();
  });
});
