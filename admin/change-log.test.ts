import { describe, expect, it } from 'vitest';
import { type Change, matchesFilter, notYet, type Release } from './change-log';

const change = (over: Partial<Change>): Change => ({
  sha: 'abc1234',
  key: '0123456789ab',
  by: 'Wojtek',
  at: '2026-11-30T18:00:00.000Z',
  title: 'Chat scrolls to your own message',
  surface: 'Chat',
  ...over,
});

describe('the change log’s search and filters', () => {
  it('keeps a change only if it is by that person, of a chosen size, and has every word typed', () => {
    const small = change({ size: { lines: 12, surfaces: ['Chat'] } });
    // 60 lines is medium; across three surfaces it is one size up: large.
    const large = change({
      by: 'Alfred',
      title: 'Events can be cancelled',
      entry: { title: 'Cancel a date', summary: 'It stays on the calendar.', shots: [] },
      prompts: ['Let an organizer call off one date'],
      size: { lines: 60, surfaces: ['Events', 'Home', 'Chat'] },
    });
    const unsized = change({ title: 'An old change' });
    const any = { words: '', sizes: [], by: null };

    expect([small, large, unsized].filter((c) => matchesFilter(c, any))).toHaveLength(3);
    expect(matchesFilter(small, { ...any, by: 'Alfred' })).toBe(false);
    expect(matchesFilter(large, { ...any, by: 'Alfred' })).toBe(true);

    // Sizes are either-or; a change of unknown size is of none.
    expect(matchesFilter(small, { ...any, sizes: [2] })).toBe(false);
    expect(matchesFilter(large, { ...any, sizes: [2] })).toBe(true);
    expect(matchesFilter(small, { ...any, sizes: [0, 2] })).toBe(true);
    expect(matchesFilter(unsized, { ...any, sizes: [0, 1, 2, 3] })).toBe(false);

    // Every word, in any order and any case, from its title, summary, surfaces or prompts.
    expect(matchesFilter(large, { ...any, words: '  CALENDAR cancel ' })).toBe(true);
    expect(matchesFilter(large, { ...any, words: 'organizer home' })).toBe(true);
    expect(matchesFilter(large, { ...any, words: 'calendar scrolls' })).toBe(false);
    expect(matchesFilter(large, { words: 'cancel', sizes: [2], by: 'Wojtek' })).toBe(false);
  });
});

// Staging is the queue for main (the owner, 2026-12-01): a staged change leaves On tests for the
// Staged tab, and leaves Staged once it is released.
describe('the change log’s On tests and Staged', () => {
  it('lists a change in one place only: On tests, Staged or On main', () => {
    const testsOnly = change({ key: 'aaaaaaaaaaaa' });
    const queued = change({ key: 'bbbbbbbbbbbb' });
    const released = change({ key: 'cccccccccccc' });
    const releases: Release[] = [
      { id: 'r', kind: 'release', at: '', day: '', week: '', changes: [released] },
    ];
    const staged = notYet([queued, released], releases, []);
    expect(staged).toEqual([queued]);
    expect(notYet([testsOnly, queued, released], releases, staged)).toEqual([testsOnly]);
  });
});
