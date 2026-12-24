// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  chanceBIsBetter,
  normalCdf,
  peoplePerVersion,
  verdict,
  weeksNeeded,
} from '@/routes/admin/experiment-math';

describe('experiment arithmetic', () => {
  it('plans, weighs and calls a winner only when it should', () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 4);

    // 20% to 30% at 95% and 80%: the textbook 294 a version.
    expect(peoplePerVersion(0.2, 0.1)).toBe(294);
    expect(peoplePerVersion(0.95, 0.1)).toBeNull();
    expect(weeksNeeded(294, 20)).toBe(30);
    expect(weeksNeeded(294, 0)).toBeNull();

    // Equal results are a coin toss; a big gap is nearly certain, either way.
    expect(
      chanceBIsBetter({ finished: 50, reached: 10 }, { finished: 50, reached: 10 }),
    ).toBeCloseTo(0.5, 6);
    expect(
      chanceBIsBetter({ finished: 200, reached: 40 }, { finished: 200, reached: 80 }),
    ).toBeGreaterThan(0.99);
    expect(
      chanceBIsBetter({ finished: 200, reached: 80 }, { finished: 200, reached: 40 }),
    ).toBeLessThan(0.01);

    const big = { a: { finished: 200, reached: 40 }, b: { finished: 200, reached: 80 } };
    expect(verdict(big.a, big.b, 13).verdict).toBe('too-early');
    expect(verdict({ finished: 29, reached: 1 }, { finished: 29, reached: 20 }, 30).verdict).toBe(
      'too-early',
    );
    expect(verdict(big.a, big.b, 14).verdict).toBe('b-better');
    expect(verdict(big.b, big.a, 14).verdict).toBe('a-better');
    expect(
      verdict({ finished: 100, reached: 20 }, { finished: 100, reached: 23 }, 30).verdict,
    ).toBe('no-difference-yet');
  });
});
