/**
 * The arithmetic behind Admin → Stats → Experiments (20261201100000).
 *
 * Planning: people needed in each version to notice a change, at the usual
 * 95% confidence and 80% power. Results: the chance B does better than A,
 * from each version's Beta posterior (a uniform prior), by the normal
 * approximation, as PostHog reports it.
 */

/** The standard normal's cumulative distribution (Abramowitz and Stegun 7.1.26). */
export function normalCdf(z: number): number {
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/**
 * People needed in each version to notice the rate moving from `base` by
 * `change` (both shares, 0 to 1), or null when the change does not fit.
 */
export function peoplePerVersion(base: number, change: number): number | null {
  const after = base + change;
  if (change <= 0 || base < 0 || after > 1) return null;
  const zAlpha = 1.959964;
  const zBeta = 0.841621;
  const mean = (base + after) / 2;
  const n =
    (zAlpha * Math.sqrt(2 * mean * (1 - mean)) +
      zBeta * Math.sqrt(base * (1 - base) + after * (1 - after))) **
      2 /
    change ** 2;
  return Math.ceil(n);
}

/** Whole weeks to reach `perVersion` in both versions at `weekly` people a week. */
export function weeksNeeded(perVersion: number, weekly: number): number | null {
  if (weekly <= 0) return null;
  return Math.ceil((2 * perVersion) / weekly);
}

export interface Arm {
  /** Members who have had the goal's whole window. */
  finished: number;
  reached: number;
}

/** The chance B's real rate is above A's, 0 to 1. */
export function chanceBIsBetter(a: Arm, b: Arm): number {
  const moments = ({ finished, reached }: Arm) => {
    const alpha = 1 + reached;
    const beta = 1 + finished - reached;
    const total = alpha + beta;
    return {
      mean: alpha / total,
      variance: (alpha * beta) / (total * total * (total + 1)),
    };
  };
  const ma = moments(a);
  const mb = moments(b);
  return normalCdf((mb.mean - ma.mean) / Math.sqrt(ma.variance + mb.variance));
}

export type Verdict = 'too-early' | 'b-better' | 'a-better' | 'no-difference-yet';

/** At least two weeks and 30 a version before a winner, and then only at 95%. */
export function verdict(a: Arm, b: Arm, days: number): { verdict: Verdict; chance: number } {
  const chance = chanceBIsBetter(a, b);
  if (days < 14 || a.finished < 30 || b.finished < 30) return { verdict: 'too-early', chance };
  if (chance >= 0.95) return { verdict: 'b-better', chance };
  if (chance <= 0.05) return { verdict: 'a-better', chance };
  return { verdict: 'no-difference-yet', chance };
}
