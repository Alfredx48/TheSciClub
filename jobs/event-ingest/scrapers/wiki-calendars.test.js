import { expect, it } from 'vitest';
import { notInOtherFeeds } from '../ingest.js';
import { clubEvents } from './wiki-calendars.js';

const club = { name: 'A Club', where: 'Denver, CO', link: 'https://example.org' };

it('keeps the hour there, across the clock change and where the calendar names no zone', () => {
  const events = clubEvents('ORG-1', club, [
    { title: 'Rugby 1', day: '2027-03-13', time: '18:00', place: 'Main gym' },
    {
      title: 'Rugby 2',
      day: '2027-03-14',
      time: '18:00',
      place: 'Main gym',
      zone: 'Europe/Lisbon',
    },
    {
      title: 'Race',
      day: '2027-03-14',
      time: '18:00',
      place: 'Reno, NV',
      zone: 'America/New_York',
    },
    { title: 'Camp', day: '2027-03-13', end: '2027-03-14' },
  ]);
  expect(events.map(({ start_time }) => start_time)).toEqual([
    '2027-03-14T01:00:00.000Z',
    '2027-03-15T00:00:00.000Z',
    '2027-03-14T22:00:00.000Z',
    '2027-03-13T07:00:00.000Z',
  ]);
  expect(events[3]).toMatchObject({ all_day: true, end_time: '2027-03-15T05:59:00.000Z' });
  // A venue's name alone could be anywhere.
  expect(events[0].location).toBe('Main gym, CO');
});

it('leaves an event to the feed that has it, and keeps one id when its hour changes', () => {
  const [six] = clubEvents('ORG-1', club, [{ title: 'Yoga', day: '2027-01-05', time: '18:00' }]);
  const [seven] = clubEvents('ORG-1', club, [{ title: 'Yoga', day: '2027-01-05', time: '19:00' }]);
  expect(seven.external_id).toBe(six.external_id);
  const elsewhere = { host_name: 'a club', start_time: '2027-01-06T01:00:00+00:00' };
  expect(notInOtherFeeds([six, seven], [elsewhere])).toEqual([seven]);
});
