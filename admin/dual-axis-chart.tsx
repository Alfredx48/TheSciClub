import { useEffect, useRef, useState } from 'react';

/**
 * A line chart with an axis on each side, for App speed (the owner, 2026-12-05: "# page loads
 * per minute on the left y-axis and # RPCs per page load on the right"). Plain SVG, like the
 * Page speed charts: the club has no chart library.
 *
 * Series on the left axis are solid, those on the right dashed or dotted, and the legend says
 * which axis each is on, so the two scales are never read against the wrong side. A bucket with
 * no data leaves a gap in the line rather than a drop to zero.
 */

export interface ChartSeries {
  name: string;
  side: 'left' | 'right';
  color: string;
  /** Dashed for the right axis; dotted for its second series. */
  dash?: string;
  /** Lighter, for a second series on the same side. */
  faded?: boolean;
  values: readonly (number | null)[];
  format: (value: number) => string;
}

export type ChartUnit = 'minute' | 'hour' | 'day';

const ZONE = 'America/Los_Angeles';

/**
 * A round top for an axis of four equal steps, so every gridline reads as a round number: each
 * step is 1, 2, 2.5 or 5 times a power of ten, and at least 1 when the values are whole counts.
 */
export function axisTop(max: number, whole = false): number {
  if (!(max > 0)) return whole ? 4 : 1;
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const steps = whole && power < 10 ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10];
  const step = (steps.find((n) => n * power >= rough) ?? 10) * power;
  return 4 * (whole ? Math.max(1, Math.round(step)) : step);
}

/** Where a bucket sits in its clock (the minute of the hour, the hour of the day), for round ticks. */
function clockOf(iso: string, unit: ChartUnit): number {
  if (unit === 'day') return 0;
  const parts = new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
    timeZone: ZONE,
  }).formatToParts(new Date(iso));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return unit === 'minute' ? part('minute') : part('hour');
}

export function bucketLabel(iso: string, unit: ChartUnit, long = false): string {
  const date = new Date(iso);
  if (unit === 'day') {
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      ...(long ? { weekday: 'short' } : {}),
      timeZone: ZONE,
    });
  }
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    ...(unit === 'minute' ? { minute: '2-digit' } : {}),
    // Over 48 hours a time needs its day.
    ...(long || unit === 'hour' ? { weekday: 'short' } : {}),
    timeZone: ZONE,
  });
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

function LineSample({ series }: { series: ChartSeries }) {
  return (
    <svg width="22" height="8" aria-hidden="true" className="flex-none">
      <line
        x1="1"
        x2="21"
        y1="4"
        y2="4"
        stroke={series.color}
        strokeOpacity={series.faded ? 0.6 : 1}
        strokeWidth={2.5}
        strokeDasharray={series.dash}
        strokeLinecap="round"
      />
    </svg>
  );
}

export function DualAxisChart({
  title,
  buckets,
  unit,
  series,
  leftFormat,
  rightFormat,
}: {
  title: string;
  /** Each bucket's start, ISO. */
  buckets: readonly string[];
  unit: ChartUnit;
  series: readonly ChartSeries[];
  leftFormat: (value: number) => string;
  rightFormat: (value: number) => string;
}) {
  const [box, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);

  const height = 190;
  const margin = { top: 10, right: 56, bottom: 24, left: 56 };
  const plotW = Math.max(0, width - margin.left - margin.right);
  const plotH = height - margin.top - margin.bottom;
  const count = buckets.length;
  const last = count - 1;
  const top = (side: 'left' | 'right') => {
    const values = series
      .filter((s) => s.side === side)
      .flatMap((s) => s.values.filter((v): v is number => v !== null));
    return axisTop(
      values.reduce((m, v) => Math.max(m, v), 0),
      values.every((v) => Number.isInteger(v)),
    );
  };
  const tops = { left: top('left'), right: top('right') };
  const x = (index: number) => margin.left + (count <= 1 ? plotW / 2 : (index / last) * plotW);
  const y = (value: number, side: 'left' | 'right') =>
    margin.top + plotH - (value / tops[side]) * plotH;
  const path = (s: ChartSeries) => {
    let d = '';
    let pen = false;
    s.values.forEach((v, i) => {
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v, s.side).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  // A lone point between gaps draws nothing as a path: a dot shows it.
  const lone = (s: ChartSeries, i: number) =>
    s.values[i] !== null &&
    (s.values[i - 1] ?? null) === null &&
    (s.values[i + 1] ?? null) === null;
  // Ticks on round times (every 5 or 10 minutes, every 6 hours), as many as fit.
  const fit = Math.max(1, Math.floor(plotW / (unit === 'hour' ? 80 : 70)));
  const rough = Math.ceil(count / fit);
  const every =
    unit === 'day'
      ? rough
      : // Steps that divide the hour or the day, so ticks fall on the same marks every time.
        ((unit === 'minute' ? [1, 2, 3, 5, 10, 15, 20, 30] : [1, 2, 3, 4, 6, 12, 24]).find(
          (n) => n >= rough,
        ) ?? (unit === 'minute' ? 30 : 24));
  const ticked = (iso: string, i: number) =>
    unit === 'day' ? (last - i) % every === 0 : clockOf(iso, unit) % every === 0;
  const shown = hover;

  function pick(clientX: number, element: SVGRectElement) {
    if (count === 0) return;
    const left = element.getBoundingClientRect().left;
    const fraction = plotW > 0 ? (clientX - left) / plotW : 0;
    setHover(Math.min(last, Math.max(0, Math.round(fraction * last))));
  }

  const left = series.filter((s) => s.side === 'left');
  const right = series.filter((s) => s.side === 'right');

  return (
    <figure className="m-0">
      <figcaption>
        <p className="font-bold text-[0.875rem] text-ink">{title}</p>
        <div className="mt-1 flex flex-wrap justify-between gap-x-4 gap-y-1 text-[0.75rem] text-ink2">
          <span className="flex flex-wrap gap-x-3 gap-y-1">
            <span className="font-semibold text-ink">Left axis:</span>
            {left.map((s) => (
              <span key={s.name} className="inline-flex items-center gap-1.5">
                <LineSample series={s} />
                {s.name}
              </span>
            ))}
          </span>
          <span className="flex flex-wrap gap-x-3 gap-y-1">
            <span className="font-semibold text-ink">Right axis:</span>
            {right.map((s) => (
              <span key={s.name} className="inline-flex items-center gap-1.5">
                <LineSample series={s} />
                {s.name}
              </span>
            ))}
          </span>
        </div>
      </figcaption>
      <div ref={box} className="relative mt-1 w-full">
        {width > 0 ? (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`${title}: ${series.map((s) => s.name).join(', ')}. The numbers are in the table below the charts.`}
          >
            {[0, 0.25, 0.5, 0.75, 1].map((f) => (
              <g key={f}>
                <line
                  x1={margin.left}
                  x2={margin.left + plotW}
                  y1={margin.top + plotH - f * plotH}
                  y2={margin.top + plotH - f * plotH}
                  stroke="var(--line)"
                  strokeWidth={1}
                  strokeDasharray={f === 0 ? undefined : '2 4'}
                />
                <text
                  x={margin.left - 6}
                  y={margin.top + plotH - f * plotH}
                  dy="0.32em"
                  textAnchor="end"
                  fontSize={11}
                  fill="var(--grey)"
                >
                  {leftFormat(tops.left * f)}
                </text>
                <text
                  x={margin.left + plotW + 6}
                  y={margin.top + plotH - f * plotH}
                  dy="0.32em"
                  fontSize={11}
                  fill="var(--grey)"
                >
                  {rightFormat(tops.right * f)}
                </text>
              </g>
            ))}
            {buckets.map((b, i) =>
              ticked(b, i) ? (
                <text
                  key={b}
                  x={x(i)}
                  y={height - 6}
                  textAnchor="middle"
                  fontSize={11}
                  fill="var(--grey)"
                >
                  {bucketLabel(b, unit)}
                </text>
              ) : null,
            )}
            {shown !== null ? (
              <line
                x1={x(shown)}
                x2={x(shown)}
                y1={margin.top}
                y2={margin.top + plotH}
                stroke="var(--grey)"
                strokeWidth={1}
              />
            ) : null}
            {series.map((s) => (
              <g key={s.name}>
                <path
                  d={path(s)}
                  fill="none"
                  stroke={s.color}
                  strokeOpacity={s.faded ? 0.6 : 1}
                  strokeWidth={2}
                  strokeDasharray={s.dash}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {s.values.map((v, i) =>
                  v !== null && (i === shown || lone(s, i)) ? (
                    <circle
                      // biome-ignore lint/suspicious/noArrayIndexKey: a bucket's place is its key
                      key={i}
                      cx={x(i)}
                      cy={y(v, s.side)}
                      r={i === shown ? 4 : 3}
                      fill={s.color}
                      fillOpacity={s.faded ? 0.6 : 1}
                      stroke="var(--paper)"
                      strokeWidth={1.5}
                    />
                  ) : null,
                )}
              </g>
            ))}
            <rect
              x={margin.left}
              y={margin.top}
              width={plotW}
              height={plotH}
              fill="transparent"
              onPointerMove={(event) => {
                pick(event.clientX, event.currentTarget);
              }}
              onPointerDown={(event) => {
                pick(event.clientX, event.currentTarget);
              }}
              onPointerLeave={() => {
                setHover(null);
              }}
            />
          </svg>
        ) : (
          <div style={{ height }} />
        )}
        {shown !== null && buckets[shown] ? (
          <div
            role="status"
            className="pointer-events-none absolute top-0 z-10 rounded-[10px] border border-line bg-paper px-2.5 py-1.5 text-[0.75rem] text-ink shadow-[0_6px_18px_rgba(10,20,35,.18)]"
            style={
              x(shown) > width / 2 ? { right: width - x(shown) + 10 } : { left: x(shown) + 10 }
            }
          >
            <p className="font-bold">{bucketLabel(buckets[shown], unit, true)}</p>
            {series.map((s) => {
              const v = s.values[shown] ?? null;
              return (
                <p key={s.name} className="flex items-center gap-1.5 tabular-nums">
                  <LineSample series={s} />
                  {s.name}: {v === null ? 'none' : s.format(v)}
                </p>
              );
            })}
          </div>
        ) : null}
      </div>
    </figure>
  );
}
