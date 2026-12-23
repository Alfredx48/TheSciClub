import { expect, it } from 'vitest';
import pages from './data/organization-pages.json';
import { HANDCYCLES, handcycleOf, isStyle } from './handcycles';
import { MAKERS, makerOf, ORGANIZATIONS } from './organizations';

it('gives every organization a page of its own, about places it really has', () => {
  expect(new Set(ORGANIZATIONS.map(({ slug }) => slug)).size).toBe(ORGANIZATIONS.length);
  const known = new Map(ORGANIZATIONS.map(({ id, places }) => [id, places.map((p) => p.id)]));
  for (const [id, page] of Object.entries(pages)) {
    expect(known.has(id), id).toBe(true);
    const places = 'places' in page ? Object.keys(page.places) : [];
    expect(places.filter((place) => !known.get(id)?.includes(place))).toEqual([]);
  }
});

it('ties every handcycle to its type and maker, and what an organization has to its page', () => {
  expect(new Set(HANDCYCLES.map(({ slug }) => slug)).size).toBe(HANDCYCLES.length);
  expect(new Set(MAKERS.map(({ slug }) => slug)).size).toBe(MAKERS.length);
  expect(HANDCYCLES.filter(({ style, maker }) => !isStyle(style) || !makerOf(maker))).toEqual([]);
  const had = Object.values(pages).flatMap((page) => ('equipment' in page ? page.equipment : []));
  const cycles = had.flatMap((item) => ('cycle' in item ? String(item.cycle) : []));
  expect(cycles.length).toBeGreaterThan(0);
  expect(cycles.filter((slug) => !handcycleOf(slug))).toEqual([]);
});
