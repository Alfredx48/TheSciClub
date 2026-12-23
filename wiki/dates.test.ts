import { describe, expect, it } from 'vitest';
import { nextWindow, today } from './dates';

const january = { opens: '2027-01-04', closes: '2027-01-29' };
const may = { opens: '2027-05-10', closes: '2027-06-18' };

describe('nextWindow', () => {
  it('counts both its first and its last day as open, and then gives the next one', () => {
    const at = (day: string) => nextWindow([may, january], day);
    expect(at('2027-01-03')).toEqual({ ...january, open: false });
    expect(at('2027-01-04')).toEqual({ ...january, open: true });
    expect(at('2027-01-29')).toEqual({ ...january, open: true });
    expect(at('2027-01-30')).toEqual({ ...may, open: false });
    expect(at('2027-06-19')).toBeNull();
  });
});

it('takes today from the reader’s own clock, not from UTC', () => {
  expect(today(new Date(2027, 0, 4, 23, 59))).toBe('2027-01-04');
  expect(today(new Date(2027, 0, 4, 0, 1))).toBe('2027-01-04');
});
