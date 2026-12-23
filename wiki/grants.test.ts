import { expect, it } from 'vitest';
import { type Grant, stateOf } from './grants';

const grant: Grant = { name: '', amount: '', short: '', pays: [], who: [], link: '' };

it('says the next date, and puts a grant away once its last one has passed', () => {
  const at = (more: Partial<Grant>, day: string) => stateOf({ ...grant, ...more }, day);
  const twice = { deadlines: ['2027-10-31', '2027-04-30'] };
  expect(at(twice, '2027-04-30')).toMatchObject({ state: 'next', order: '2027-04-30' });
  expect(at(twice, '2027-05-01').order).toBe('2027-10-31');
  expect(at(twice, '2027-11-01').state).toBe('closed');

  const january = { windows: [{ opens: '2027-01-01', closes: '2027-01-30' }] };
  expect(at(january, '2026-12-31').state).toBe('next');
  expect(at(january, '2027-01-30').state).toBe('open');
  expect(at(january, '2027-01-31').state).toBe('closed');

  expect(at({ around: '2027-02' }, '2027-02-28').state).toBe('next');
  expect(at({ around: '2027-02' }, '2027-03-01').state).toBe('closed');
  expect(at({ ...january, paused: true }, '2027-01-02').state).toBe('closed');
});
