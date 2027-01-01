import { type ReactNode, useId, useState } from 'react';

/**
 * The PostHog dashboard's seven reports, drawn from rows of [kind, label, current, previous].
 * Plain HTML and SVG, sized in percentages: no chart library and nothing measured in script.
 * Every number a chart draws can also be read as words or in the chart's own table.
 */

type Cell = string | number | null;
interface Item {
  label: string;
  now: number;
  before: number | null;
}
type Good = 'up' | 'down' | 'neither';
type Tone = 'good' | 'bad' | 'plain';
type Format = (value: number) => string;

const TESTS_SITE = 'https://tests.thesciclub.com';
/** Fewer than this, and one or two people can move a figure a long way. */
const FEW = 20;

// ------------------------------------------------------------------ words

const SCREENS: Record<string, string> = {
  '/': 'Home',
  '/home': 'Home',
  '/events': 'Events',
  '/events/:id': 'Event page',
  '/organizations': 'Organization page',
  '/peers': 'Peers',
  '/peers/header': 'Peers header',
  '/join/welcome': 'Joining: welcome',
  '/join/agree': 'Joining: agree',
  '/notifications': 'Notifications',
  '/me': 'Me',
  '/about': 'About',
  '/terms': 'Terms',
  '/privacy': 'Privacy',
  '/wheelie-points': 'Points guide',
  '/other': 'Other screens',
};

/** Where the heatmap viewer can open by itself: the pages in trial-analytics-viewer.tsx. */
const VIEWER_PAGES: Record<string, string> = {
  '/home': '/home',
  '/events': '/events',
  '/peers': '/peers',
  '/peers/header': '/peers',
  '/wheelie-points': '/wheelie-points',
  '/about': '/about',
  '/terms': '/terms',
  '/privacy': '/privacy',
};
const VIEWER_LIST = [
  '/home',
  '/events',
  '/peers/header',
  '/wheelie-points',
  '/about',
  '/terms',
  '/privacy',
];

function sentence(name: string): string {
  const words = name
    .replace(/^\$+/, '')
    .replaceAll('_', ' ')
    .trim()
    .replaceAll(/\brsvp\b/gi, 'RSVP');
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Not named';
}
const screenName = (path: string) => SCREENS[path] ?? (path || 'Unknown screen');
/** A release is named by the minute it was built, in UTC: 2026-12-31T20:15. */
const RELEASE = /^20\d\d-\d\d-\d\dT\d\d:\d\d$/;
function releaseName(release: string): string {
  if (!RELEASE.test(release)) return 'Unknown release';
  const built = new Date(`${release}:00Z`).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'UTC',
  });
  return `${built} UTC`;
}

function heatmapLink(path: string): string | undefined {
  const page = VIEWER_PAGES[path];
  return page ? `${TESTS_SITE}${page}?heatmap=1` : undefined;
}

// ---------------------------------------------------------------- numbers

const count: Format = (value) =>
  value.toLocaleString('en-US', { maximumFractionDigits: Math.abs(value) < 10 ? 1 : 0 });
const percent: Format = (value) => `${value.toFixed(value > 0 && value < 10 ? 1 : 0)}%`;
const loadTime: Format = (ms) =>
  ms < 1000 ? `${String(Math.round(ms))} ms` : `${(ms / 1000).toFixed(ms < 9950 ? 1 : 0)} s`;
const duration: Format = (seconds) => {
  const whole = Math.round(seconds);
  const rest = whole % 60;
  if (whole < 60) return `${String(whole)} s`;
  return `${String(Math.floor(whole / 60))} min${rest ? ` ${String(rest)} s` : ''}`;
};
const plural = (value: number, one: string, many: string) =>
  `${count(value)} ${value === 1 ? one : many}`;

function toNumber(cell: Cell | undefined): number | null {
  if (cell === null || cell === undefined || cell === '') return null;
  const value = Number(cell);
  return Number.isFinite(value) ? value : null;
}

/** The rows of one kind. A row without a figure is dropped: it is missing, not zero. */
function itemsOf(rows: Cell[][], kind: string, compare: boolean): Item[] {
  const items: Item[] = [];
  for (const row of rows) {
    const now = toNumber(row[2]);
    if (row[0] !== kind || now === null) continue;
    items.push({ label: String(row[1] ?? ''), now, before: compare ? toNumber(row[3]) : null });
  }
  return items;
}
/**
 * Counts the previous period has no row for were 0 then, as long as it has rows at all. Not for
 * averages, where no row means nothing was measured.
 */
const counted = (items: Item[]): Item[] =>
  items.some((item) => item.before !== null)
    ? items.map((item) => ({ ...item, before: item.before ?? 0 }))
    : items;
const find = (items: Item[], label: string) => items.find((item) => item.label === label);
const largestFirst = (items: Item[]) =>
  items.filter((i) => i.now > 0 || (i.before ?? 0) > 0).sort((a, b) => b.now - a.now);
const sum = (items: Item[]) => items.reduce((total, item) => total + item.now, 0);

/** A round top for an axis: 1, 2 or 5 times a power of ten, and even for small counts. */
function roundTop(max: number): number {
  if (max <= 2) return 2;
  const power = 10 ** Math.floor(Math.log10(max));
  return ([1, 2, 5, 10].find((step) => step * power >= max) ?? 10) * power;
}

// ---------------------------------------------------------------- changes

interface Change {
  text: string;
  tone: Tone;
  direction: 'up' | 'down' | 'same';
}

/**
 * How a figure moved. A percentage of a handful misleads ("up 200%" for one to three), so small
 * counts give the earlier figure alone, and figures that are percentages move in points.
 */
function changeOf(item: Item, good: Good, format: Format, unit: 'count' | 'points' | 'amount') {
  if (item.before === null) return null;
  const moved = item.now - item.before;
  const was = `was ${format(item.before)}`;
  if (format(item.now) === format(item.before)) {
    return { text: 'No change', tone: 'plain', direction: 'same' } satisfies Change;
  }
  const direction = moved > 0 ? 'up' : 'down';
  const word = moved > 0 ? 'Up' : 'Down';
  const tone: Tone = good === 'neither' ? 'plain' : good === direction ? 'good' : 'bad';
  const size = Math.abs(moved);
  if (unit === 'points') {
    const points = Number(size.toFixed(size < 10 ? 1 : 0));
    const noun = points === 1 ? 'point' : 'points';
    return { text: `${word} ${String(points)} ${noun}, ${was}`, tone, direction } satisfies Change;
  }
  if (item.before <= 0 || (unit === 'count' && item.before < 10)) {
    return { text: `${word}, ${was}`, tone, direction } satisfies Change;
  }
  const share = Math.round((size / item.before) * 100);
  const by = share < 1 ? 'less than 1%' : `${share.toLocaleString('en-US')}%`;
  return { text: `${word} ${by}, ${was}`, tone, direction } satisfies Change;
}

const TONE_TEXT: Record<Tone, string> = {
  good: 'text-stage-new-text',
  bad: 'text-destructive',
  plain: 'text-ink2',
};
const ARROWS = { up: '▲', down: '▼', same: '' } as const;

function ChangeNote({ change }: { change: Change | null }) {
  if (!change) return null;
  return (
    <span className={`text-[0.8125rem] tabular-nums ${TONE_TEXT[change.tone]}`}>
      {ARROWS[change.direction] ? (
        <span aria-hidden="true" className="mr-1 text-[0.625rem]">
          {ARROWS[change.direction]}
        </span>
      ) : null}
      {change.text}
    </span>
  );
}

// ----------------------------------------------------------------- pieces

function Card({
  title,
  note,
  wide = false,
  children,
}: {
  title: string;
  note?: ReactNode;
  wide?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={`min-w-0 rounded-[14px] border border-line bg-paper p-4 ${wide ? 'md:col-span-2' : ''}`}
    >
      <h3 id={id} className="font-bold font-head text-[1rem] text-ink">
        {title}
      </h3>
      {note ? <p className="mt-0.5 text-[0.8125rem] text-ink2">{note}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

const Grid = ({ children }: { children: ReactNode }) => (
  <div className="grid gap-3 md:grid-cols-2">{children}</div>
);

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="rounded-[10px] bg-tint/60 px-3 py-4 text-[0.875rem] text-ink2">{children}</p>
);

const Note = ({ children }: { children: ReactNode }) => (
  <p className="rounded-[10px] bg-gold-lt px-3 py-2 text-[0.8125rem] text-gold-ink md:col-span-2">
    {children}
  </p>
);

const FewNote = ({ what }: { what: string }) => (
  <Note>
    <strong>Small numbers.</strong> {what} One or two people can change these figures a lot.
  </Note>
);

interface TileProps {
  label: string;
  item: Item | undefined;
  format?: Format;
  good?: Good;
  unit?: 'count' | 'points' | 'amount';
  detail?: string | undefined;
}

function Tile({ label, item, format = count, good = 'up', unit = 'count', detail }: TileProps) {
  return (
    <div className="min-w-0 rounded-[14px] border border-line bg-paper px-4 py-3">
      <dt className="text-[0.8125rem] text-ink2">{label}</dt>
      <dd className="m-0">
        <span className="block font-bold font-head text-[1.625rem] text-ink leading-tight">
          {item ? format(item.now) : 'No data'}
        </span>
        {detail ? <span className="block text-[0.8125rem] text-ink2">{detail}</span> : null}
        {item ? <ChangeNote change={changeOf(item, good, format, unit)} /> : null}
      </dd>
    </div>
  );
}

const Tiles = ({ children, three = false }: { children: ReactNode; three?: boolean }) => (
  <dl
    className={`m-0 grid gap-3 md:col-span-2 ${three ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2 md:grid-cols-4'}`}
  >
    {children}
  </dl>
);

const LINK =
  'inline-flex min-h-11 items-center font-semibold text-[0.8125rem] text-emphasis underline underline-offset-2';

function HeatmapLink({ path }: { path: string }) {
  const href = heatmapLink(path);
  if (!href) return null;
  return (
    <a href={href} target="_blank" rel="noreferrer" className={LINK}>
      Open heatmap<span className="sr-only"> for {screenName(path)}, in a new tab</span>
      <span aria-hidden="true" className="ml-1">
        ↗
      </span>
    </a>
  );
}

const SHORT_LIST = 7;

/** A ranked list: a name, a bar, and its figure in words. A tick on the bar is the figure before. */
function Bars({
  items,
  name = sentence,
  format = count,
  good = 'up',
  unit = 'count',
  top,
  empty,
  links = false,
}: {
  items: Item[];
  name?: (label: string) => string;
  format?: Format;
  good?: Good;
  unit?: 'count' | 'points' | 'amount';
  /** The full width of a bar. Without it, the largest figure. */
  top?: number;
  empty: string;
  links?: boolean;
}) {
  const [all, setAll] = useState(false);
  if (items.length === 0) return <Empty>{empty}</Empty>;
  const full = top ?? Math.max(...items.map((i) => Math.max(i.now, i.before ?? 0)), 1);
  const share = (value: number) => `${String(Math.min(100, Math.max(0, (value / full) * 100)))}%`;
  const shown = all ? items : items.slice(0, SHORT_LIST);
  return (
    <>
      <ul className="m-0 list-none space-y-3 p-0">
        {shown.map((item) => (
          <li key={item.label}>
            <div className="flex items-baseline justify-between gap-3 text-[0.875rem]">
              <span className="min-w-0 break-words text-ink">{name(item.label)}</span>
              <span className="shrink-0 font-bold text-ink tabular-nums">{format(item.now)}</span>
            </div>
            <div aria-hidden="true" className="relative mt-1 h-2.5 rounded-r-[4px] bg-tint">
              <span
                className="absolute inset-y-0 left-0 rounded-r-[4px] bg-[var(--chart-1)]"
                style={{ width: share(item.now) }}
              />
              {item.before === null ? null : (
                <span
                  className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-ink ring-1 ring-paper"
                  style={{ left: share(item.before) }}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              <ChangeNote change={changeOf(item, good, format, unit)} />
              {links ? <HeatmapLink path={item.label} /> : null}
            </div>
          </li>
        ))}
      </ul>
      {shown.some((item) => item.before !== null) ? (
        <p className="mt-3 text-[0.8125rem] text-ink2">
          The upright mark on a bar is the previous period.
        </p>
      ) : null}
      {items.length > SHORT_LIST ? (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => {
            setAll(!all);
          }}
          className={LINK}
        >
          {all ? 'Show fewer' : `Show all ${String(items.length)}`}
        </button>
      ) : null}
    </>
  );
}

interface Point {
  key: string;
  /** Under the chart, where there is room. */
  tick: string;
  /** In the readout and the table. */
  name: string;
  now: number;
  before: number | null;
}

/**
 * Columns or a line over time. A see-through slider lies over the plot, so a mouse, a finger, the
 * arrow keys and a screen reader all pick a point the same way; the words above say what it holds.
 */
function TimeChart({
  points,
  shape,
  what,
  unit,
  ticks,
  start,
}: {
  points: Point[];
  shape: 'columns' | 'line';
  /** What the slider moves along: "Day". */
  what: string;
  unit: [one: string, many: string];
  /** About how many labels fit under the chart on a phone. */
  ticks: number;
  /** The point read out at first. Without it, the latest. */
  start?: string;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const last = points.length - 1;
  const found = points.findIndex((point) => point.key === (picked ?? start));
  const index = found < 0 ? last : found;
  const point = points[index];
  if (!point) return null;

  const top = roundTop(Math.max(...points.map((p) => Math.max(p.now, p.before ?? 0))));
  const compared = points.some((p) => p.before !== null);
  const slot = 100 / points.length;
  const x = (i: number) => (i + 0.5) * slot;
  const y = (value: number) => 100 - (value / top) * 100;
  const every = Math.max(1, Math.ceil(points.length / ticks));
  const line = (value: (p: Point) => number | null) => {
    let path = '';
    let pen = 'M';
    points.forEach((p, i) => {
      const v = value(p);
      if (v === null) {
        pen = 'M';
        return;
      }
      path += `${pen}${x(i).toFixed(2)},${y(v).toFixed(2)}`;
      pen = 'L';
    });
    return path;
  };
  const words = (p: Point) =>
    `${plural(p.now, ...unit)}${p.before === null ? '' : `, ${count(p.before)} in the previous period`}`;
  const pick = (i: number) => {
    setPicked(points[Math.min(last, Math.max(0, i))]?.key ?? null);
  };

  return (
    <div>
      <p className="min-h-10 text-[0.875rem] text-ink2">
        <strong className="text-ink">{point.name}:</strong> {words(point)}
      </p>
      {compared ? (
        <p className="mb-2 flex flex-wrap gap-x-4 text-[0.8125rem] text-ink2">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-[3px] w-4 bg-[var(--chart-1)]" />
            This period
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-[3px] w-4 bg-[var(--chart-2)]" />
            Previous period
          </span>
        </p>
      ) : null}
      <div className="flex gap-2">
        <div
          aria-hidden="true"
          className="relative h-40 w-9 shrink-0 text-right text-[0.75rem] text-grey tabular-nums"
        >
          {[top, top / 2, 0].map((value) => (
            <span
              key={value}
              className="absolute right-0 -translate-y-1/2"
              style={{ top: `${String(y(value))}%` }}
            >
              {value.toLocaleString('en-US', {
                notation: value >= 10_000 ? 'compact' : 'standard',
              })}
            </span>
          ))}
        </div>
        <div className="min-w-0 flex-1">
          <div className="relative h-40 rounded-[4px] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--focus)] has-[:focus-visible]:outline-offset-4">
            {[top, top / 2, 0].map((value) => (
              <span
                key={value}
                className="absolute inset-x-0 h-px bg-line"
                style={{ top: `${String(y(value))}%` }}
              />
            ))}
            <span
              className="absolute inset-y-0 bg-tint"
              style={{ left: `${String(index * slot)}%`, width: `${String(slot)}%` }}
            />
            {shape === 'columns' ? (
              points.map((p, i) => (
                <span key={p.key}>
                  <span
                    className="absolute bottom-0 max-w-6 -translate-x-1/2 rounded-t-[4px] bg-[var(--chart-1)]"
                    style={{
                      left: `${String(x(i))}%`,
                      width: `calc(${String(slot)}% - 2px)`,
                      height: `${String((p.now / top) * 100)}%`,
                    }}
                  />
                  {p.before === null ? null : (
                    <span
                      className="absolute h-[3px] max-w-6 -translate-x-1/2 -translate-y-1/2 bg-[var(--chart-2)] ring-1 ring-paper"
                      style={{
                        left: `${String(x(i))}%`,
                        width: `calc(${String(slot)}% - 2px)`,
                        top: `${String(y(p.before))}%`,
                      }}
                    />
                  )}
                </span>
              ))
            ) : (
              <>
                <svg
                  aria-hidden="true"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="absolute inset-0 size-full overflow-visible"
                  fill="none"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                >
                  <path
                    d={line((p) => p.before)}
                    stroke="var(--chart-2)"
                    strokeDasharray="5 4"
                    vectorEffect="non-scaling-stroke"
                  />
                  <path
                    d={line((p) => p.now)}
                    stroke="var(--chart-1)"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                <span
                  className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--chart-1)] ring-2 ring-paper"
                  style={{ left: `${String(x(index))}%`, top: `${String(y(point.now))}%` }}
                />
              </>
            )}
            <input
              type="range"
              min={0}
              max={last}
              step={1}
              value={index}
              aria-label={what}
              aria-valuetext={`${point.name}: ${words(point)}`}
              onChange={(event) => {
                pick(event.currentTarget.valueAsNumber);
              }}
              onPointerMove={(event) => {
                // A finger drags the slider itself; a mouse only has to pass over.
                if (event.pointerType !== 'mouse' || event.buttons) return;
                const box = event.currentTarget.getBoundingClientRect();
                pick(Math.floor(((event.clientX - box.left) / box.width) * points.length));
              }}
              className="absolute inset-0 m-0 size-full cursor-crosshair touch-pan-y opacity-0"
            />
          </div>
          <div aria-hidden="true" className="relative mt-1.5 h-5 text-[0.75rem] text-grey">
            {points.map((p, i) => {
              if (i % every !== 0) return null;
              return (
                <span
                  key={p.key}
                  className="absolute -translate-x-1/2 whitespace-nowrap"
                  style={{ left: `${String(x(i))}%` }}
                >
                  {p.tick}
                </span>
              );
            })}
          </div>
        </div>
      </div>
      <details className="mt-2 text-[0.8125rem]">
        <summary className="min-h-11 cursor-pointer content-center font-semibold text-ink2">
          See the numbers
        </summary>
        <div className="max-h-72 overflow-y-auto">
          <table className="w-full border-collapse text-left tabular-nums">
            <thead className="text-ink2">
              <tr>
                <th className="py-1.5 pr-2 font-semibold">{what}</th>
                <th className="py-1.5 pr-2 text-right font-semibold">This period</th>
                {compared ? <th className="py-1.5 text-right font-semibold">Previous</th> : null}
              </tr>
            </thead>
            <tbody className="text-ink">
              {points.map((p) => (
                <tr key={p.key} className="border-line border-t">
                  <th scope="row" className="py-1.5 pr-2 font-normal">
                    {p.name}
                  </th>
                  <td className="py-1.5 pr-2 text-right">{count(p.now)}</td>
                  {compared ? (
                    <td className="py-1.5 text-right">
                      {p.before === null ? 'None' : count(p.before)}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

// ------------------------------------------------------------ chart points

const MINUTES_A_DAY = 1440;

/** Every one of the last 30 minutes, quiet ones too. Labels are UTC HH:mm and may cross midnight. */
function minutePoints(items: Item[], at: number): Point[] {
  const end = Math.floor(at / 60_000);
  const views = new Map<number, number>();
  for (const item of items) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(item.label);
    if (!match) continue;
    const minute = Number(match[1]) * 60 + Number(match[2]);
    const ago =
      ((((end % MINUTES_A_DAY) - minute) % MINUTES_A_DAY) + MINUTES_A_DAY) % MINUTES_A_DAY;

    views.set(ago, (views.get(ago) ?? 0) + item.now);
  }
  return Array.from({ length: 31 }, (_, i) => {
    const ago = 30 - i;
    const utc = new Date((end - ago) * 60_000).toISOString().slice(11, 16);
    const when = ago === 0 ? 'This minute' : `${String(ago)} min ago`;
    return {
      key: String(ago),
      tick: ago === 0 ? 'Now' : `${String(ago)} min`,
      name: `${when} (${utc} UTC)`,
      now: views.get(ago) ?? 0,
      before: null,
    };
  });
}

const DAY_MS = 86_400_000;

/** Every day from the first to the last with activity: a day without a row had nobody. */
function dayPoints(items: Item[], at: number): Point[] {
  const days = new Map<number, Item>();
  for (const item of items) {
    const time = Date.parse(`${item.label.slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(time)) days.set(time, item);
  }
  if (days.size === 0) return [];
  const first = Math.min(...days.keys());
  const final = Math.max(...days.keys());
  const compared = items.some((item) => item.before !== null);
  const today = new Date(at).toISOString().slice(0, 10);
  const points: Point[] = [];
  for (let time = first; time <= final; time += DAY_MS) {
    const date = new Date(time);
    const item = days.get(time);
    const key = date.toISOString().slice(0, 10);
    const long = date.toLocaleDateString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
    points.push({
      key,
      tick: date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }),
      name: key === today ? `${long} (so far)` : long,
      now: item?.now ?? 0,
      before: item?.before ?? (compared ? 0 : null),
    });
  }
  return points;
}

const clock = (hour: number) => `${String(hour % 12 || 12)} ${hour % 24 < 12 ? 'AM' : 'PM'}`;

function hourPoints(items: Item[]): Point[] {
  const compared = items.some((item) => item.before !== null);
  return Array.from({ length: 24 }, (_, hour) => {
    const item = items.find((i) => Number(i.label) === hour);
    return {
      key: String(hour),
      tick: clock(hour),
      name: `${clock(hour)} to ${clock(hour + 1)} UTC`,
      now: item?.now ?? 0,
      before: item?.before ?? (compared ? 0 : null),
    };
  });
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function weekdayPoints(items: Item[]): Point[] {
  const compared = items.some((item) => item.before !== null);
  return WEEKDAYS.map((name, i) => {
    const item = items.find((one) => Number(one.label) === i + 1);
    return {
      key: name,
      tick: name.slice(0, 3),
      name,
      now: item?.now ?? 0,
      before: item?.before ?? (compared ? 0 : null),
    };
  });
}

const busiest = (points: Point[]) =>
  points.reduce<Point | undefined>((best, p) => (p.now > (best?.now ?? 0) ? p : best), undefined);

// ---------------------------------------------------------------- reports

interface ReportProps {
  updated: number;
  rows: Cell[][];
  compare: boolean;
}

function Live({ rows, updated: at }: ReportProps) {
  const active = itemsOf(rows, 'active', false);
  const minutes = minutePoints(itemsOf(rows, 'minute', false), at);
  const screens = largestFirst(itemsOf(rows, 'screen', false));
  const devices = largestFirst(itemsOf(rows, 'device', false));
  const people = find(active, '30')?.now ?? 0;
  const views = minutes.reduce((total, p) => total + p.now, 0);
  const top = busiest(minutes);
  return (
    <Grid>
      <Tiles three>
        {['5', '15', '30'].map((span) => (
          <Tile
            key={span}
            label={`People active, last ${span} minutes`}
            item={find(active, span) ?? { label: span, now: 0, before: null }}
          />
        ))}
      </Tiles>
      <Card
        wide
        title="Screens opened each minute"
        note={
          top
            ? `${plural(views, 'screen', 'screens')} opened in the last 30 minutes. Busiest: ${top.name}.`
            : undefined
        }
      >
        {top ? (
          <TimeChart
            points={minutes}
            shape="columns"
            what="Minute"
            unit={['screen opened', 'screens opened']}
            ticks={4}
          />
        ) : (
          <Empty>No screens opened in the last 30 minutes.</Empty>
        )}
      </Card>
      <Card title="Most opened screens" note="Times opened in the last 30 minutes.">
        <Bars items={screens} name={screenName} empty="No screens opened in this time." />
      </Card>
      <Card
        title="What people are using"
        note={people ? 'People active in the last 30 minutes, by device.' : undefined}
      >
        <Bars items={devices} empty="No active devices in this time." />
      </Card>
    </Grid>
  );
}

const TRAILING: [label: string, name: string][] = [
  ['DAU', 'Active in the last day'],
  ['WAU', 'Active in the last 7 days'],
  ['MAU', 'Active in the last 30 days'],
];

function Engagement({ rows, compare, updated: at }: ReportProps) {
  const metrics = itemsOf(rows, 'metric', compare);
  const days = dayPoints(itemsOf(rows, 'day', compare), at);
  const hours = hourPoints(itemsOf(rows, 'hour', compare));
  const weekdays = weekdayPoints(itemsOf(rows, 'weekday', compare));
  const topHour = busiest(hours);
  const topDay = busiest(weekdays);
  const active = find(metrics, 'Active people');
  const returning = find(metrics, 'Returning people');
  return (
    <Grid>
      {active && active.now < FEW ? (
        <FewNote
          what={`${plural(active.now, 'person was', 'people were')} active in this period.`}
        />
      ) : null}
      <Tiles>
        <Tile label="Active people" item={active} />
        <Tile
          label="Visited more than once"
          item={returning}
          detail={
            active && returning && active.now > 0
              ? `${percent(Math.min(100, (returning.now / active.now) * 100))} of active people`
              : undefined
          }
        />
        <Tile label="Visits" item={find(metrics, 'Visits')} />
        <Tile
          label="Average visit"
          item={find(metrics, 'Seconds per visit')}
          format={duration}
          good="neither"
          unit="amount"
        />
      </Tiles>
      <Card
        wide
        title="Active people each day"
        note="Days are in UTC. Someone active on several days counts once on each."
      >
        {days.length > 0 ? (
          <TimeChart
            points={days}
            shape={days.length > 2 ? 'line' : 'columns'}
            what="Day"
            unit={['person', 'people']}
            ticks={4}
          />
        ) : (
          <Empty>Nobody was active in this period.</Empty>
        )}
      </Card>
      <Card
        wide
        title="Day, week and month"
        note="People active in the day, 7 days and 30 days up to the end of the chosen dates."
      >
        <dl className="m-0 grid gap-3 sm:grid-cols-3">
          {TRAILING.map(([label, name]) => (
            <Tile key={label} label={name} item={find(metrics, label)} />
          ))}
        </dl>
      </Card>
      <Card
        title="Busiest hours"
        note={topHour ? `Most screens are opened ${topHour.name}.` : undefined}
      >
        {topHour ? (
          <TimeChart
            points={hours}
            shape="columns"
            what="Hour"
            start={topHour.key}
            unit={['screen opened', 'screens opened']}
            ticks={4}
          />
        ) : (
          <Empty>No screens opened in this period.</Empty>
        )}
      </Card>
      <Card
        title="Busiest days of the week"
        note={topDay ? `Most screens are opened on ${topDay.name} (UTC).` : undefined}
      >
        {topDay ? (
          <TimeChart
            points={weekdays}
            shape="columns"
            what="Day of the week"
            start={topDay.key}
            unit={['screen opened', 'screens opened']}
            ticks={7}
          />
        ) : (
          <Empty>No screens opened in this period.</Empty>
        )}
      </Card>
      <Card wide title="Most used features" note="How many times each happened.">
        <Bars
          items={largestFirst(counted(itemsOf(rows, 'feature', compare)))}
          good="neither"
          empty="No feature was used in this period."
        />
      </Card>
    </Grid>
  );
}

const JOURNEYS = [
  {
    kind: 'events',
    title: 'From Home to an RSVP',
    steps: ['1 Home', '2 Events', '3 Event opened', '4 RSVP confirmed'],
  },
  {
    kind: 'peers',
    title: 'From Home to an introduction',
    steps: ['1 Home', '2 Peers', '3 Introduction requested'],
  },
  { kind: 'search', title: 'From a search to a result', steps: ['1 Search', '2 Result opened'] },
];
const stepName = (label: string) => label.replace(/^\d+\s*/, '');

function Journey({ title, steps, items }: { title: string; steps: string[]; items: Item[] }) {
  const reached = steps.map((label) => find(items, label) ?? { label, now: 0, before: null });
  const first = reached[0];
  const end = reached.at(-1);
  if (!first || !end || first.now <= 0) {
    return (
      <Card title={title}>
        <Empty>No visits started this journey in this period.</Empty>
      </Card>
    );
  }
  let worst = { lost: 0, from: '', to: '' };
  reached.forEach((step, i) => {
    const earlier = reached[i - 1];
    const lost = earlier ? earlier.now - step.now : 0;
    if (earlier && lost > worst.lost) {
      worst = { lost, from: stepName(earlier.label), to: stepName(step.label) };
    }
  });
  const finished: Item = {
    label: 'finished',
    now: (end.now / first.now) * 100,
    before: first.before ? ((end.before ?? 0) / first.before) * 100 : null,
  };
  return (
    <Card title={title} note="Visits that reached each step, in this order.">
      <p className="text-[0.875rem] text-ink">
        <strong>{percent(finished.now)}</strong> of visits got all the way: {count(end.now)} of{' '}
        {count(first.now)}.
      </p>
      <ChangeNote change={changeOf(finished, 'up', percent, 'points')} />
      <ol className="m-0 mt-3 list-none p-0">
        {reached.map((step, i) => {
          const earlier = reached[i - 1];
          const lost = earlier ? Math.max(0, earlier.now - step.now) : 0;
          return (
            <li key={step.label}>
              {earlier ? (
                <p className="my-1.5 border-line border-l-2 py-0.5 pl-3 text-[0.8125rem] text-ink2">
                  {earlier.now > 0
                    ? `${percent((step.now / earlier.now) * 100)} went on, ${count(lost)} did not`
                    : 'Nobody got this far'}
                </p>
              ) : null}
              <div className="flex items-baseline justify-between gap-3 text-[0.875rem] text-ink">
                <span>
                  {i + 1}. {stepName(step.label)}
                </span>
                <span className="font-bold tabular-nums">{count(step.now)}</span>
              </div>
              <div aria-hidden="true" className="mt-1 h-4 rounded-r-[4px] bg-tint">
                <span
                  className="block h-full rounded-r-[4px] bg-[var(--chart-1)]"
                  style={{ width: `${String(Math.min(100, (step.now / first.now) * 100))}%` }}
                />
              </div>
              <ChangeNote change={changeOf(step, 'up', count, 'count')} />
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-[0.8125rem] text-ink2">
        {first.now < FEW
          ? `Only ${plural(first.now, 'visit', 'visits')} started here: too few to say where people leave.`
          : worst.lost > 0
            ? `Most leave between ${worst.from} and ${worst.to}: ${plural(worst.lost, 'visit', 'visits')}.`
            : 'No visits left along the way.'}
      </p>
    </Card>
  );
}

function Journeys({ rows, compare }: ReportProps) {
  return (
    <Grid>
      {JOURNEYS.map(({ kind, title, steps }) => (
        <Journey key={kind} title={title} steps={steps} items={itemsOf(rows, kind, compare)} />
      ))}
    </Grid>
  );
}

function Heatmaps({ rows, compare }: ReportProps) {
  return (
    <Grid>
      <Card
        wide
        title="Open a heatmap"
        note="See where people tap, drawn over the test site. It opens in a new tab on the last 7 days, and has its own filters: the dates chosen here do not carry over."
      >
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {VIEWER_LIST.map((path) => (
            <li key={path}>
              <a
                href={heatmapLink(path)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center rounded-full border border-line px-4 font-semibold text-[0.875rem] text-ink hover:bg-tint"
              >
                {screenName(path)}
                <span className="sr-only"> heatmap, in a new tab</span>
                <span aria-hidden="true" className="ml-1.5">
                  ↗
                </span>
              </a>
            </li>
          ))}
        </ul>
      </Card>
      <Card title="Most used buttons" note="Taps on the buttons that are counted.">
        <Bars
          items={largestFirst(counted(itemsOf(rows, 'control', compare)))}
          good="neither"
          empty="No button taps in this period."
        />
      </Card>
      <Card title="How far people scroll" note="The average share of each page that was seen.">
        <Bars
          items={largestFirst(itemsOf(rows, 'depth', compare))}
          name={screenName}
          format={percent}
          good="neither"
          unit="points"
          top={100}
          links
          empty="No scrolling was recorded in this period."
        />
      </Card>
    </Grid>
  );
}

function deviceSentence(devices: Item[]): string | undefined {
  const phone = find(devices, 'phone')?.now;
  const desktop = find(devices, 'desktop')?.now;
  if (!phone || !desktop) return undefined;
  const gap = Math.round((Math.abs(phone - desktop) / Math.min(phone, desktop)) * 100);
  if (gap < 10) return 'Phones and computers load at about the same speed.';
  return phone > desktop
    ? `Phones take ${String(gap)}% longer than computers.`
    : `Computers take ${String(gap)}% longer than phones.`;
}

function Performance({ rows, compare }: ReportProps) {
  const releases = itemsOf(rows, 'release', false)
    .filter((item) => item.now > 0 && RELEASE.test(item.label))
    .sort((a, b) => a.label.localeCompare(b.label));
  // Each release beside the one before it, whatever the dates are compared with.
  const beside = releases
    .map((item, i) => ({ ...item, before: releases[i - 1]?.now ?? null }))
    .reverse();
  const slowest = Math.max(...beside.map((item) => item.now), 1);
  const devices = largestFirst(itemsOf(rows, 'device', compare));
  const errors = largestFirst(counted(itemsOf(rows, 'error', compare)));
  const failures = largestFirst(counted(itemsOf(rows, 'failure', compare)));
  const load = { format: loadTime, good: 'down', unit: 'amount' } as const;
  return (
    <Grid>
      <Card title="Slowest screens" note="Average time until a screen is ready. Shorter is better.">
        <Bars
          {...load}
          items={largestFirst(itemsOf(rows, 'speed', compare))}
          name={screenName}
          empty="No loading times in this period."
        />
      </Card>
      <Card title="By device" note={deviceSentence(devices) ?? 'Average time until ready.'}>
        <Bars {...load} items={devices} empty="No loading times in this period." />
      </Card>
      <Card
        wide
        title="Before and after each release"
        note="Average loading time, newest first, by when each release was built. Each is compared with the release listed below it."
      >
        {beside.length > 0 ? (
          <ul className="m-0 max-h-96 list-none space-y-3 overflow-y-auto p-0">
            {beside.map((item) => (
              <li key={item.label}>
                <div className="flex items-baseline justify-between gap-3 text-[0.875rem] text-ink">
                  <span className="min-w-0 break-all">{releaseName(item.label)}</span>
                  <span className="shrink-0 font-bold tabular-nums">{loadTime(item.now)}</span>
                </div>
                <div aria-hidden="true" className="mt-1 h-2.5 rounded-r-[4px] bg-tint">
                  <span
                    className="block h-full rounded-r-[4px] bg-[var(--chart-1)]"
                    style={{ width: `${String((item.now / slowest) * 100)}%` }}
                  />
                </div>
                <ChangeNote change={changeOf(item, 'down', loadTime, 'amount')} />
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No release has loading times in this period.</Empty>
        )}
      </Card>
      <Card
        title="Actions that failed"
        note={failures.length ? `${count(sum(failures))} in all.` : undefined}
      >
        <Bars items={failures} good="down" empty="No failed actions in this period." />
      </Card>
      <Card
        title="Errors by release"
        note={
          errors.length
            ? `${count(sum(errors))} in all. A release in use for longer has more time to collect errors.`
            : undefined
        }
      >
        <Bars items={errors} name={releaseName} good="down" empty="No errors in this period." />
      </Card>
    </Grid>
  );
}

const RETURNS: [label: string, name: string][] = [
  ['1', 'Came back after 1 day'],
  ['7', 'Came back after 7 days'],
  ['30', 'Came back after 30 days'],
];

function Retention({ rows, compare }: ReportProps) {
  const returned = itemsOf(rows, 'retention', compare);
  const eligible = itemsOf(rows, 'eligible', compare);
  return (
    <Grid>
      <div className="grid gap-3 md:col-span-2 md:grid-cols-3">
        {RETURNS.map(([label, name]) => {
          const size = find(eligible, label);
          const item = find(returned, label);
          const people = size?.now ?? 0;
          const followUp = `day ${label} after their first visit`;
          return (
            <Card key={label} title={name}>
              {item && people > 0 ? (
                <>
                  <p className="font-bold font-head text-[1.625rem] text-ink leading-tight">
                    {percent(item.now)}
                  </p>
                  <div aria-hidden="true" className="my-2 h-2.5 rounded-r-[4px] bg-tint">
                    <span
                      className="block h-full rounded-r-[4px] bg-[var(--chart-1)]"
                      style={{ width: `${String(Math.min(100, Math.max(0, item.now)))}%` }}
                    />
                  </div>
                  <p className="text-[0.8125rem] text-ink2">
                    About {count(Math.round((item.now / 100) * people))} of{' '}
                    {plural(people, 'person', 'people')} whose {followUp} fell in these dates.
                    {people < FEW ? ' Too few to read much into.' : ''}
                  </p>
                  {/* A percentage of an earlier group of nobody is not a figure to compare with. */}
                  {size?.before ? (
                    <ChangeNote
                      change={changeOf(item, people < FEW ? 'neither' : 'up', percent, 'points')}
                    />
                  ) : null}
                </>
              ) : (
                <Empty>Nobody’s {followUp} fell in these dates. Try a longer range.</Empty>
              )}
            </Card>
          );
        })}
      </div>
      <Card
        wide
        title="Features used by people who come back"
        note="Of the people who used each for the first time, the share who returned within 7 days. This shows what returning people do, not what makes them return, and a rarely used feature can score high by chance."
      >
        <Bars
          items={largestFirst(itemsOf(rows, 'feature', compare))}
          format={percent}
          unit="points"
          top={100}
          empty="Not enough time has passed since anybody first used a feature. Try a longer range."
        />
      </Card>
    </Grid>
  );
}

// --------------------------------------------------------------- insights

interface Insight {
  tone: Tone;
  title: string;
  detail: string;
  /** Larger comes first among its own tone. */
  size: number;
}

/**
 * Whether a count moved by more than chance usually moves it: 20 or more in both periods
 * together, a tenth or more, and twice the spread expected of counts this size.
 */
function clearlyMoved({ now, before }: Item): boolean {
  if (before === null) return false;
  const total = now + before;
  const moved = Math.abs(now - before);
  return total >= FEW && moved >= before * 0.1 && moved >= 2 * Math.sqrt(total);
}

const howMuch = ({ now, before }: Item) => {
  if (!before) return 'from none';
  return `${Math.round((Math.abs(now - before) / before) * 100).toLocaleString('en-US')}%`;
};
const fromTo = (item: Item, format: Format = count) =>
  `From ${format(item.before ?? 0)} to ${format(item.now)}.`;

const COUNTED: { label: string; name: string; good: 'up' | 'down'; perVisit: boolean }[] = [
  { label: 'Active people', name: 'Active people', good: 'up', perVisit: false },
  { label: 'Visits', name: 'Visits', good: 'up', perVisit: false },
  { label: 'RSVPs', name: 'RSVPs', good: 'up', perVisit: true },
  { label: 'Errors', name: 'Errors', good: 'down', perVisit: true },
  { label: 'Failed actions', name: 'Failed actions', good: 'down', perVisit: true },
  { label: 'Empty searches', name: 'Searches that found nothing', good: 'down', perVisit: true },
];

function findInsights(metrics: Item[]): Insight[] {
  const insights: Insight[] = [];
  const visits = find(metrics, 'Visits');
  for (const { label, name, good, perVisit } of COUNTED) {
    const item = find(metrics, label);
    if (typeof item?.before !== 'number' || !clearlyMoved(item)) continue;
    const up = item.now > item.before;
    let tone: Tone = up === (good === 'up') ? 'good' : 'bad';
    let detail = fromTo(item);
    // More visits bring more of everything, so these are also read per visit.
    if (perVisit && visits?.before && visits.now >= FEW && visits.before >= FEW) {
      const rate = (item.now / visits.now) * 100;
      const rateBefore = (item.before / visits.before) * 100;
      const rateUp = rate > rateBefore;
      if (Math.abs(rate - rateBefore) < rateBefore * 0.1) {
        tone = 'plain';
        detail += ` Visits moved about as much, so the rate is steady at ${count(rate)} per 100 visits.`;
      } else {
        if (rateUp !== up) tone = 'plain';
        detail += ` Per 100 visits: ${count(rate)}, ${rateUp ? 'up' : 'down'} from ${count(rateBefore)}.`;
      }
    }
    insights.push({
      tone,
      title: `${name} ${up ? 'rose' : 'fell'} ${howMuch(item)}`,
      detail,
      size: Math.abs(item.now - item.before) / Math.max(1, item.before),
    });
  }

  const home = find(metrics, 'Home load (ms)');
  if (home?.before && home.now > 0) {
    const moved = Math.abs(home.now - home.before);
    if (moved >= 100 && moved >= home.before * 0.1) {
      const slower = home.now > home.before;
      insights.push({
        tone: slower ? 'bad' : 'good',
        title: `Home takes ${howMuch(home)} ${slower ? 'longer' : 'less time'} to load`,
        detail: `${fromTo(home, loadTime)} See Speed & errors for each release.`,
        size: moved / home.before,
      });
    }
  }

  const active = find(metrics, 'Active people');
  if (active?.before && visits?.before && active.now >= FEW && active.before >= FEW) {
    const each: Item = {
      label: 'each',
      now: visits.now / active.now,
      before: visits.before / active.before,
    };
    const moved = Math.abs(each.now - (each.before ?? 0)) / (each.before ?? 1);
    if (moved >= 0.2) {
      const up = each.now > (each.before ?? 0);
      insights.push({
        tone: up ? 'good' : 'bad',
        title: `Each person visits ${up ? 'more' : 'less'} often`,
        detail: `${fromTo(each)} That is visits per active person.`,
        size: moved,
      });
    }
  }

  const order: Record<Tone, number> = { bad: 0, good: 1, plain: 2 };
  return insights.sort((a, b) => order[a.tone] - order[b.tone] || b.size - a.size);
}

const TONES: Record<Tone, { word: string; mark: string; edge: string }> = {
  bad: { word: 'Needs a look', mark: '!', edge: 'border-l-destructive' },
  good: { word: 'Better', mark: '✓', edge: 'border-l-stage-new-text' },
  plain: { word: 'Worth knowing', mark: 'i', edge: 'border-l-grey' },
};

function Insights({ rows }: ReportProps) {
  const metrics = itemsOf(rows, 'metric', true);
  const insights = findInsights(metrics);
  const visits = find(metrics, 'Visits');
  const quiet = (visits?.now ?? 0) + (visits?.before ?? 0) < FEW;
  return (
    <Grid>
      <section aria-label="What changed" className="md:col-span-2">
        {insights.length > 0 ? (
          <ul className="m-0 grid list-none gap-3 p-0 md:grid-cols-2">
            {insights.map(({ tone, title, detail }) => (
              <li
                key={title}
                className={`rounded-[14px] border border-line border-l-4 bg-paper p-4 ${TONES[tone].edge}`}
              >
                <p className={`font-semibold text-[0.8125rem] ${TONE_TEXT[tone]}`}>
                  <span aria-hidden="true" className="mr-1.5 font-bold">
                    {TONES[tone].mark}
                  </span>
                  {TONES[tone].word}
                </p>
                <h3 className="mt-1 font-bold font-head text-[1rem] text-ink">{title}</h3>
                <p className="mt-1 text-[0.875rem] text-ink2">{detail}</p>
              </li>
            ))}
          </ul>
        ) : (
          <Empty>
            {quiet
              ? 'There is too little activity in these dates to spot a change. Try a longer range.'
              : 'Nothing changed clearly compared with the previous period.'}
          </Empty>
        )}
        <p className="mt-2 text-[0.8125rem] text-ink2">
          Small ups and downs are left out. A change shows what moved, not why.
        </p>
      </section>
      {metrics.length > 0 ? (
        <Card wide title="All the figures" note="This period beside the previous one.">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[0.875rem] tabular-nums">
              <thead className="text-[0.8125rem] text-ink2">
                <tr>
                  <th className="py-2 pr-3 font-semibold">Figure</th>
                  <th className="py-2 pr-3 text-right font-semibold">Now</th>
                  <th className="py-2 text-right font-semibold">Before</th>
                </tr>
              </thead>
              <tbody className="text-ink">
                {metrics.map((item) => {
                  const format = item.label.endsWith('(ms)') ? loadTime : count;
                  return (
                    <tr key={item.label} className="border-line border-t">
                      <th scope="row" className="py-2.5 pr-3 font-normal">
                        {item.label.replace(' (ms)', '')}
                      </th>
                      <td className="py-2.5 pr-3 text-right font-bold">{format(item.now)}</td>
                      <td className="py-2.5 text-right">
                        {item.before === null ? 'No data' : format(item.before)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}
    </Grid>
  );
}

const SECTIONS: Record<string, (props: ReportProps) => ReactNode> = {
  live: Live,
  engagement: Engagement,
  journeys: Journeys,
  heatmaps: Heatmaps,
  performance: Performance,
  retention: Retention,
  insights: Insights,
};

export function Reports({ section, rows, compare, updated }: ReportProps & { section: string }) {
  const Section = SECTIONS[section];
  if (!Section) return <Empty>There is no report with this name.</Empty>;
  // Heatmaps can still be opened with nothing counted, and Live says that nobody is on.
  if (rows.length === 0 && section !== 'heatmaps' && section !== 'live') {
    return (
      <Empty>
        <strong className="text-ink">Nothing recorded in these dates.</strong> Only people who
        agreed to analytics are counted. Try a longer range or other filters.
      </Empty>
    );
  }
  return <Section updated={updated} key={section} rows={rows} compare={compare} />;
}
