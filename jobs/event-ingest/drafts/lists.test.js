import { describe, expect, it } from 'vitest';
import { borpWords, calendarWords, keptFindings } from './lists.js';

describe('comparing a source with all that was read from it', () => {
  it('gives the agent every calendar entry that can still have a date, and no old one', () => {
    const entry = (name, ...lines) =>
      ['BEGIN:VEVENT', ...lines, `SUMMARY:${name}`, 'DESCRIPTION:x', 'END:VEVENT'].join('\r\n');
    const words = calendarWords(
      [
        entry('Past', 'DTSTART:20261201T180000Z'),
        entry(
          'Ended series',
          'DTSTART:20250101T180000Z',
          'RRULE:FREQ=WEEKLY;UNTIL=20261201T000000Z',
        ),
        entry('Series', 'DTSTART:20250101T180000Z', 'RRULE:FREQ=WEEKLY'),
        entry('Moved date', 'RECURRENCE-ID:20270105T180000Z', 'DTSTART:20261220T180000Z'),
        entry('To come, folded', 'DTSTART;TZID=America/Los_Angeles:2027', ' 0109T100000'),
      ].join('\r\n'),
      '2026-12-29',
    );
    expect([...words.matchAll(/SUMMARY:(.*)/g)].map(([, name]) => name)).toEqual([
      'Series',
      'Moved date',
      'To come, folded',
    ]);
    expect(words).not.toContain('DESCRIPTION');
  });

  it('keeps BORP’s sessions the reading leaves out or could not place', () => {
    const file = {
      P: [['Climb', 'climbing', '6:00 PM']],
      M: [
        {
          y: 2027,
          m: 0,
          s: [
            [5, 0, 1, 0],
            [6, 9, 2, 0],
          ],
        },
      ],
    };
    expect(borpWords(file, '2026-12-29')).toBe(
      '2027-01-05 | 6:00 PM | Climb | climbing | status 0\n2027-01-06 |  | unknown program 9 |  | status 0',
    );
  });

  it('takes a missed event only with words of the source, and an extra one only of ours', () => {
    const answer = {
      missing: [
        { what: 'Chess', when: 'Jan 9', quote: 'Chess, every Saturday' },
        { what: 'Made up', when: 'Jan 9', quote: 'not there' },
      ],
      extra: [
        { what: 'Rugby', when: 'Jan 10', why: 'Not listed.' },
        { what: 'Nobody’s', when: 'Jan 10', why: 'Not listed.' },
      ],
    };
    const { missing, extra } = keptFindings(answer, 'Chess,  every Saturday', [{ title: 'Rugby' }]);
    expect(missing.map(({ what }) => what)).toEqual(['Chess']);
    expect(extra.map(({ what }) => what)).toEqual(['Rugby']);
  });
});
