import { describe, expect, it } from 'vitest';
import { estimateLoad, keptLoad, measureLoad, type RequestCounts, toKeep } from './load';

// 10 days of 6-hour stretches from 1 December: 400 requests a day in all; home_feed 100 a day
// throughout; events_to_ask new from the release on 6 December, 80 a day; events 200 a day.
const SLOTS = 41;
const from = '2026-12-01T00:00:00Z';
const release = '2026-12-06T03:00:00Z';
const releaseSlot = 21; // 6 December 06:00, the first whole stretch after it
const series = (perDay: number, fromSlot = 0) =>
  Array.from({ length: SLOTS }, (_, i) => (i >= fromSlot ? perDay / 4 : 0));
const counts: RequestCounts = {
  from,
  hours: 6,
  total: series(400).map((n, i) => n + (i >= releaseSlot ? 20 : 0)),
  endpoints: {
    'rpc:home_feed': series(100),
    'table:events': series(200),
    'table:events_to_ask': series(80, releaseSlot),
  },
};

describe('database load', () => {
  it('measures a released change and guesses one on its way, from the calls beside it', () => {
    const calls = [
      { endpoint: 'table:events_to_ask', kind: 'added' as const, near: ['events', 'home_feed'] },
      { endpoint: 'rpc:home_feed', kind: 'rewritten' as const },
    ];
    const measured = measureLoad(calls, release, counts);
    expect(measured?.how).toBe('measured');
    expect(measured?.tooEarly).toBe(false);
    // New: all its requests since; home_feed kept its rate, its share barely moved.
    expect(measured?.calls[0]).toMatchObject({ kind: 'new', perDay: 80 });
    expect(Math.abs(measured?.calls[1]?.perDay ?? 99)).toBeLessThan(6);

    // The same change not released yet: as often as the busiest live call beside it.
    const guess = estimateLoad(calls, counts);
    expect(guess?.calls[0]).toMatchObject({ kind: 'more', perDay: 200 });
    expect(guess?.flagged).toBe(true);

    // Kept once it has a week of requests since its release, and shown as kept.
    const change = { key: 'abcdefabcdef', sha: 'abcdef12' };
    expect(measured?.days).toBe(4);
    expect(measured && toKeep(change, release, measured)).toBeNull();
    const week = measureLoad(calls, '2026-12-01T03:00:00Z', counts);
    expect(week?.days).toBe(9);
    const row = week ? toKeep(change, '2026-12-01T03:00:00Z', week) : null;
    expect(row && keptLoad(row)).toMatchObject({ perDay: week?.perDay, kept: true, days: 9 });

    // Released under a day ago: no figure yet.
    expect(measureLoad(calls, '2026-12-10T12:00:00Z', counts)?.tooEarly).toBe(true);
  });
});
