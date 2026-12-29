import { expect, it } from 'vitest';
import { hrefOf, type Page, pageInAddress } from './address';
import { isApart, rewrites } from './languages/apart';
import { LANGUAGE_IDS } from './languages/languages';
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

it('opens an organization in every other language, from the one file they share', () => {
  const rules = rewrites()
    .trim()
    .split('\n')
    .map((rule) => rule.split(' '));
  // Cloudflare reads 100 rules with a * at most.
  expect(rules.length).toBeLessThan(60);
  const page: Page = 'org=borp-adaptive-sports';
  expect(isApart(page)).toBe(true);
  expect(isApart('makers=')).toBe(false);
  for (const id of LANGUAGE_IDS.filter((one) => one !== 'en')) {
    const pathname = hrefOf(page, '', id);
    const rule = rules.find(([from = '']) => pathname.startsWith(from.replace('*', '')));
    expect(rule?.slice(1)).toEqual([`/${id}/page`, '200']);
    expect(pageInAddress({ pathname, search: '' })).toBe(page);
  }
});
