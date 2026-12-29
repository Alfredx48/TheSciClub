import { expect, it } from 'vitest';
import { isCounted } from './analytics';

it('counts visits at the wiki’s own address, and only after a yes where the law wants one', () => {
  const home = 'wiki.ablebodied.org';
  expect(isCounted(home, 'America/Los_Angeles', null)).toBe(true);
  expect(isCounted('ablebodied-wiki-preview.example.dev', 'America/Los_Angeles', 'yes')).toBe(
    false,
  );
  for (const zone of [
    'Europe/Warsaw',
    'Europe/London',
    'Atlantic/Canary',
    'Asia/Nicosia',
    undefined,
  ])
    expect([null, 'no' as const, 'yes' as const].map((to) => isCounted(home, zone, to))).toEqual([
      false,
      false,
      true,
    ]);
});
