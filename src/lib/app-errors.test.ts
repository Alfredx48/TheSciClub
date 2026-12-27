import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  noteError,
  noteShown,
  resetAppErrors,
  scrub,
  sourceOf,
  startAppErrors,
} from '@/lib/app-errors';

afterEach(() => {
  resetAppErrors();
  vi.useRealTimers();
});

// The owner, 2026-11-22: crashes for administrators, never who. Nothing a
// member typed or anything naming them leaves the phone in the message.
describe('the app reports its crashes', () => {
  it('takes addresses, ids, links and long numbers out of the message', () => {
    expect(scrub('Call (202) 555-0118')).toBe('Call <phone>');
    expect(
      scrub(
        'Could not load bo@example.com for 3f2b1c9e-1d2a-4b3c-8d4e-5f6a7b8c9d0e at https://x.supabase.co/rest/v1/members?id=eq.3f2b1c9e-1d2a-4b3c-8d4e-5f6a7b8c9d0e (code 4155551234)',
      ),
    ).toBe('Could not load <email> for <id> at https://x.supabase.co/rest/v1/members (code <n>)');
  });

  it('sends each crash once a load, in one batch, with its place in the code', () => {
    vi.useFakeTimers();
    const sent = vi.fn((_errors: unknown[]) => Promise.resolve());
    startAppErrors(sent);
    const error = new TypeError('x is undefined');
    error.stack = `TypeError: x is undefined\n    at f (${window.location.origin}/assets/home-abc.js:12:34)`;
    noteError('error', error);
    noteError('error', error);
    noteError('promise', new Error('Failed to fetch'));
    vi.advanceTimersByTime(3000);
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.mock.calls[0]?.[0]).toMatchObject([
      { kind: 'error', message: 'TypeError: x is undefined', source: 'assets/home-abc.js:12:34' },
    ]);
  });

  // The owner, 2026-12-04: errors members saw, counted too. A file's name is
  // the member's words, so it never leaves the phone.
  it('counts an error shown to a member, without the file’s name', () => {
    vi.useFakeTimers();
    const sent = vi.fn((_errors: unknown[]) => Promise.resolve());
    startAppErrors(sent);
    noteShown('photos', 'My scan for Dr Lee.pdf is not a photograph. Photographs only.');
    noteShown('photos', 'IMG_2041.HEIC is over 10MB. Try a smaller one.');
    noteShown('photos', 'There are no open photo slots.');
    noteShown('photos', 'There are no open photo slots.');
    vi.advanceTimersByTime(3000);
    expect(sent.mock.calls[0]?.[0]).toMatchObject([
      { kind: 'shown', source: 'photos', message: '<file> is not a photograph. Photographs only.' },
      { kind: 'shown', source: 'photos', message: '<file> is over 10MB. Try a smaller one.' },
      { kind: 'shown', source: 'photos', message: 'There are no open photo slots.' },
    ]);
  });

  // The privacy policy, 2026-12-21. The app's sentences that have somebody's words in them.
  it.each([
    [
      'Shared with Ana B. Cruz. Not sent to Bo Lee and Weekend riders: It was not shared.',
      'Not sent to some: It was not shared.',
    ],
    ['(555) 123-4567 is already on the list.', '<phone> is already on the list.'],
    [
      'Hill Rehab was approved, but Bo Lee was not made its org admin: try again.',
      '<name> was approved, but <name> was not made its org admin: try again.',
    ],
    [
      'Hill Rehab was saved, but its logo was not: too big.',
      '<name> was saved, but its logo was not: too big.',
    ],
    ['Hill Rehab declined your membership.', '<name> declined your membership.'],
    [
      'Fill your last room before starting another. Bo’s van has nothing in it yet.',
      'Fill your last room before starting another. <name> has nothing in it yet.',
    ],
    [
      '{Bo Lee} would go out as typed: use {first name}.',
      '<words> would go out as typed: use {first name}.',
    ],
    [
      'Bo at the hospital.heic could not be read. Take it out and add it again.',
      '<file> could not be read. Take it out and add it again.',
    ],
    [
      'Bo at the hospital is not a picture. Pictures only.',
      '<file> is not a picture. Pictures only.',
    ],
  ])('leaves out whose or which: %s', (shown, logged) => {
    vi.useFakeTimers();
    const sent = vi.fn((_errors: unknown[]) => Promise.resolve());
    startAppErrors(sent);
    noteShown('red line', shown);
    vi.advanceTimersByTime(3000);
    expect(sent.mock.calls[0]?.[0]).toMatchObject([{ message: logged }]);
  });

  it('finds the first line of the app’s own code in a stack', () => {
    expect(
      sourceOf(
        'Error\n at a (https://ext.example/x.js:1:1)\n at b (https://club.test/assets/a.js:2:3)',
        'https://club.test',
      ),
    ).toBe('assets/a.js:2:3');
  });
});

// The owner, 2026-12-09: "Can we make sure to log this as well as any other
// errors, which I have seen in red". A database change this copy of the app
// does not know is logged with the database's own words, the code first.
describe('the database’s own words behind a sentence', () => {
  it('logs a missing table or column, and an unknown code, once a load', async () => {
    vi.useFakeTimers();
    const sent = vi.fn((_errors: unknown[]) => Promise.resolve());
    startAppErrors(sent);
    const { describeError } = await import('@/lib/describe-error');
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const missing = { code: '42703', message: 'column members.nickname does not exist' };
    describeError(missing, 'Could not load your profile.');
    describeError(missing, 'Could not load your profile.');
    describeError({ code: 'XX000', message: 'something odd for sam@example.com' });
    consoleError.mockRestore();
    vi.advanceTimersByTime(3000);
    expect(sent.mock.calls[0]?.[0]).toMatchObject([
      {
        kind: 'database',
        source: 'out of step',
        message: '42703: column members.nickname does not exist',
      },
      { kind: 'database', source: 'unknown', message: 'XX000: something odd for <email>' },
    ]);
  });

  it('counts a line once, whichever counted it first', () => {
    vi.useFakeTimers();
    const sent = vi.fn((_errors: unknown[]) => Promise.resolve());
    startAppErrors(sent);
    noteShown('send', 'Not sent.');
    noteShown('red line', 'Not sent.');
    vi.advanceTimersByTime(3000);
    expect(sent.mock.calls[0]?.[0]).toMatchObject([{ kind: 'shown', source: 'send' }]);
    expect(sent.mock.calls[0]?.[0]).toHaveLength(1);
  });
});
