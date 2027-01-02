// @vitest-environment node
import { expect, it } from 'vitest';
import { aroundSpot, enoughAround } from './near';

it('opens the map around the nearest places, also across the date line', () => {
  const fiji = { latitude: -17.8, longitude: 178 };
  const samoa = { latitude: -13.8, longitude: -172 };
  const far = Array.from({ length: 12 }, (_, n) => ({ latitude: 50, longitude: n }));
  const [, , second, ...rest] = aroundSpot(fiji, [...far, samoa]);
  expect(second).toEqual({ latitude: -13.8, longitude: 188 });
  expect(rest).toHaveLength(11);
});

it('opens near the visitor with more than 5 organizations there, each counted once', () => {
  const here = { latitude: 37.8, longitude: -122.4 };
  const at = (id: number, more = {}) => ({ ...here, organization: { id: `${id}` }, ...more });
  const five = Array.from({ length: 5 }, (_, n) => at(n));
  const notOneMore = [
    at(4),
    at(10, { maker: true }),
    at(11, { office: true }),
    at(12, { latitude: 39.6 }),
    { organization: { id: '13' } },
  ];
  expect(enoughAround(here, [...five, ...notOneMore])).toBe(false);
  expect(enoughAround(here, [...five, at(14, { latitude: 39 })])).toBe(true);
});
