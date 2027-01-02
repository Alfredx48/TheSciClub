import { expect, test } from 'vitest';
import { nameThere } from './sport-there';

const said = (note: string) => ({ note, link: 'https://example.org/', about: [note] });

test('an organization is named only for the sports its page says it has', () => {
  expect(nameThere('shooting', said('Archery clinics.'))).toBe('Archery');
  expect(nameThere('shooting', said('Air rifle every week.'))).toBe('Shooting');
  expect(nameThere('shooting', said('Archery and air rifle.'))).toBe('Archery and shooting');
  expect(nameThere('fishing', said('Deer hunts from accessible blinds.'))).toBe('Hunting');
  // Nothing said of it there: what most of them have, or what the page says of itself.
  expect(nameThere('fishing')).toBe('Fishing');
  expect(nameThere('shooting', undefined, ['Blowgun and boccia.'])).toBe('Blowgun');
});
