// @vitest-environment node
import { expect, it } from 'vitest';
import { aroundSpot } from './near';

it('opens the map around the nearest places, also across the date line', () => {
  const fiji = { latitude: -17.8, longitude: 178 };
  const samoa = { latitude: -13.8, longitude: -172 };
  const far = Array.from({ length: 12 }, (_, n) => ({ latitude: 50, longitude: n }));
  const [, , second, ...rest] = aroundSpot(fiji, [...far, samoa]);
  expect(second).toEqual({ latitude: -13.8, longitude: 188 });
  expect(rest).toHaveLength(11);
});
