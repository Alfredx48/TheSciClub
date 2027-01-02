// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { type ChangeComment, unanswered } from './change-comments';
import {
  type Change,
  changesSince,
  matchesFilter,
  notYet,
  type Release,
  shotSide,
  sinceOf,
} from './change-log';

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

    // UX changes (the owner, 2026-12-07): an entry marked so, or one with screenshots. A change
    // with no entry is not one.
    const shot = { label: 'Before: Chat, keyboard up', file: 'a.jpg' };
    const marked = change({ entry: { title: 'T', summary: '', shots: [], ux: true } });
    const pictured = change({ entry: { title: 'T', summary: '', shots: [shot] } });
    expect(
      [small, large, marked, pictured].filter((c) => matchesFilter(c, { ...any, ux: true })),
    ).toEqual([marked, pictured]);
    // Their sizes are either-or too; a UX change whose entry says no size is of none, and has a
    // pick of its own. A size asks for UX changes by itself.
    const huge = change({
      entry: { title: 'T', summary: '', shots: [], ux: true, uxSize: 'huge' },
    });
    const all = [small, large, marked, pictured, huge];
    expect(all.filter((c) => matchesFilter(c, { ...any, ux: true }))).toHaveLength(3);
    expect(all.filter((c) => matchesFilter(c, { ...any, ux: true, uxSizes: [0, 3] }))).toEqual([
      huge,
    ]);
    expect(all.filter((c) => matchesFilter(c, { ...any, uxSizes: [1, 2] }))).toEqual([]);
    expect(all.filter((c) => matchesFilter(c, { ...any, uxSizes: ['none'] }))).toEqual([
      marked,
      pictured,
    ]);
    // Its pictures pair up by the screen they name; "After joining" names no side.
    expect(shotSide(shot.label)).toEqual({ side: 'Before', screen: 'Chat, keyboard up' });
    expect(shotSide('After')).toEqual({ side: 'After', screen: '' });
    expect(shotSide('After joining').side).toBeNull();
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

// The owner, 2026-12-02: "add a section of unanswered comments". Whose answer a comment waits
// for is worked out from who made the change and who wrote last.
describe('the change log’s unanswered comments', () => {
  it('lists a change until whoever made it answers, the reader’s own to answer first', () => {
    let minute = 0;
    const said = (key: string, author: string, mine = false): ChangeComment => {
      minute += 1;
      const at = `2026-12-02T18:${String(minute).padStart(2, '0')}:00.000Z`;
      return { id: `${key}-${String(minute)}`, key, author, mine, body: 'Words', at, photos: [] };
    };
    const made = (key: string, by: string) => [key, { key, title: key, by }] as const;
    const changes = new Map([
      made('asked', 'Wojtek'),
      made('answered', 'Wojtek'),
      made('thanked', 'Alfred'),
      made('mine', 'Alfred'),
      made('note', 'Alfred'),
    ]);
    const comments = new Map([
      // Somebody asked about the reader's change.
      ['asked', [said('asked', 'Alfred Example')]],
      // The reader answered under their own change: settled. "You" is what a comment just
      // written is called, so the reader's own are known by `mine`, not by name.
      ['answered', [said('answered', 'Alfred Example'), said('answered', 'You', true)]],
      // Answered, then written under again: waiting on whoever made it once more.
      [
        'thanked',
        [
          said('thanked', 'Wojtek Example', true),
          said('thanked', 'alfred example'),
          said('thanked', 'Wojtek Example', true),
        ],
      ],
      // The reader asked about somebody else's change.
      ['mine', [said('mine', 'Wojtek Example', true)]],
      // Whoever made the change is the only one to have written under it.
      ['note', [said('note', 'Alfred Example')]],
      // A change the change log no longer lists.
      ['gone', [said('gone', 'Alfred Example')]],
    ]);

    const list = unanswered(comments, changes, ' Wojtek Example ');
    expect(list.map((each) => [each.change.key, each.yours, each.waitingOn])).toEqual([
      ['asked', true, 'Wojtek'],
      ['note', false, null],
      ['mine', false, 'Alfred'],
      ['thanked', false, 'Alfred'],
    ]);
    expect(list.find((each) => each.change.key === 'thanked')?.count).toBe(3);

    // To the one who made the other changes, those are theirs to answer; their own note is not.
    const other = unanswered(
      new Map([...comments].map(([key, all]) => [key, all.map((c) => ({ ...c, mine: !c.mine }))])),
      changes,
      'Alfred Example',
    );
    expect(other.filter((each) => each.yours).map((each) => each.change.key)).toEqual([
      'mine',
      'thanked',
    ]);
  });
});

describe('the change log’s New since, from a digest’s link', () => {
  it('reads the link’s UTC minute and lists what went live, staged and to tests after it once', () => {
    const now = Date.UTC(2026, 11, 3, 18, 0);
    expect(sinceOf('202612031507', now)?.toISOString()).toBe('2026-12-03T15:07:00.000Z');
    // Not a date the calendar has, not twelve digits, or not yet come.
    expect(sinceOf('202602310800', now)).toBeNull();
    expect(sinceOf('202612032460', now)).toBeNull();
    expect(sinceOf('2026120315', now)).toBeNull();
    expect(sinceOf(null, now)).toBeNull();
    expect(sinceOf('202612041507', now)).toBeNull();

    const since = new Date('2026-12-03T08:00:00Z');
    const old = change({ key: 'aaaaaaaaaaaa', sha: 'a1', at: '2026-12-02T20:00:00Z' });
    const released = change({ key: 'bbbbbbbbbbbb', sha: 'b1', at: '2026-12-02T21:00:00Z' });
    const onMain = change({ key: 'cccccccccccc', sha: 'c1', at: '2026-12-03T09:00:00Z' });
    const release = (over: Partial<Release>): Release => ({
      id: 'r',
      kind: 'release',
      at: '2026-12-02T23:00:00Z',
      day: '2026-12-02',
      week: '2026-11-30',
      changes: [],
      ...over,
    });
    const releases = [
      // Main since the release: by its own commits' times.
      release({ kind: 'pending', at: '2026-12-03T09:00:00Z', changes: [onMain, old] }),
      // Released after the digest, though made before it: all of it.
      release({ at: '2026-12-03T10:00:00Z', changes: [released] }),
      release({ at: '2026-12-02T23:00:00Z', changes: [old] }),
    ];
    const staged = change({ key: 'dddddddddddd', sha: 'd1', at: '2026-12-03T11:00:00Z' });
    const newOnTests = change({ key: 'eeeeeeeeeeee', sha: 'e1', at: '2026-12-03T12:00:00Z' });
    const oldOnTests = change({ key: 'ffffffffffff', sha: 'f1', at: '2026-12-01T12:00:00Z' });

    const lists = changesSince(since, releases, [staged], [newOnTests, oldOnTests, onMain]);
    expect(lists.live.map((c) => c.sha)).toEqual(['c1', 'b1']);
    expect(lists.staged.map((c) => c.sha)).toEqual(['d1']);
    // A change already listed as live is not listed again.
    expect(lists.tests.map((c) => c.sha)).toEqual(['e1']);
  });
});
