import { expect, it } from 'vitest';
import pages from './data/organization-pages.json';
import { HANDCYCLES, handcycleOf, isStyle } from './handcycles';
import { withExample } from './organization-pages';
import {
  EVERY_MAKER,
  EVERY_ORGANIZATION,
  MAKERS,
  makerOf,
  matching,
  ORGANIZATIONS,
} from './organizations';

it('gives every organization a page of its own, about places it really has', () => {
  expect(new Set(EVERY_ORGANIZATION.map(({ slug }) => slug)).size).toBe(EVERY_ORGANIZATION.length);
  const known = new Map(EVERY_ORGANIZATION.map(({ id, places }) => [id, places.map((p) => p.id)]));
  for (const [id, page] of Object.entries(pages)) {
    expect(known.has(id), id).toBe(true);
    const places = 'places' in page ? Object.keys(page.places) : [];
    expect(places.filter((place) => !known.get(id)?.includes(place))).toEqual([]);
  }
});

it('ties every handcycle to its type and maker, and what an organization has to its page', () => {
  expect(new Set(HANDCYCLES.map(({ slug }) => slug)).size).toBe(HANDCYCLES.length);
  expect(new Set(EVERY_MAKER.map(({ slug }) => slug)).size).toBe(EVERY_MAKER.length);
  expect(HANDCYCLES.filter(({ style, maker }) => !isStyle(style) || !makerOf(maker))).toEqual([]);
  const had = Object.values(pages).flatMap((page) => ('equipment' in page ? page.equipment : []));
  const cycles = had.flatMap((item) => ('cycle' in item ? String(item.cycle) : []));
  expect(cycles.length).toBeGreaterThan(0);
  expect(cycles.filter((slug) => !handcycleOf(slug))).toEqual([]);
  // "Quadrix", its model not known, said it had no picture, though its maker's page showed one.
  const quadrix = withExample({ name: 'Quadrix', style: 'Adaptive ATV', maker: 'quadrix' });
  expect(quadrix.picture).toBeTruthy();
  expect(quadrix.example).toMatch(/^Quadrix ./);
});

it('shows handcycling and who makes handcycles, and keeps the other sports back', () => {
  const found = (kind: 'cycling' | null, words: string) =>
    matching(kind, words).map(({ organization }) => organization.slug);
  // A sport shows its makers too: Bowhead was missed when the map showed cycling only.
  expect(found('cycling', 'bowhead')).toContain('bowhead');
  expect(found(null, 'rogue')).toEqual(['bowhead']);
  expect(
    matching(null, '').filter(({ maker, sports }) => !maker && !sports.includes('cycling')),
  ).toEqual([]);
  expect(ORGANIZATIONS.length).toBeLessThan(EVERY_ORGANIZATION.length);
  expect(MAKERS.length).toBeLessThan(EVERY_MAKER.length);
});
