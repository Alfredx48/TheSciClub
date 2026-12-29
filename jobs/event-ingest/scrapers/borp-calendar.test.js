import { describe, expect, it } from 'vitest';
import { borpEvents } from './borp-calendar.js';

const gym = [
  'James Kenney Community Center, 1720 Eighth St, Berkeley',
  '1720 Eighth St, Berkeley, CA',
];
const file = {
  built: 'Dec 26, 2026 04:07 PM',
  P: [
    ['Power Soccer', 'powersoccer', '3:00 PM', '6:30 PM', ...gym, 0, 'm'],
    ['Tournament', 'events', '10:00 AM', '5:00 PM', ...gym, 0, 's'],
    ['Chair Yoga', 'virtual', '12:00 PM', '1:00 PM', 'Online', '', 1, 'm'],
    [
      'Climbing',
      'climbing',
      '6:00 PM',
      '8:00 PM',
      'Gym, 1 A St, Berkeley',
      '1 A St, Berkeley, CA',
      0,
      'a',
    ],
  ],
  M: [
    { y: 2026, m: 11, n: 'December', s: [[28, 0, 1, 0, '', '']] },
    {
      y: 2027,
      m: 0,
      n: 'January',
      s: [
        [2, 0, 2, 0, '4:00 PM', ''],
        [5, 2, 3, 2, '', ''],
        [6, 3, 4, 0, '', ''],
      ],
    },
    {
      y: 2027,
      m: 2,
      n: 'March',
      s: [
        [13, 1, 5, 0, '', ''],
        [14, 1, 5, 0, '', ''],
      ],
    },
  ],
};
const read = (data) =>
  borpEvents(data, {
    fromDay: '2026-12-29',
    untilDay: '2027-04-28',
    options: { exclude_categories: ['climbing'] },
  });

describe('BORP’s calendar file', () => {
  it('reads each session at Pacific time, with its own start, status and both tournament days', () => {
    const events = read(file).map((e) => [e.external_id, e.start_time, e.end_time, e.status]);
    expect(events).toEqual([
      ['borp:2:2027-01-02', '2027-01-03T00:00:00.000Z', '2027-01-03T02:30:00.000Z', 'on'],
      ['borp:3:2027-01-05', '2027-01-05T20:00:00.000Z', '2027-01-05T21:00:00.000Z', 'cancelled'],
      ['borp:5:2027-03-13', '2027-03-13T18:00:00.000Z', '2027-03-14T01:00:00.000Z', 'on'],
      // The clocks changed that morning.
      ['borp:5:2027-03-14', '2027-03-14T17:00:00.000Z', '2027-03-15T00:00:00.000Z', 'on'],
    ]);
  });

  it('fails when the file’s layout changes, so it never looks like an empty calendar', () => {
    expect(() => read({ programs: [] })).toThrow('not laid out');
    const moved = { ...file, M: [{ y: 2027, m: 0, s: [[5, 99, 3, 0, '', '']] }] };
    expect(() => read(moved)).toThrow('cannot be read');
  });
});
