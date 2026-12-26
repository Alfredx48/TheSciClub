// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { bundled, newestFirst, seenDay } from './watch';

// Admin › Sent: one notification's pushes, logged in one statement, are one row.
describe('bundled', () => {
  it('puts a notification’s pushes together and keeps everything else apart, in order', () => {
    const push = (at: string, kind: string, about: string | null, to: string) => ({
      channel: 'push',
      kind,
      at,
      about,
      to,
    });
    const rows = [
      push('2026-12-17T19:00:00Z', 'group', 'Rollers', 'a'),
      { channel: 'email', kind: 'Hello', at: '2026-12-17T19:00:00Z', about: null, to: 'x' },
      push('2026-12-17T19:00:00Z', 'group', 'Rollers', 'b'),
      push('2026-12-17T19:00:00Z', 'group', 'Climbers', 'c'),
      push('2026-12-17T18:59:00Z', 'group', 'Rollers', 'd'),
      push('2026-12-17T18:59:00Z', 'direct', null, 'e'),
    ];
    expect(bundled(rows).map((group) => group.map((r) => r.to))).toEqual([
      ['a', 'b'],
      ['x'],
      ['c'],
      ['d'],
      ['e'],
    ]);
  });
});

describe('newestFirst', () => {
  it('puts 1.10 above 1.9 and a later build above an earlier one, an unknown version last', () => {
    const store = ['1.9 (55)', null, '1.10 (60)', '1.10 (58)', '1.2 (12)'];
    expect([...store].sort((a, b) => newestFirst('ios', a, b))).toEqual([
      '1.10 (60)',
      '1.10 (58)',
      '1.9 (55)',
      '1.2 (12)',
      null,
    ]);
    const web = ['2026-12-01T03:10', '2026-12-19T03:12', null, '2026-11-30T23:59'];
    expect([...web].sort((a, b) => newestFirst('home_screen', a, b))).toEqual([
      '2026-12-19T03:12',
      '2026-12-01T03:10',
      '2026-11-30T23:59',
      null,
    ]);
  });
});

describe('seenDay', () => {
  it('says today and yesterday by the Pacific day, not the UTC one', () => {
    // 6:30 PM Pacific on December 19 is already December 20 in UTC.
    const now = new Date('2026-12-20T02:30:00Z');
    expect(seenDay('2026-12-19T16:00:00Z', now)).toBe('today');
    expect(seenDay('2026-12-19T07:00:00Z', now)).toBe('yesterday');
    expect(seenDay('2026-12-17T20:00:00Z', now)).toBe('December 17');
  });
});
