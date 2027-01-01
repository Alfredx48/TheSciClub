import { expect, it } from 'vitest';
import { groupTaps } from './trial-analytics-spots';

it('groups nearby taps across cell edges without mixing scrolling and fixed controls', () => {
  const point = { x: 0.2, y: 48, count: 3, fixed: false };
  const points = [{ ...point, x: 0.16, count: 1, y: 47 }, point, { ...point, fixed: true }];
  expect(groupTaps(points, 400)).toEqual([
    { ...point, fixed: true },
    { ...point, count: 4 },
  ]);
  expect(groupTaps(points, 1000).map((p) => p.count)).toEqual([1, 3, 3]);
});
