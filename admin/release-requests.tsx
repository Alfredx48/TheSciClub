import { useEffect, useRef, useState } from 'react';
import { SegmentPills } from '@/components/segment-pills';
import { niceMax } from '@/routes/admin/speed-charts';

/**
 * Requests to the database by release (2026-12-20), on Admin › Releases. Each night
 * .github/workflows/release-speed.yml opens the app's screens as a slow phone, for yesterday's
 * baseline release, every release since and what is on tests, and counts the requests each
 * makes (scripts/release-speed.mjs). Its save job keeps the middle of the rounds in the database
 * (admin_release_speed, 20261220230000); this draws one screen's count, release by release,
 * with what is on tests last.
 *
 * All builds of a night run against that night's test database, so a count changes only when
 * the app's code does: a taller bar is a release that asks the database more.
 */

export interface ReleaseSpeedRow {
  checked_at: string;
  ref: string;
  /** The release's build minute, as releases.json names it; null for what is on tests. */
  release: string | null;
  commit: string;
  baseline: boolean;
  screen: string;
  requests: number | null;
  cpu_ms: number | null;
  script_kb: number | null;
  settled_ms: number | null;
}

export interface RequestBar {
  /** The release's build minute, or null for what is on tests. */
  release: string | null;
  requests: number;
  commit: string;
  checkedAt: string;
}

const SHOWN = 12;

/**
 * One screen's bars: each release's count from the latest night that timed it (a release is
 * timed on the night after it goes out and, as the baseline, the night after that), oldest
 * first and at most SHOWN, then what is on tests from the latest night only (older nights timed
 * older code). A night that timed a release twice under two refs keeps the last row.
 */
export function requestBars(rows: ReleaseSpeedRow[], screen: string): RequestBar[] {
  const latest = new Map<string, RequestBar>();
  let tests: RequestBar | null = null;
  let lastNight = '';
  for (const r of rows) {
    if (r.checked_at > lastNight) lastNight = r.checked_at;
  }
  for (const r of rows) {
    if (r.screen !== screen || r.requests === null) continue;
    const bar = {
      release: r.release,
      requests: r.requests,
      commit: r.commit,
      checkedAt: r.checked_at,
    };
    if (r.release === null) {
      if (r.checked_at === lastNight) tests = bar;
      continue;
    }
    const seen = latest.get(r.release);
    if (!seen || seen.checkedAt <= r.checked_at) latest.set(r.release, bar);
  }
  const releases = [...latest.values()]
    .sort((a, b) => (a.release ?? '').localeCompare(b.release ?? ''))
    .slice(-SHOWN);
  return tests ? [...releases, tests] : releases;
}

const TAB_SCREENS = ['Home', 'Peers', 'Chat', 'Events', 'Me'] as const;
const WHAT = [
  ['Home', 'Home'],
  ['Peers', 'Peers'],
  ['Chat', 'Chat'],
  ['Events', 'Events'],
  ['Me', 'Me'],
  ['topic', 'A topic'],
  ['group', 'A big group'],
  ['reply', 'Reply box'],
] as const;
type What = (typeof WHAT)[number][0];
const HOW = [
  ['opening', 'Opened fresh'],
  ['moving', 'Reached by the tab bar'],
] as const;
type How = (typeof HOW)[number][0];

/** The screen's name in the nightly report. */
export function screenKey(what: What, how: How): string {
  if (what === 'topic') return 'Opening a topic';
  if (what === 'group') return 'Opening a big group';
  if (what === 'reply') return 'First tap on Reply';
  return `${how === 'moving' ? 'Moving to' : 'Opening'} ${what}`;
}

const PACIFIC_DAY = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  month: 'short',
  day: 'numeric',
});
const PACIFIC_TIME = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Los_Angeles',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

function barName(bar: RequestBar, long = false): string {
  if (bar.release === null) return 'On tests';
  const date = new Date(`${bar.release}:00Z`);
  if (Number.isNaN(date.getTime())) return bar.release;
  return (long ? PACIFIC_TIME : PACIFIC_DAY).format(date);
}

function requestsText(n: number): string {
  return `${String(n)} ${n === 1 ? 'request' : 'requests'}`;
}

/** What is on tests beside the newest release: the line above the chart. */
function summary(bars: RequestBar[]): string | null {
  const tests = bars.at(-1)?.release === null ? bars.at(-1) : undefined;
  const live = bars.filter((b) => b.release !== null).at(-1);
  if (!live) return tests ? `On tests: ${requestsText(tests.requests)}.` : null;
  const liveText = `The newest release makes ${requestsText(live.requests)}`;
  if (!tests) return `${liveText}.`;
  const change = tests.requests - live.requests;
  if (change === 0) return `${liveText}, and what is on tests makes the same.`;
  return `${liveText}. What is on tests makes ${requestsText(tests.requests)}, ${String(Math.abs(change))} ${change > 0 ? 'more' : 'fewer'}.`;
}

/**
 * Each shown name's centre, by bar: what is on tests always, then the newest release and every
 * few bars back from it, at the smallest even step that keeps them 8px apart (11px text).
 */
function axisLabels(
  bars: RequestBar[],
  center: (i: number) => number,
  width: number,
): Map<number, number> {
  const place = (i: number): [number, number, number] => {
    const bar = bars[i];
    const w = bar ? barName(bar).length * 6.8 : 0;
    const mid = Math.min(Math.max(w / 2, center(i)), width - w / 2);
    return [mid, mid - w / 2, mid + w / 2];
  };
  const tests = bars.at(-1)?.release === null ? bars.length - 1 : -1;
  const newest = bars.findLastIndex((b) => b.release !== null);
  let best = new Map<number, number>();
  for (let step = 1; step <= Math.max(1, bars.length); step++) {
    const chosen = new Map<number, [number, number, number]>();
    const fits = (i: number) => {
      const [, a, b] = place(i);
      return [...chosen.values()].every(([, c, d]) => b + 8 <= c || a >= d + 8);
    };
    if (tests >= 0) chosen.set(tests, place(tests));
    let clear = true;
    for (let i = newest; i >= 0; i -= step) {
      if (fits(i)) chosen.set(i, place(i));
      // Only the newest may give way, to what is on tests beside it.
      else if (i !== newest) clear = false;
    }
    best = new Map([...chosen].map(([i, [mid]]) => [i, mid]));
    if (clear) break;
  }
  return best;
}

/** The axis top: a multiple of 5 up to 25, else 1, 2 or 5 times a power of ten. */
function axisTop(max: number): { top: number; ticks: number[] } {
  if (max <= 25) {
    const top = Math.max(5, Math.ceil(max / 5) * 5);
    return { top, ticks: Array.from({ length: top / 5 + 1 }, (_, i) => i * 5) };
  }
  const top = niceMax(max);
  return { top, ticks: [0, top / 2, top] };
}

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      setWidth(element.clientWidth);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [ref, width];
}

function Bars({ bars, label }: { bars: RequestBar[]; label: string }) {
  const [box, width] = useWidth();
  const [shown, setShown] = useState<number | null>(null);
  const height = 190;
  const margin = { top: 18, right: 8, bottom: 26, left: 30 };
  const plotW = Math.max(0, width - margin.left - margin.right);
  const plotH = height - margin.top - margin.bottom;
  const { top, ticks } = axisTop(Math.max(...bars.map((b) => b.requests), 1));
  const slot = bars.length > 0 ? plotW / bars.length : 0;
  const barW = Math.max(4, Math.min(36, slot - 6));
  const x = (i: number) => margin.left + slot * i + (slot - barW) / 2;
  const y = (n: number) => margin.top + plotH - (n / top) * plotH;
  const live = bars.findLastIndex((b) => b.release !== null);
  // Names along the bottom, never touching: what is on tests and the newest release always,
  // then others from the newest back wherever they fit.
  const labels = axisLabels(bars, (i) => x(i) + barW / 2, width);
  const open = shown === null ? undefined : bars[shown];

  return (
    <div ref={box} className="mt-1 w-full">
      {width > 0 ? (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`${label}: requests to the database by release. The table below has the numbers.`}
        >
          <defs>
            <pattern
              id="release-requests-tests"
              width="6"
              height="6"
              patternUnits="userSpaceOnUse"
              patternTransform="rotate(45)"
            >
              <rect width="6" height="6" fill="var(--paper)" />
              <line x1="0" y1="0" x2="0" y2="6" stroke="var(--chart-1)" strokeWidth="3" />
            </pattern>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={margin.left}
                x2={margin.left + plotW}
                y1={y(t)}
                y2={y(t)}
                stroke="var(--line)"
                strokeWidth={1}
                strokeDasharray={t === 0 ? undefined : '2 4'}
              />
              <text
                x={margin.left - 6}
                y={y(t)}
                dy="0.32em"
                textAnchor="end"
                fontSize={11}
                fill="var(--grey)"
              >
                {Number.isInteger(t) ? t : t.toFixed(1)}
              </text>
            </g>
          ))}
          {bars.map((b, i) => {
            const tests = b.release === null;
            const barH = Math.max(1, y(0) - y(b.requests));
            const r = Math.min(4, barW / 2, barH);
            const left = x(i);
            const topY = y(0) - barH;
            // Rounded at the top only, square on the baseline.
            const d = `M${left},${y(0)}V${topY + r}Q${left},${topY} ${left + r},${topY}H${left + barW - r}Q${left + barW},${topY} ${left + barW},${topY + r}V${y(0)}Z`;
            const labelled = i === live || tests || i === shown;
            return (
              <g key={b.release ?? 'tests'}>
                <path
                  d={d}
                  fill={tests ? 'url(#release-requests-tests)' : 'var(--chart-1)'}
                  stroke={tests ? 'var(--chart-1)' : 'none'}
                  strokeWidth={tests ? 1.5 : 0}
                  opacity={shown === null || shown === i ? 1 : 0.55}
                />
                {labelled ? (
                  <text
                    x={left + barW / 2}
                    y={topY - 5}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={600}
                    fill="var(--ink)"
                  >
                    {b.requests}
                  </text>
                ) : null}
                {labels.has(i) ? (
                  <text
                    x={labels.get(i)}
                    y={height - 8}
                    textAnchor="middle"
                    fontSize={11}
                    fill={tests ? 'var(--ink2)' : 'var(--grey)'}
                    fontWeight={tests ? 600 : 400}
                  >
                    {barName(b)}
                  </text>
                ) : null}
                {/* The hit target: the whole column, taller and wider than the bar. Keyboards and
                    screen readers have the table below. */}
                <rect
                  x={margin.left + slot * i}
                  y={margin.top}
                  width={slot}
                  height={plotH}
                  fill="transparent"
                  onPointerEnter={() => {
                    setShown(i);
                  }}
                  onPointerDown={() => {
                    setShown(i);
                  }}
                  onPointerLeave={() => {
                    setShown(null);
                  }}
                />
              </g>
            );
          })}
        </svg>
      ) : (
        <div style={{ height }} />
      )}
      {/* The bar under the finger, in a line of its own below the chart, so it covers no bar. */}
      <p role="status" className="min-h-10 text-[0.75rem] text-ink2">
        {open ? (
          <>
            <span className="font-semibold text-ink">{barName(open, true)}</span>:{' '}
            {requestsText(open.requests)}, counted {PACIFIC_DAY.format(new Date(open.checkedAt))} ·
            commit <span className="font-mono">{open.commit}</span>
          </>
        ) : (
          'Point at or tap a bar for its numbers.'
        )}
      </p>
    </div>
  );
}

export function ReleaseRequests({ rows }: { rows: ReleaseSpeedRow[] }) {
  const [what, setWhat] = useState<What>('Home');
  const [how, setHow] = useState<How>('opening');
  const tab = (TAB_SCREENS as readonly string[]).includes(what);
  const screen = screenKey(what, how);
  const bars = requestBars(rows, screen);
  const line = summary(bars);

  return (
    <div className="mt-3 rounded-[14px] border border-line bg-paper p-3">
      <h3 className="font-semibold text-ink">Requests to the database</h3>
      <p className="text-[0.75rem] text-ink2">
        Each night a robot opens the latest releases and what is on tests on a pretend slow phone,
        and counts the requests each screen makes to the database. Every build runs against the same
        database, so a taller bar means the app's code asks more. Each number is the middle of five
        runs.
      </p>
      <SegmentPills segments={WHAT} value={what} onChange={setWhat} />
      {tab ? <SegmentPills segments={HOW} value={how} onChange={setHow} className="pt-0" /> : null}
      {bars.length === 0 ? (
        <p className="mt-2 text-sm text-ink2">No nightly counts for this screen yet.</p>
      ) : (
        <>
          {line ? <p className="text-[0.8125rem] text-ink">{line}</p> : null}
          <Bars bars={bars} label={screen} />
          <details className="mt-1 text-[0.75rem]">
            <summary className="min-h-11 cursor-pointer content-center font-semibold text-ink2">
              The numbers
            </summary>
            <table className="w-full text-[0.8125rem]">
              <caption className="sr-only">{screen}: requests to the database by release</caption>
              <thead>
                <tr>
                  <th scope="col" className="px-2 py-1.5 text-left font-semibold text-ink">
                    Build
                  </th>
                  <th scope="col" className="px-2 py-1.5 text-right font-semibold text-ink">
                    Requests
                  </th>
                  <th scope="col" className="px-2 py-1.5 text-left font-semibold text-ink">
                    Counted
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...bars].reverse().map((b) => (
                  <tr key={b.release ?? 'tests'} className="border-line border-t">
                    <th scope="row" className="px-2 py-1.5 text-left font-medium text-ink">
                      {barName(b, true)}
                    </th>
                    <td className="px-2 py-1.5 text-right tabular-nums">{b.requests}</td>
                    <td className="px-2 py-1.5 text-ink2">
                      {PACIFIC_DAY.format(new Date(b.checkedAt))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </div>
  );
}
