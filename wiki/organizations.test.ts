// @vitest-environment node
import { expect, it } from 'vitest';
import { pageInAddress } from './address';
import pages from './data/organization-pages.json';
import europe from './data/organization-pages-europe.json';
import { everyDetailsOf as detailsOf } from './every-details';
import { GAMES } from './games';
import { guidesFor } from './guide-search';
import { HANDCYCLES, handcycleOf, isStyle } from './handcycles';
import { EVERY_MAKER, makerOf } from './organization';
import { withExample } from './organization-pages';
import { EVERY_ORGANIZATION, matching } from './organizations';
import { SAID } from './said';
import { isOpen } from './sports';

it('gives every organization a page of its own, about places it really has', () => {
  expect(new Set(EVERY_ORGANIZATION.map(({ slug }) => slug)).size).toBe(EVERY_ORGANIZATION.length);
  const known = new Map(EVERY_ORGANIZATION.map(({ id, places }) => [id, places.map((p) => p.id)]));
  for (const [id, page] of Object.entries({ ...pages, ...europe })) {
    expect(known.has(id), id).toBe(true);
    const places = 'places' in page ? Object.keys(page.places) : [];
    expect(places.filter((place) => !known.get(id)?.includes(place))).toEqual([]);
  }
});

it('ties every handcycle to its type and maker, and what an organization has to its page', () => {
  expect(new Set(HANDCYCLES.map(({ slug }) => slug)).size).toBe(HANDCYCLES.length);
  expect(new Set(EVERY_MAKER.map(({ slug }) => slug)).size).toBe(EVERY_MAKER.length);
  expect(HANDCYCLES.filter(({ style, maker }) => !isStyle(style) || !makerOf(maker))).toEqual([]);
  const had = EVERY_ORGANIZATION.flatMap((one) =>
    (detailsOf(one).equipment ?? []).map((item) => ({ ...item, places: one.places })),
  );
  const cycles = had.flatMap(({ cycle }) => cycle ?? []);
  expect(had.filter(({ maker }) => maker && !makerOf(maker))).toEqual([]);
  // Which of its places have it: a park agency has a chair at some.
  expect(
    had.filter(({ at, places }) => at?.some((p) => !places.some(({ id }) => id === p))),
  ).toEqual([]);
  expect(cycles.length).toBeGreaterThan(0);
  expect(cycles.filter((slug) => !handcycleOf(slug))).toEqual([]);
  // "Quadrix", its model not known, said it had no picture, though its maker's page showed one.
  const quadrix = withExample({ name: 'Quadrix', style: 'Adaptive ATV', maker: 'quadrix' });
  expect(quadrix.picture).toBeTruthy();
  expect(quadrix.example).toMatch(/^Quadrix ./);
});

it('finds a maker in its sport and by its models, and shows only sports that have a guide', () => {
  const found = (kind: 'cycling' | null, words: string) =>
    matching(kind, words).map(({ organization }) => organization.slug);
  // A sport shows its makers too: Bowhead was missed when the map showed cycling only.
  expect(found('cycling', 'bowhead')).toContain('bowhead');
  expect(found(null, 'rogue')).toContain('bowhead');
  // "Kayak" found the one place with it in its name, and "monoski" none.
  expect(new Set(found(null, 'kayaks')).size).toBeGreaterThan(100);
  expect(found(null, 'Monoski Colorado').length).toBeGreaterThan(5);
  expect(matching(null, 'monoski colorado').filter(({ region }) => region !== 'CO')).toEqual([]);
  // "Tennis" showed every team and court sport, and then each table tennis club, by its name.
  expect(new Set(found(null, 'tennis'))).toContain('bay-area-wheelchair-tennis');
  expect(found(null, 'tennis')).not.toContain('gloucester-wheelchair-rugby-team');
  expect(found(null, 'tennis')).not.toContain('4s-tours-tennis-de-table');
  expect(found(null, 'Wheelchair tennis clubs near me')).toEqual(found(null, 'wheelchair tennis'));
  // Wheelchair basketball opened the map of every team and court sport: each game's page has its own.
  for (const { slug, activity, sport } of GAMES) {
    const its = matching(sport, '', activity);
    expect(its.length, slug).toBeGreaterThan(5);
    expect(its.filter(({ maker, id }) => maker === true || !SAID[activity]?.includes(id))).toEqual(
      [],
    );
    expect(pageInAddress(new URL(`https://wiki.example/sport/${slug}`))).toBe(`sport=${slug}`);
  }
  expect(guidesFor('wheelchair basketball')[0]?.page).toBe('sport=wheelchair-basketball');
  // A town with a sport in its name is still that town.
  expect(matching(null, 'long beach').every(({ city }) => city?.startsWith('Long'))).toBe(true);
  expect(guidesFor('monoski').map(({ page }) => page)).toEqual(
    expect.arrayContaining(['sport=snow', 'equipment=snow-mono-ski']),
  );
  expect(guidesFor('Denver')).toEqual([]);
  expect(
    matching(null, '').filter(
      ({ maker, office, sports }) => !maker && !office && !sports.some(isOpen),
    ),
  ).toEqual([]);
});
