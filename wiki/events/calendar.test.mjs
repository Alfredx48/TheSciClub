import { expect, it } from 'vitest';
import { readIcs, readPage, readSquarespace, readTribe, repeats } from './calendar.mjs';
import { lineUp, titleKey } from './choose.mjs';

const range = { from: '2027-01-01', to: '2027-06-30' };
const calendar = (...lines) =>
  ['BEGIN:VCALENDAR', 'X-WR-TIMEZONE:America/Los_Angeles', ...lines, 'END:VCALENDAR'].join('\r\n');
const event = (...lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'].join('\r\n');

it('keeps the day and hour of the place, also of times in UTC and across the clock change', () => {
  const late = event('SUMMARY:Sled hockey', 'DTSTART:20270105T033000Z', 'DTEND:20270105T050000Z');
  const weekly = event(
    'SUMMARY:Handcycling',
    'DTSTART;TZID=America/Los_Angeles:20270307T180000',
    'RRULE:FREQ=WEEKLY;COUNT=3',
  );
  const zone = 'America/Los_Angeles';
  expect(readIcs(calendar(late, weekly), range)).toEqual([
    { title: 'Sled hockey', day: '2027-01-04', time: '19:30', zone },
    { title: 'Handcycling', day: '2027-03-07', time: '18:00', zone },
    { title: 'Handcycling', day: '2027-03-14', time: '18:00', zone },
    { title: 'Handcycling', day: '2027-03-21', time: '18:00', zone },
  ]);
  const page = JSON.stringify({
    website: { timeZone: 'America/Denver', baseUrl: 'https://example.org' },
    upcoming: [{ title: 'Camp', startDate: Date.parse('2027-02-02T05:00:00Z'), fullUrl: '/a' }],
  });
  expect(readSquarespace(page, range)).toEqual([
    {
      title: 'Camp',
      day: '2027-02-01',
      time: '22:00',
      link: 'https://example.org/a',
      zone: 'America/Denver',
    },
  ]);
});

it('leaves out a repeating event’s skipped, moved and cancelled dates', () => {
  const rule = event(
    'UID:1',
    'SUMMARY:Boccia',
    'DTSTART;TZID=America/New_York:20270104T100000',
    'RRULE:FREQ=WEEKLY;UNTIL=20270126T045959Z',
    'EXDATE;TZID=America/New_York:20270111T100000',
  );
  const moved = event(
    'UID:1',
    'SUMMARY:Boccia',
    'RECURRENCE-ID;TZID=America/New_York:20270118T100000',
    'DTSTART;TZID=America/New_York:20270119T110000',
  );
  const off = event('SUMMARY:Rugby', 'STATUS:CANCELLED', 'DTSTART:20270120T100000');
  expect(readIcs(calendar(rule, moved, off), range).map(({ day }) => day)).toEqual([
    '2027-01-04',
    '2027-01-25',
    '2027-01-19',
  ]);
});

it('repeats by the month, and does not guess at a rule it does not know', () => {
  expect(repeats('2027-01-31', 'FREQ=MONTHLY', '2027-06-01')).toEqual([
    '2027-01-31',
    '2027-03-31',
    '2027-05-31',
  ]);
  expect(repeats('2027-01-12', 'FREQ=MONTHLY;BYDAY=2TU', '2027-03-31')).toEqual([
    '2027-01-12',
    '2027-02-09',
    '2027-03-09',
  ]);
  expect(repeats('2027-01-29', 'FREQ=MONTHLY;BYDAY=-1FR', '2027-02-28')).toHaveLength(2);
  expect(repeats('2027-01-05', 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU,TH', '2027-01-22')).toEqual([
    '2027-01-05',
    '2027-01-07',
    '2027-01-19',
    '2027-01-21',
  ]);
  expect(repeats('2027-01-05', 'FREQ=MONTHLY;BYDAY=TU;BYSETPOS=1', '2027-06-01')).toBeNull();
});

it('ends an event of whole days on its last day', () => {
  const camp = event('SUMMARY:Camp', 'DTSTART;VALUE=DATE:20270212', 'DTEND;VALUE=DATE:20270215');
  expect(readIcs(calendar(camp), range)[0]).toEqual({
    title: 'Camp',
    day: '2027-02-12',
    end: '2027-02-14',
  });
  const tribe = JSON.stringify({
    events: [
      {
        title: 'A &#8211; B',
        start_date: '2027-02-12 00:00:00',
        end_date: '2027-02-12 23:59:59',
        all_day: true,
      },
    ],
  });
  expect(readTribe(tribe, range)).toEqual([{ title: 'A – B', day: '2027-02-12' }]);
  const page = `<script type="application/ld+json">{"@type":"SportsEvent","name":"Race","startDate":"2027-04-03T08:00:00-07:00","url":"/race"}</script>`;
  expect(readPage(page, range, 'https://example.org/events')).toEqual([
    { title: 'Race', day: '2027-04-03', time: '08:00', link: 'https://example.org/race' },
  ]);
});

it('shows nobody’s contact details, meeting links or private bookings', () => {
  const day = '2027-01-10';
  const shown = lineUp([
    { title: 'Yoga, call 555-010-1234 or me@example.org', day, place: 'https://zoom.example/j/1' },
    { title: 'Coffee hour', day, place: 'Zoom, meeting ID 123, passcode 9' },
    { title: 'Birthday of a member', day },
    { title: 'Board meeting', day },
  ]);
  expect(shown).toEqual([
    { title: 'Yoga, call or', days: [day] },
    { title: 'Coffee hour', days: [day] },
  ]);
});

it('holds back a title that nobody has read, and lets a read one’s new dates through', () => {
  const held = [];
  const shown = lineUp(
    [
      { title: 'Sled Hockey 2027!', day: '2027-01-10', link: 'https://example.org/a">there</a>' },
      { title: 'Something new', day: '2027-01-11' },
    ],
    { checked: new Set([titleKey('Sled hockey 2026')]), onNew: ({ title }) => held.push(title) },
  );
  expect(shown.map(({ title }) => title)).toEqual(['Sled Hockey 2027!']);
  expect(shown[0].link).toBe('https://example.org/a');
  expect(held).toEqual(['Something new']);
});
