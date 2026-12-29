import { expect, it } from 'vitest';
import { heldTo } from './match.js';

it('leaves out what an organizer’s own calendar does not have that day', () => {
  const at = (day, title = 'Sit Fit') => ({ title, start_time: `2027-01-${day}T00:00:00.000Z` });
  const own = [at('19'), at('24'), at('26', 'Chair Yoga')];
  const other = (day) => at(day, 'Sit-Fit - online with Nathan');
  // On another organizer's calendar, with the first one's sign-up link: theirs on any day.
  expect(heldTo(other('26'), own, { passedOn: true })).toMatchObject({
    event: own[1],
    match: 'copy',
  });
  // On the hub, on a day its organizer took off: a person says.
  expect(heldTo(other('26'), own)).toMatchObject({ event: own[1], match: 'maybe', ask: false });
  expect(heldTo(other('24'), own)).toMatchObject({ event: own[1], match: 'copy', ask: true });
  expect(heldTo(at('26', 'Archery'), own.slice(0, 2))).toBeNull();
});
