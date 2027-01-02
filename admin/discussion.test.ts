// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { ChangeComment } from './change-comments';
import { ALL_TALK, discussionThreads, forYouToAnswer, type Known } from './discussion';

const comment = (key: string, author: string, at: string, mine = false): ChangeComment => ({
  id: `${key}-${at}`,
  key,
  author,
  mine,
  body: 'words',
  at,
  photos: [],
});

// The owner, 2026-12-03: Discussion lists every change's comments, filtered by unanswered, to
// whom (whoever made the change) and by whom (whoever wrote one), each by first name.
describe('Discussion', () => {
  const known = new Map<string, Known>([
    ['aaaaaaaaaaaa', { key: 'aaaaaaaaaaaa', title: 'Surveys', by: 'Alfred', where: 'main' }],
    ['bbbbbbbbbbbb', { key: 'bbbbbbbbbbbb', title: 'Digest link', by: 'Wojtek', where: 'main' }],
    ['cccccccccccc', { key: 'cccccccccccc', title: 'History', by: 'Wojtek', where: 'tests' }],
  ]);
  const byChange = new Map([
    // Waits on Alfred: the reader asked last.
    ['aaaaaaaaaaaa', [comment('aaaaaaaaaaaa', 'Wojtek Example', '2026-12-03T10:00:00Z', true)]],
    // Waits on the reader.
    ['bbbbbbbbbbbb', [comment('bbbbbbbbbbbb', 'Claude', '2026-12-03T12:00:00Z')]],
    // Answered: the reader wrote after Ran.
    [
      'cccccccccccc',
      [
        comment('cccccccccccc', 'Ran', '2026-12-02T09:00:00Z'),
        comment('cccccccccccc', 'Wojtek Example', '2026-12-02T10:00:00Z', true),
      ],
    ],
    // Under a change the log no longer lists: still shown.
    ['dddddddddddd', [comment('dddddddddddd', 'Ajay', '2026-11-01T10:00:00Z')]],
  ]);
  const reader = 'Wojtek Example';
  const keys = (filter = ALL_TALK) =>
    discussionThreads(byChange, known, reader, filter).map((t) => t.change.key.slice(0, 1));

  it('filters by unanswered, to whom and by whom, newest talk first', () => {
    expect(keys()).toEqual(['b', 'a', 'c', 'd']);
    expect(keys({ ...ALL_TALK, unansweredOnly: true })).toEqual(['b', 'a']);
    expect(keys({ ...ALL_TALK, to: 'wojtek' })).toEqual(['b', 'c']);
    // The reader's own comments count as theirs by first name.
    expect(keys({ ...ALL_TALK, by: 'wojtek' })).toEqual(['a', 'c']);
    expect(keys({ unansweredOnly: true, to: 'alfred', by: 'wojtek' })).toEqual(['a']);
    expect(keys({ ...ALL_TALK, by: 'ajay' })).toEqual(['d']);

    // The banner counts only what waits on the reader.
    expect(forYouToAnswer(byChange, known, reader)).toBe(1);
    expect(forYouToAnswer('reading', known, reader)).toBe(0);
  });

  // The owner, 2026-12-04: a resolve button, with open and resolved comments apart.
  it('takes a resolved change out of what waits, until somebody writes after it', () => {
    const resolved = new Map([['bbbbbbbbbbbb', { by: 'You', at: '2026-12-03T13:00:00Z' }]]);
    const thread = () =>
      discussionThreads(byChange, known, reader, ALL_TALK, resolved).find(
        (t) => t.change.key === 'bbbbbbbbbbbb',
      );
    expect(thread()?.resolution).not.toBeNull();
    expect(thread()?.waiting).toBeNull();
    expect(forYouToAnswer(byChange, known, reader, resolved)).toBe(0);

    // A comment written after it was resolved opens it again, waiting on the reader.
    byChange.set('bbbbbbbbbbbb', [
      ...(byChange.get('bbbbbbbbbbbb') ?? []),
      comment('bbbbbbbbbbbb', 'Claude', '2026-12-03T14:00:00Z'),
    ]);
    expect(thread()?.resolution).toBeNull();
    expect(forYouToAnswer(byChange, known, reader, resolved)).toBe(1);
  });
});
