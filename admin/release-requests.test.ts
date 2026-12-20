import { expect, it } from 'vitest';
import { type ReleaseSpeedRow, requestBars } from './release-requests';

const row = (over: Partial<ReleaseSpeedRow>): ReleaseSpeedRow => ({
  checked_at: '2026-12-19T10:20:00+00:00',
  ref: 'origin/tests',
  release: null,
  commit: 'abc1234',
  baseline: false,
  screen: 'Opening Home',
  requests: 10,
  cpu_ms: 100,
  script_kb: 200,
  settled_ms: 1000,
  ...over,
});

it('takes each release from its latest night, and tests only from the latest night', () => {
  const night1 = '2026-12-18T10:20:00+00:00';
  const night2 = '2026-12-19T10:20:00+00:00';
  const bars = requestBars(
    [
      row({
        checked_at: night1,
        ref: 'release-2026-12-17T0400',
        release: '2026-12-17T04:00',
        baseline: true,
        requests: 9,
      }),
      row({
        checked_at: night1,
        ref: 'release-2026-12-18T0400',
        release: '2026-12-18T04:00',
        requests: 11,
      }),
      row({ checked_at: night1, requests: 15 }),
      // The next night the second release is the baseline, timed again.
      row({
        checked_at: night2,
        ref: 'release-2026-12-18T0400',
        release: '2026-12-18T04:00',
        baseline: true,
        requests: 12,
      }),
      row({ checked_at: night2, requests: 14 }),
      // Another screen is not drawn.
      row({ checked_at: night2, screen: 'Moving to Home', requests: 3 }),
    ],
    'Opening Home',
  );
  expect(bars.map((b) => [b.release, b.requests])).toEqual([
    ['2026-12-17T04:00', 9],
    ['2026-12-18T04:00', 12],
    [null, 14],
  ]);

  // A night that timed no tests build leaves no stale tests bar from an older night.
  const noTests = requestBars(
    [
      row({ checked_at: night1, requests: 15 }),
      row({
        checked_at: night2,
        ref: 'release-2026-12-18T0400',
        release: '2026-12-18T04:00',
        requests: 12,
      }),
    ],
    'Opening Home',
  );
  expect(noTests.map((b) => b.release)).toEqual(['2026-12-18T04:00']);
});
