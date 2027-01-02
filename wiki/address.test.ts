// @vitest-environment node
import { expect, it } from 'vitest';
import { hrefOf, pageInAddress } from './address';
import { EVERY_ORGANIZATION } from './organizations';
import redirects from './public/_redirects?raw';

const at = (address: string) => pageInAddress(new URL(address, 'https://wiki.example'));

it('opens a page by its address, also one of the first kind, and the front page for no page', () => {
  expect(at(hrefOf('org=borp-adaptive-sports'))).toBe('org=borp-adaptive-sports');
  expect(at('/?org=borp-adaptive-sports')).toBe('org=borp-adaptive-sports');
  expect(at(hrefOf('camps='))).toBe('camps=');
  expect(at('/handcycle/bowhead-rx')).toBe('handcycle=bowhead-rx');
  expect(at('/maker/nobody')).toBe('makers=');
});

it("sends each of the old wiki's addresses once, to a page there is", () => {
  const rules = redirects
    .split('\n')
    .filter((line) => line.startsWith('/'))
    .map((line) => line.split(' '));
  expect(new Set(rules.map(([from]) => from)).size).toBe(rules.length);
  // Old addresses opened the front page while a rule with a * stood before theirs.
  const wide = rules.map(([from = '']) => from.includes('*'));
  expect(wide.lastIndexOf(false)).toBeLessThan(wide.indexOf(true));
  const here = rules
    .map(([, to = '']) => to.replace(/#.*/, '').replace('/:language', ''))
    .filter((to) => to.startsWith('/'));
  expect(here.length).toBeGreaterThan(200);
  expect(here.filter((to) => hrefOf(at(to)) !== to)).toEqual([]);
  const slugs = new Set(EVERY_ORGANIZATION.map(({ slug }) => `/org/${slug}`));
  expect(here.filter((to) => to.startsWith('/org/') && !slugs.has(to))).toEqual([]);
});
