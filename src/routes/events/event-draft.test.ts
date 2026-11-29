import { describe, expect, it } from 'vitest';
import {
  describeRepeat,
  describeWhen,
  draftFromEvent,
  type EventDraft,
  emptyDraft,
  halfAfter,
  hostOptions,
  mayChangeEvent,
  NO_ORGANIZATION,
  readDraft,
  readLink,
  readRepeat,
  readTime,
  readWhen,
  repeatLabels,
  timeText,
  wallTimeToIso,
  withHalf,
} from '@/routes/events/event-draft';
import { makeEvent, makeOrganization } from '@/test/factory';

const PACIFIC = 'America/Los_Angeles';
const NOW = new Date('2026-10-05T12:00:00Z');

function draft(overrides: Partial<EventDraft> = {}): EventDraft {
  return {
    ...emptyDraft('org-1'),
    title: 'Picnic',
    date: { month: '10', day: '20', year: '2026' },
    startTime: '12 pm',
    format: 'in_person',
    location: 'Lake Merritt',
    ...overrides,
  };
}

describe('who may', () => {
  // 20261012060000: an administrator may change an imported event; a member
  // who speaks for its organization still changes it on their own calendar.
  it('offers a scraped event to an administrator only', () => {
    const scraped = makeEvent({ handAdded: false, organizationId: 'org-1' });
    expect(mayChangeEvent(scraped, true, new Set())).toBe(true);
    expect(mayChangeEvent(scraped, false, new Set(['org-1']))).toBe(false);
  });

  it('offers a hand-added event to its organization and to administrators only', () => {
    const theirs = makeEvent({ handAdded: true, organizationId: 'org-1' });
    const community = makeEvent({
      handAdded: true,
      organizationId: null,
      hostName: 'The SCI Club',
    });
    expect(mayChangeEvent(theirs, false, new Set(['org-1']))).toBe(true);
    expect(mayChangeEvent(theirs, false, new Set(['org-2']))).toBe(false);
    expect(mayChangeEvent(community, false, new Set(['org-1']))).toBe(false);
    expect(mayChangeEvent(community, true, new Set())).toBe(true);
  });

  it('lists every organization for an administrator and only their own for anybody else', () => {
    const all = [makeOrganization({ id: 'org-1' }), makeOrganization({ id: 'org-2' })];
    expect(hostOptions(all, true, new Set()).map((o) => o.id)).toEqual(['org-1', 'org-2']);
    expect(hostOptions(all, false, new Set(['org-2'])).map((o) => o.id)).toEqual(['org-2']);
  });
});

// The owner, 2026-11-28: am and pm are buttons, and an end without one is
// the first such time after the start.
describe('the am and pm buttons', () => {
  it('puts the pressed half in place of any typed', () => {
    expect(withHalf('6:30', 'pm')).toBe('6:30 pm');
    expect(withHalf('6:30 a.m.', 'pm')).toBe('6:30 pm');
    expect(withHalf('7p', 'am')).toBe('7 am');
    expect(withHalf('', 'pm')).toBe('');
  });

  it('reads an end left without one as the first time after the start', () => {
    expect(halfAfter('8', { hour: 18, minute: 30 })).toBe('pm');
    expect(halfAfter('1', { hour: 11, minute: 0 })).toBe('pm');
    expect(halfAfter('11:30', { hour: 9, minute: 0 })).toBe('am');
    expect(halfAfter('12', { hour: 11, minute: 0 })).toBe('pm');
    // Said already, or nothing after it the same day: left alone.
    expect(halfAfter('8 am', { hour: 18, minute: 30 })).toBeNull();
    expect(halfAfter('6', { hour: 19, minute: 0 })).toBeNull();
    expect(halfAfter('20:00', { hour: 18, minute: 0 })).toBeNull();
  });
});

describe('readTime', () => {
  it.each([
    ['7pm', 19, 0],
    ['7 PM', 19, 0],
    ['7:30 pm', 19, 30],
    ['7.30 p.m.', 19, 30],
    ['12 pm', 12, 0],
    ['12:15 am', 0, 15],
    ['9a', 9, 0],
    ['19:00', 19, 0],
    ['0:30', 0, 30],
    ['noon', 12, 0],
    ['midnight', 0, 0],
  ])('reads %s', (text, hour, minute) => {
    expect(readTime(text)).toEqual({ kind: 'time', time: { hour, minute } });
  });

  it('asks for am or pm rather than guessing a morning', () => {
    expect(readTime('7:30')).toEqual({ kind: 'invalid', problem: 'Add am or pm.' });
  });

  it('refuses what is not a time', () => {
    expect(readTime('7:75 pm').kind).toBe('invalid');
    expect(readTime('13 pm').kind).toBe('invalid');
    expect(readTime('soon').kind).toBe('invalid');
    expect(readTime('  ')).toEqual({ kind: 'empty' });
  });

  it('shows a time back the way it reads', () => {
    expect(timeText(19, 5)).toBe('7:05 pm');
    expect(timeText(0, 0)).toBe('12:00 am');
    expect(timeText(12, 30)).toBe('12:30 pm');
  });
});

describe('wallTimeToIso', () => {
  it('reads a Pacific time in daylight saving and out of it', () => {
    expect(wallTimeToIso({ year: 2026, month: 7, day: 1 }, { hour: 18, minute: 30 }, PACIFIC)).toBe(
      '2026-07-02T01:30:00.000Z',
    );
    expect(
      wallTimeToIso({ year: 2026, month: 12, day: 1 }, { hour: 18, minute: 30 }, PACIFIC),
    ).toBe('2026-12-02T02:30:00.000Z');
  });

  it('settles on the right side of the November change', () => {
    // 1 November 2026 is the day the clocks go back; noon is in standard time.
    expect(wallTimeToIso({ year: 2026, month: 11, day: 1 }, { hour: 12, minute: 0 }, PACIFIC)).toBe(
      '2026-11-01T20:00:00.000Z',
    );
    // A first guess for 3 am lands in daylight time and is an hour out; only
    // the second correction gets it right.
    expect(wallTimeToIso({ year: 2026, month: 11, day: 1 }, { hour: 3, minute: 0 }, PACIFIC)).toBe(
      '2026-11-01T11:00:00.000Z',
    );
  });
});

describe('readLink', () => {
  it('gives a bare address its https and keeps a whole one', () => {
    expect(readLink('norcalsci.org/picnic')).toEqual({
      ok: true,
      url: 'https://norcalsci.org/picnic',
    });
    expect(readLink('http://example.org')).toEqual({ ok: true, url: 'http://example.org' });
    expect(readLink('')).toEqual({ ok: true, url: '' });
  });

  it('refuses anything a browser would run, or that is not an address', () => {
    expect(readLink('javascript:alert(1)').ok).toBe(false);
    expect(readLink('call us').ok).toBe(false);
  });
});

// The owner, 2026-11-28: events over more than one day, and an evening's
// end that is likely a wrong am or pm.
describe('when an event is', () => {
  it('reads an end earlier on the clock as the small hours, up to twelve hours on', () => {
    const late = readWhen(draft({ startTime: '9 pm', endTime: '1 am' }), NOW);
    expect(late).toMatchObject({ ok: true, minutes: 240 });
    expect(describeWhen(late)).toBe('Ends the next day at 1:00 am: 4 hours.');
  });

  it('refuses a thirteen-hour evening, offering the pm it likely meant', () => {
    expect(readWhen(draft({ startTime: '6:30 pm', endTime: '7:20 am' }), NOW)).toMatchObject({
      ok: false,
      fix: '7:20 pm',
    });
  });

  it('runs Friday to Sunday on the wall clock, across the clocks going back', () => {
    const weekend = draft({
      date: { month: '10', day: '30', year: '2026' },
      startTime: '9 am',
      endTime: '5 pm',
      multiDay: true,
      endDate: { month: '11', day: '1', year: '2026' },
    });
    const reading = readWhen(weekend, NOW);
    expect(reading).toMatchObject({
      ok: true,
      startTime: '2026-10-30T16:00:00.000Z',
      endTime: '2026-11-02T01:00:00.000Z',
      minutes: (2 * 24 + 8) * 60,
    });
    expect(describeWhen(reading)).toBe('Ends Sun, Nov 1 at 5:00 pm: 2 days 8 hours.');
    expect(
      readWhen({ ...weekend, endDate: { month: '10', day: '29', year: '2026' } }, NOW),
    ).toMatchObject({ ok: false, problem: 'The last day has to be after the first.' });
  });

  it('runs all day from the first midnight to the last day’s 23:59', () => {
    const camp = draft({
      allDay: true,
      multiDay: true,
      startTime: '',
      endDate: { month: '10', day: '22', year: '2026' },
    });
    const reading = readWhen(camp, NOW);
    expect(reading).toMatchObject({
      ok: true,
      allDay: true,
      startTime: '2026-10-20T07:00:00.000Z',
      endTime: '2026-10-23T06:59:00.000Z',
    });
    expect(describeWhen(reading)).toBe('All day, Tue, Oct 20 to Thu, Oct 22: 3 days.');
  });

  it('gives each day of a run its own hours, the event from the first start to the last end', () => {
    const camp = draft({
      date: { month: '12', day: '4', year: '2026' },
      startTime: '9 am',
      endTime: '5 pm',
      multiDay: true,
      endDate: { month: '12', day: '6', year: '2026' },
      ownHours: true,
      // Friday and Saturday take Starts and Ends; Sunday is typed.
      dayHours: [
        { start: '9 am', end: '5 pm' },
        { start: '9 am', end: '5 pm' },
        { start: '10 am', end: '2 pm' },
      ],
    });
    expect(readWhen(camp, NOW)).toMatchObject({
      ok: true,
      startTime: '2026-12-04T17:00:00.000Z',
      endTime: '2026-12-06T22:00:00.000Z',
      days: [
        { day: '2026-12-04', starts: '09:00', ends: '17:00' },
        { day: '2026-12-05', starts: '09:00', ends: '17:00' },
        { day: '2026-12-06', starts: '10:00', ends: '14:00' },
      ],
    });
    expect(
      readWhen(
        {
          ...camp,
          dayHours: [
            { start: '9 am', end: '5 pm' },
            { start: '3 pm', end: '1 pm' },
          ],
        },
        NOW,
      ),
    ).toMatchObject({ ok: false, problem: 'Sat, Dec 5: it has to end after it starts.' });
  });

  it('will not repeat a date more often than it lasts', () => {
    const camp = draft({
      endTime: '5 pm',
      multiDay: true,
      endDate: { month: '10', day: '22', year: '2026' },
    });
    expect(readDraft({ ...camp, repeat: 'daily' }, { isNew: true, now: NOW })).toMatchObject({
      ok: false,
    });
    expect(readDraft({ ...camp, repeat: 'weekly' }, { isNew: true, now: NOW })).toMatchObject({
      ok: true,
    });
  });
});

describe('readDraft', () => {
  it('turns a filled form into what save_event takes, in Pacific time', () => {
    const reading = readDraft(draft({ endTime: '3 pm', url: 'norcalsci.org' }), {
      isNew: true,
      now: NOW,
    });
    expect(reading).toEqual({
      ok: true,
      payload: {
        organizationId: 'org-1',
        hostName: '',
        title: 'Picnic',
        description: '',
        startTime: '2026-10-20T19:00:00.000Z',
        endTime: '2026-10-20T22:00:00.000Z',
        format: 'in_person',
        location: 'Lake Merritt',
        city: '',
        state: null,
        url: 'https://norcalsci.org',
        registrationUrl: '',
      },
      repeat: null,
      allDay: false,
      days: null,
      meetingUrl: '',
      postalCode: '',
    });
  });

  // The owner, 2026-11-06: a one-off being changed can be made to repeat.
  it('reads Repeats when changing only where it may repeat', () => {
    const weekly = draft({ repeat: 'weekly' });
    expect(readDraft(weekly, { isNew: false, now: NOW })).toMatchObject({ ok: true, repeat: null });
    expect(readDraft(weekly, { isNew: false, mayRepeat: true, now: NOW })).toMatchObject({
      ok: true,
      repeat: { unit: 'week', every: 1 },
    });
  });

  // The owner, 2026-11-06: a video call link of its own.
  it('reads a video call link for an online or hybrid event, https only', () => {
    const online = (meetingUrl: string) =>
      readDraft(draft({ format: 'online', location: '', meetingUrl }), { isNew: true, now: NOW });
    expect(online('zoom.us/j/123')).toMatchObject({
      ok: true,
      meetingUrl: 'https://zoom.us/j/123',
    });
    expect(online('  ')).toMatchObject({ ok: true, meetingUrl: '' });
    expect(online('http://zoom.us/j/123')).toEqual({
      ok: false,
      problem: 'The video call link has to be a web address starting with https://.',
    });
    expect(online('not a link')).toMatchObject({ ok: false });
    // In person keeps none, whatever was typed while it was online.
    expect(
      readDraft(draft({ format: 'in_person', meetingUrl: 'https://zoom.us/j/1' }), {
        isNew: true,
        now: NOW,
      }),
    ).toMatchObject({ ok: true, meetingUrl: '' });
    expect(draftFromEvent(makeEvent({ meetingUrl: 'https://meet.google.com/x' })).meetingUrl).toBe(
      'https://meet.google.com/x',
    );
  });

  it("sends the event's own state, so an address away from its host's can be found", () => {
    const reading = readDraft(draft({ city: 'Reno', state: 'NV' }), { isNew: true, now: NOW });
    expect(reading.ok && reading.payload.state).toBe('NV');
  });

  it("starts from the host's state, and an event's own when changing it", () => {
    expect(emptyDraft('org-1', 'CA').state).toBe('CA');
    expect(emptyDraft(null).state).toBe('');
    expect(draftFromEvent(makeEvent({ state: 'OR' })).state).toBe('OR');
  });

  it('carries an end earlier on the clock into the next morning', () => {
    const reading = readDraft(draft({ startTime: '9 pm', endTime: '1 am' }), {
      isNew: true,
      now: NOW,
    });
    expect(reading.ok && reading.payload.endTime).toBe('2026-10-21T08:00:00.000Z');
  });

  it('needs a host named when no organization hosts it', () => {
    expect(readDraft(draft({ host: NO_ORGANIZATION }), { isNew: true, now: NOW })).toEqual({
      ok: false,
      problem: 'Say who is hosting it.',
    });
    const named = readDraft(draft({ host: NO_ORGANIZATION, hostName: ' The SCI Club ' }), {
      isNew: true,
      now: NOW,
    });
    expect(named.ok && named.payload).toMatchObject({
      organizationId: null,
      hostName: 'The SCI Club',
    });
  });

  it('starts with nothing chosen when there is more than one host to choose', () => {
    expect(readDraft({ ...draft(), host: '' }, { isNew: true, now: NOW })).toEqual({
      ok: false,
      problem: 'Choose who is hosting it.',
    });
  });

  it('refuses a new event in the past but lets an old one be corrected', () => {
    const past = draft({ date: { month: '9', day: '1', year: '2026' } });
    expect(readDraft(past, { isNew: true, now: NOW })).toEqual({
      ok: false,
      problem: 'That time has already passed.',
    });
    expect(readDraft(past, { isNew: false, now: NOW }).ok).toBe(true);
  });

  it('asks where an in-person event is, and not an online one', () => {
    expect(readDraft(draft({ location: ' ' }), { isNew: true, now: NOW })).toEqual({
      ok: false,
      problem: 'Say where it is.',
    });
    expect(readDraft(draft({ location: '', format: 'online' }), { isNew: true, now: NOW }).ok).toBe(
      true,
    );
  });

  it('says which time is wrong', () => {
    expect(readDraft(draft({ endTime: '4:30' }), { isNew: true, now: NOW })).toEqual({
      ok: false,
      problem: 'Ends: Add am or pm.',
    });
  });
});

describe('draftFromEvent', () => {
  it('shows an event back as it was typed, in its own zone', () => {
    const event = makeEvent({
      handAdded: true,
      organizationId: null,
      hostName: 'The SCI Club',
      startTime: '2026-10-20T19:00:00.000Z',
      endTime: '2026-10-20T22:00:00.000Z',
      timezone: PACIFIC,
    });
    expect(draftFromEvent(event)).toMatchObject({
      host: NO_ORGANIZATION,
      hostName: 'The SCI Club',
      date: { month: '10', day: '20', year: '2026' },
      startTime: '12:00 pm',
      endTime: '3:00 pm',
    });
  });
});

describe('daylight-saving boundaries', () => {
  it.each([
    { startTime: '2:30 am', endTime: '' },
    { startTime: '1:30 am', endTime: '2:30 am' },
  ])('rejects a nonexistent start or end (%o)', (times) => {
    const reading = readDraft(draft({ date: { year: '2027', month: '3', day: '14' }, ...times }), {
      isNew: true,
      now: NOW,
    });
    expect(reading.ok).toBe(false);
    if (!reading.ok) expect(reading.problem).toMatch(/clock.*forward/i);
  });
  it('rejects a nonexistent end on the following morning', () => {
    expect(
      readDraft(
        draft({
          date: { year: '2027', month: '3', day: '13' },
          startTime: '11 pm',
          endTime: '2:30 am',
        }),
        { isNew: true, now: NOW },
      ).ok,
    ).toBe(false);
  });
  it('chooses the first occurrence of a repeated autumn time', () => {
    expect(wallTimeToIso({ year: 2027, month: 11, day: 7 }, { hour: 1, minute: 30 }, PACIFIC)).toBe(
      '2027-11-07T08:30:00.000Z',
    );
  });
});

describe('repeats', () => {
  // 20 October 2026 is the third Tuesday of the month.
  const FIRST = '2026-10-20';

  it('names Weekly and Monthly for the date, as Google Calendar does', () => {
    const labels = repeatLabels(FIRST);
    expect(labels.none).toBe('Does not repeat');
    expect(labels.daily).toBe('Daily');
    expect(labels.weekly).toBe('Weekly on Tuesday');
    expect(labels.monthly).toBe('Monthly on the third Tuesday');
    expect(labels.custom).toBe('Custom…');
    expect(repeatLabels(null).weekly).toBe('Weekly');
  });

  it('does not repeat unless asked, and never ends for Daily, Weekly and Monthly', () => {
    expect(readRepeat(draft(), FIRST)).toEqual({ ok: true, rule: null });
    expect(readRepeat(draft({ repeat: 'weekly' }), FIRST)).toEqual({
      ok: true,
      rule: { unit: 'week', every: 1, endsOn: null, endsAfter: null },
    });
    expect(readRepeat(draft({ repeat: 'monthly' }), FIRST)).toEqual({
      ok: true,
      rule: { unit: 'month', every: 1, endsOn: null, endsAfter: null },
    });
  });

  it('reads Custom: every N, and ending never, on a date or after a count', () => {
    const custom = draft({ repeat: 'custom', repeatEvery: '2', repeatUnit: 'week' });
    expect(readRepeat(custom, FIRST)).toEqual({
      ok: true,
      rule: { unit: 'week', every: 2, endsOn: null, endsAfter: null },
    });
    expect(readRepeat({ ...custom, repeatEnd: 'on', repeatUntil: '2026-12-31' }, FIRST)).toEqual({
      ok: true,
      rule: { unit: 'week', every: 2, endsOn: '2026-12-31', endsAfter: null },
    });
    expect(readRepeat({ ...custom, repeatEnd: 'after', repeatCount: '6' }, FIRST)).toEqual({
      ok: true,
      rule: { unit: 'week', every: 2, endsOn: null, endsAfter: 6 },
    });
  });

  it('says what is wrong with a Custom repeat, in the bounds the database keeps', () => {
    const custom = draft({ repeat: 'custom' });
    expect(readRepeat({ ...custom, repeatEvery: '0' }, FIRST)).toMatchObject({ ok: false });
    expect(readRepeat({ ...custom, repeatEvery: '31' }, FIRST)).toMatchObject({ ok: false });
    expect(readRepeat({ ...custom, repeatEvery: 'two' }, FIRST)).toMatchObject({ ok: false });
    expect(readRepeat({ ...custom, repeatEnd: 'on', repeatUntil: '' }, FIRST)).toEqual({
      ok: false,
      problem: 'Ends on: choose the last date.',
    });
    expect(readRepeat({ ...custom, repeatEnd: 'on', repeatUntil: FIRST }, FIRST)).toEqual({
      ok: false,
      problem: 'Ends on: choose a date after the first one.',
    });
    expect(readRepeat({ ...custom, repeatEnd: 'after', repeatCount: '1' }, FIRST)).toMatchObject({
      ok: false,
    });
  });

  it('is part of reading a new event, and ignored when changing one', () => {
    const weekly = draft({ repeat: 'weekly' });
    const adding = readDraft(weekly, { isNew: true, now: NOW });
    expect(adding.ok && adding.repeat).toEqual({
      unit: 'week',
      every: 1,
      endsOn: null,
      endsAfter: null,
    });
    const changing = readDraft(weekly, { isNew: false, now: NOW });
    expect(changing.ok && changing.repeat).toBeNull();
    expect(
      readDraft(draft({ repeat: 'custom', repeatEvery: '0' }), { isNew: true, now: NOW }),
    ).toMatchObject({
      ok: false,
    });
  });

  it('reads the choice back in a sentence', () => {
    expect(describeRepeat({ unit: 'week', every: 1, endsOn: null, endsAfter: null }, FIRST)).toBe(
      'Every Tuesday, with no end date. Delete a date and the ones after it to stop.',
    );
    expect(describeRepeat({ unit: 'month', every: 1, endsOn: null, endsAfter: 6 }, FIRST)).toBe(
      'The third Tuesday of every month, 6 times in all.',
    );
    expect(
      describeRepeat({ unit: 'week', every: 2, endsOn: '2026-12-31', endsAfter: null }, FIRST),
    ).toBe('Every 2 weeks on Tuesday, until December 31, 2026.');
    expect(describeRepeat({ unit: 'day', every: 3, endsOn: null, endsAfter: null }, FIRST)).toMatch(
      /^Every 3 days, with no end date/,
    );
  });
});
