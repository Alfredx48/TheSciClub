import { expect, it } from 'vitest';
import { isCounted } from './analytics';

it('counts visits at the wiki’s own address, and nobody where the law wants a yes first', () => {
  const home = 'wiki.ablebodied.org';
  expect(isCounted(home, 'America/Los_Angeles')).toBe(true);
  expect(isCounted('ablebodied-wiki-preview.example.dev', 'America/Los_Angeles')).toBe(false);
  for (const zone of [
    'Europe/Warsaw',
    'Europe/London',
    'Atlantic/Canary',
    'Asia/Nicosia',
    undefined,
  ])
    expect(isCounted(home, zone)).toBe(false);
});
