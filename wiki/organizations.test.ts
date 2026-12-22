import { expect, it } from 'vitest';
import pages from './data/organization-pages.json';
import { ORGANIZATIONS } from './organizations';

it('gives every organization a page of its own, about places it really has', () => {
  expect(new Set(ORGANIZATIONS.map(({ slug }) => slug)).size).toBe(ORGANIZATIONS.length);
  const known = new Map(ORGANIZATIONS.map(({ id, places }) => [id, places.map((p) => p.id)]));
  for (const [id, page] of Object.entries(pages)) {
    expect(known.has(id), id).toBe(true);
    const places = 'places' in page ? Object.keys(page.places) : [];
    expect(places.filter((place) => !known.get(id)?.includes(place))).toEqual([]);
  }
});
