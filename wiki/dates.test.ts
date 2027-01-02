// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { nextWindow, timeWords, today } from './dates';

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

it('writes times of day one way and leaves other numbers alone', () => {
  expect(timeWords('Fridays 6-9 PM')).toBe('Fridays 6 to 9 pm');
  expect(timeWords('10AM to 2 p.m.')).toBe('10 am to 2 pm');
  expect(timeWords('7:30 am-9:30 PM, ages 6-12')).toBe('7:30 am to 9:30 pm, ages 6-12');
  expect(timeWords('Saturdays from 10 am, call 510-848-2930')).toBe(
    'Saturdays from 10 am, call 510-848-2930',
  );
});
