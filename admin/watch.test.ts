import { describe, expect, it } from 'vitest';
import { bundled } from './watch';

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
