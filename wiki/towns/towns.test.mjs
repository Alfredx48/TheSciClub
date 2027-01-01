import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { townCalled } from './towns';

const BERKELEY = { latitude: 37.9, longitude: -122.3 };
const LEEDS = { latitude: 53.8, longitude: -1.5 };

vi.stubGlobal('fetch', (address) =>
  Promise.resolve(
    new Response(readFileSync(path.join(import.meta.dirname, '../public', address), 'utf8')),
  ),
);

it('knows which place is meant, by its name, state or zip code', async () => {
  const called = async (words, near = BERKELEY, taken = false) => {
    const town = await townCalled(words, near, taken);
    return town && [town.city, town.region, town.country].filter(Boolean).join(', ');
  };
  // None of these was found, or all of a name at once: Paris was in Texas and in France.
  expect(await called('94610')).toBe('Oakland, CA, USA');
  expect(await called('Paris')).toBe('Paris, France');
  expect(await called('paris, tx')).toBe('Paris, TX, USA');
  expect(await called('Portland Maine')).toBe('Portland, ME, USA');
  expect(await called('near st louis')).toBe('St. Louis, MO, USA');
  expect(await called('Marin County')).toBe('Marin County, CA, USA');
  expect(await called('München')).toBe('Munich, Germany');
  expect(await called('Birmingham', null)).toBe('Birmingham, AL, USA');
  expect(await called('Birmingham', LEEDS)).toBe('Birmingham, UK');
  expect(await called('Truckee')).toBe('Truckee, CA, USA');
  expect(await called('Yosemite')).toBe('Yosemite National Park, CA, USA');
  expect(await called('Vail')).toBe('Vail, CO, USA');
  // On the way to San Diego, not in Mali.
  expect(await called('San')).toBeNull();
  // A small town, or a word in somebody's name.
  expect(await called('Freedom', BERKELEY, true)).toBeNull();
  expect(await called('Freedom PA', BERKELEY, true)).toBe('Freedom, PA, USA');
  expect(await called('qwerty')).toBeNull();
});
