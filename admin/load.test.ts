// @vitest-environment node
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

  // 2026-12-14: what a change brought in was added and what it replaced never taken off.
  it('takes off what a change replaced, or left only as a fallback', () => {
    const calls = [
      { endpoint: 'table:events_to_ask', kind: 'added' as const, near: ['events'] },
      { endpoint: 'table:events', kind: 'replaced' as const },
      { endpoint: 'rpc:home_feed', kind: 'fallback' as const, replaced: true },
      { endpoint: 'rpc:still_made', kind: 'touched' as const },
    ];
    const guess = estimateLoad(calls, counts);
    // +200 as often as events, −200 for events, −100 for home_feed once the migration is in.
    expect(guess?.calls.map((c) => [c.endpoint, c.kind, c.perDay])).toEqual([
      ['table:events_to_ask', 'more', 200],
      ['table:events', 'replaced', -200],
      ['rpc:home_feed', 'now a fallback', -100],
    ]);
    expect(guess?.perDay).toBe(-100);
    // Once released, measured like one taken out, not left at nothing as a fallback.
    const measured = measureLoad(calls, release, counts);
    expect(measured?.calls.find((c) => c.endpoint === 'rpc:home_feed')?.kind).toBe(
      'now a fallback',
    );
  });

  // 2026-12-08: a release that cut a quarter of all requests made calls it left alone look like
  // more load; two changes released together were each given the same rise; a call brought in
  // two days before counted from zero; a feature taken out still read as added load.
  it('counts requests, from when a call was first made, split between changes, until taken out', () => {
    const quarterOff = (perDay: number) =>
      Array.from({ length: SLOTS }, (_, i) =>
        i >= releaseSlot ? (perDay * 0.75) / 4 : perDay / 4,
      );
    const cut: RequestCounts = {
      from,
      hours: 6,
      total: quarterOff(400),
      endpoints: {
        // Left alone while the rest fell by a quarter.
        'table:events': series(200),
        // First made on 4 December (slot 12), as often since.
        'rpc:visible_events': series(80, 12),
        // Made from its release, taken out on 8 December (slot 29); a few old copies still call.
        'rpc:note_here': Array.from({ length: SLOTS }, (_, i) =>
          i < 1 ? 0 : i < 29 ? 100 / 4 : 8 / 4,
        ),
      },
    };
    const calls = [
      { endpoint: 'table:events', kind: 'added' as const },
      { endpoint: 'rpc:visible_events', kind: 'added' as const },
    ];
    const alone = measureLoad(calls, release, cut);
    expect(Math.abs(alone?.calls[0]?.perDay ?? 99)).toBeLessThan(1);
    expect(Math.abs(alone?.calls[1]?.perDay ?? 99)).toBeLessThan(1);
    expect(alone?.flagged).toBe(false);

    const halves = measureLoad(
      [{ endpoint: 'table:events', kind: 'added' as const }],
      release,
      {
        ...cut,
        endpoints: { 'table:events': series(200).map((n, i) => (i >= releaseSlot ? n * 2 : n)) },
      },
      { sharedWith: new Map([['table:events', 2]]) },
    );
    expect(halves?.calls[0]?.perDay).toBeCloseTo(100);

    const online = measureLoad(
      [{ endpoint: 'rpc:note_here', kind: 'added' as const }],
      '2026-12-01T03:00:00Z',
      cut,
      { takenOutAt: new Map([['rpc:note_here', '2026-12-08T07:00:00Z']]) },
    );
    expect(online?.calls[0]).toMatchObject({ kind: 'new', until: '2026-12-08T06:00:00.000Z' });
    expect(online?.calls[0]?.perDay).toBeCloseTo(100);
    expect(online?.flagged).toBe(false);
    const removal = measureLoad(
      [{ endpoint: 'rpc:note_here', kind: 'removed' as const }],
      '2026-12-08T07:00:00Z',
      cut,
    );
    expect(removal?.calls[0]).toMatchObject({ kind: 'taken out' });
    expect(removal?.calls[0]?.perDay).toBeCloseTo(-92);
  });
});
