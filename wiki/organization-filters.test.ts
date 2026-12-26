// @vitest-environment node
import { expect, it } from 'vitest';
import { NO_FILTERS } from './filters';
import { costsIn, passes } from './organization-filters';
import { ORGANIZATIONS } from './organizations';

it('calls nothing free that is not, and keeps what is not known apart', () => {
  expect(costsIn(['All services we provide are free.'])).toEqual(['free']);
  expect(costsIn(['Free for veterans; scholarships'])).toEqual(['veterans', 'help']);
  expect(costsIn(['Cycling $25, or free with your own bike'])).toEqual(['partly']);
  expect(costsIn(['Demo days free; equipment sold'])).toEqual(['partly']);
  expect(costsIn(['$5, a guest or helper comes free'])).toEqual(['paid']);
  expect(costsIn(['Custom pricing; no scholarships for custom adventures'])).toEqual(['paid']);
  expect(costsIn([])).toEqual(['unknown']);
  // One that says nothing is left out by every other choice, and found by this one.
  const none = ORGANIZATIONS.filter((one) =>
    passes(one, null, { ...NO_FILTERS, costs: ['unknown'] }),
  );
  expect(none.length).toBeGreaterThan(0);
  const other = { ...NO_FILTERS, costs: ['free', 'partly', 'paid', 'veterans', 'help'] as const };
  expect(none.filter((one) => passes(one, null, other))).toEqual([]);
  // Without the clubs, nobody else is left out.
  const rest = ORGANIZATIONS.filter((one) => passes(one, null, { ...NO_FILTERS, noClubs: true }));
  expect(rest).toEqual(ORGANIZATIONS.filter(({ club }) => !club));
  expect(rest.length).toBeGreaterThan(0);
});
