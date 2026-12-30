import { expect, it, vi } from 'vitest';
import { reserve, TrialBudget, type TrialCost } from './trial-budget';

it('reserves across daily resets, rejects a whole over-budget batch and fails closed without storage', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-12-30T01:00:00Z'));
    const stored = new Map<
      string,
      { day: string; requests: number; replayRequests: number; days: Record<string, TrialCost> }
    >();
    const budget = new TrialBudget({
      storage: {
        get: (key) => Promise.resolve(stored.get(key)),
        put: (key, value) => {
          stored.set(key, value);
          return Promise.resolve();
        },
      },
      blockConcurrencyWhile: (run) => run(),
    });
    const binding = { idFromName: () => 0, get: () => budget };
    expect(await reserve(undefined, {})).toBe(false);
    expect(await reserve(binding, { events: 599999, surveys: 500 })).toBe(true);
    expect(await reserve(binding, { events: 1, surveys: 1 })).toBe(false);
    vi.setSystemTime(new Date('2026-12-31T01:00:00Z'));
    expect(await reserve(binding, { events: 1 })).toBe(true);
    expect(await reserve(binding, { events: 1 })).toBe(false);
    vi.setSystemTime(new Date('2027-01-01T01:00:00Z'));
    expect(await reserve(binding, { events: 1, surveys: 1 })).toBe(false);
    vi.setSystemTime(new Date('2027-01-30T01:00:00Z'));
    expect(await reserve(binding, { events: 1, surveys: 1 })).toBe(false);
    vi.setSystemTime(new Date('2027-01-31T01:00:00Z'));
    expect(await reserve(binding, { events: 1, surveys: 1 })).toBe(true);
    const counts = stored.get('usage');
    if (!counts) throw new Error('missing usage');
    counts.requests = 9999;
    expect(await reserve(binding, {})).toBe(true);
    expect(await reserve(binding, {})).toBe(false);
    vi.setSystemTime(new Date('2027-01-01T01:00:00Z'));
    expect(await reserve(binding, {})).toBe(false);
    vi.setSystemTime(new Date('2027-02-01T01:00:00Z'));
    expect(await reserve(binding, {})).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it('counts recording chunks as requests but charges the session once in memory', async () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-12-30T23:59:59Z'));
    const stored = new Map<
      string,
      { day: string; requests: number; replayRequests: number; days: Record<string, TrialCost> }
    >();
    const budget = new TrialBudget({
      storage: {
        get: (key) => Promise.resolve(stored.get(key)),
        put: (key, value) => {
          stored.set(key, value);
          return Promise.resolve();
        },
      },
      blockConcurrencyWhile: (run) => run(),
    });
    const binding = { idFromName: () => 0, get: () => budget };
    const recording = { member: 'member-canary', session: 'session-canary' };
    expect(await reserve(binding, { webReplay: 1999 })).toBe(true);
    for (let i = 0; i < 4; i++)
      expect(await reserve(binding, { webReplay: 1 }, recording)).toBe(true);
    expect(await reserve(binding, { webReplay: 1 }, { ...recording, member: 'different' })).toBe(
      false,
    );
    expect(await reserve(binding, { webReplay: 1 }, { ...recording, session: 'other' })).toBe(
      false,
    );
    expect(await reserve(binding, { nativeReplay: 1 }, recording)).toBe(true);
    expect(stored.get('usage')).toEqual({
      day: '2026-12-30',
      requests: 6,
      replayRequests: 6,
      days: { '2026-12-30': { webReplay: 2000, nativeReplay: 1 } },
    });
    const usage = stored.get('usage');
    if (!usage) throw new Error('missing usage');
    usage.requests = 4999;
    usage.replayRequests = 4999;
    expect(await reserve(binding, { webReplay: 1 }, recording)).toBe(true);
    expect(await reserve(binding, { nativeReplay: 1 }, recording)).toBe(false);
    expect(await reserve(binding, { webReplay: 1 }, recording)).toBe(false);
    expect(await reserve(binding, { events: 1 })).toBe(true);
    expect(await reserve(binding, { flags: 1 })).toBe(true);
    expect(stored.get('usage')).toMatchObject({ requests: 5002, replayRequests: 5000 });
    // A counter written before replay was metered separately has only the total.
    const legacy = stored.get('usage');
    if (!legacy) throw new Error('missing usage');
    Reflect.deleteProperty(legacy, 'replayRequests');
    expect(await reserve(binding, { nativeReplay: 1 }, recording)).toBe(false);
    expect(await reserve(binding, { events: 1 })).toBe(true);
    expect(stored.get('usage')).toMatchObject({ requests: 5003, replayRequests: 5002 });
    vi.setSystemTime(new Date('2026-12-31T00:00:00Z'));
    expect(await reserve(binding, { nativeReplay: 1 }, recording)).toBe(true);
    expect(stored.get('usage')).toMatchObject({ requests: 1, replayRequests: 1 });
    vi.advanceTimersByTime(30 * 60_000 - 1000);
    expect(await reserve(binding, { webReplay: 1 }, recording)).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});
