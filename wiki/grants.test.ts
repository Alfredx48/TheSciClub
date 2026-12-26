import { expect, it } from 'vitest';
import { ANYBODY, barsOf, fits, funderOf, type Grant, stackedWith, stateOf } from './grants';

const grant: Grant = {
  name: '',
  amount: '',
  short: '',
  pays: [],
  rules: { disability: '' },
  link: '',
};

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

it('puts a round in the twelve months from this one, posted or usual', () => {
  const at = (more: Partial<Grant>, day: string) =>
    barsOf({ ...grant, ...more }, day).map(({ from, to, sure }) => [
      Math.round(from * 1200) / 100,
      Math.round(to * 1200) / 100,
      sure,
    ]);
  // December is the first month, so January of the next year is the second.
  const january = { windows: [{ opens: '2027-01-01', closes: '2027-01-31' }] };
  expect(at(january, '2026-12-26')).toEqual([[1, 2, true]]);
  // Its days are over: the usual ones say when it comes again.
  const usual = { ...january, usual: [['01-01', '01-31']] as const };
  expect(at(usual, '2027-02-01')).toEqual([[11, 12, false]]);
  expect(at(usual, '2027-01-31')).toEqual([[0, 1, true]]);
  expect(at({ allYear: true, paused: true }, '2027-01-01')).toEqual([]);
});

it('offers a grant only to those who can have it', () => {
  const veterans = { ...grant, fit: { service: true } };
  expect(fits(veterans, { ...ANYBODY, person: 'adults' })).toBe(false);
  expect(fits(veterans, { ...ANYBODY, person: 'service' })).toBe(true);
  const idaho = { ...grant, fit: { states: ['ID'] } };
  expect(fits(idaho, { ...ANYBODY, state: 'CO' })).toBe(false);
  expect(fits(grant, { ...ANYBODY, state: 'Canada' })).toBe(false);

  const kelly = funderOf('kelly-brush');
  const [active] = kelly?.grants ?? [];
  const beside = kelly && active ? stackedWith(kelly, active, '2026-12-26') : [];
  const ids = beside.map(({ funder }) => funder.id);
  expect(ids).toEqual(expect.arrayContaining(['high-fives', 'gohawkeye']));
  // For kids and veterans only.
  expect(ids).not.toContain('athletes-helping-athletes');
  expect(ids).not.toContain('independence-fund');
});
