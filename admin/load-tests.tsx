import { useEffect, useMemo, useRef, useState } from 'react';
import { SegmentPills } from '@/components/segment-pills';
import { cn } from '@/lib/utils';

/**
 * Load tests (the owner, 2026-12-03: "logging the nightly load tests … simple and easy to
 * understand with stats to back it up and the changes that improved or hurt", for a product
 * manager rather than an engineer). Every night, robots act like members on a copy of the club
 * in growing groups until the database cannot keep up; this shows how many it handled, how fast
 * pages were, and what changed.
 *
 * /load-tests.json is admin/public/load-tests.json, written by the load-test kit's
 * report/admin_export.py from its own nightly results after each night and committed to staging.
 * The repository is public, so that file keeps only the plain results: no security findings.
 */

type Plan = 'pro' | 'free';
type Effect = 'helped' | 'hurt';

interface Stage {
  members: number;
  again: boolean;
  tour: boolean;
  minutes: number;
  passed: boolean;
  actions: number;
  failed: number;
  serverErrors: number;
  /** Seconds: half of the page reads finished within it. */
  typical: number | null;
  /** Seconds: the slowest 5% of page reads took at least this. */
  slow: number | null;
  how: string;
}

interface PlanNight {
  /** The most members the night judged handled. */
  carried: number;
  /** The biggest group tried. */
  most: number;
  direction: string | null;
  headline: string;
  /** A whole club this could serve, low and high (a rough estimate). */
  clubSize: [number, number] | null;
  stages: Stage[];
}

interface ChangeEffect {
  what: string;
  effect: Effect;
  plans: Plan[];
  why: string;
}

export interface Night {
  date: string;
  label: string;
  release: string | null;
  plans: Partial<Record<Plan, PlanNight>>;
  changes: ChangeEffect[];
}

const PLAN_NAME: Record<Plan, string> = { pro: 'Pro plan', free: 'Free plan' };
const PLAN_ABOUT: Record<Plan, string> = {
  pro: 'The paid database plan, tested up to 105 robots.',
  free: 'The free database plan, tested to see how far it would go.',
};
const PLAN_COLOR: Record<Plan, string> = { pro: 'var(--chart-1)', free: 'var(--chart-2)' };

const SECTION_HEAD =
  'font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]';
const CARD = 'rounded-[14px] border border-line bg-paper p-3';
const n0 = (n: number) => n.toLocaleString('en-US');
const sec = (s: number | null) => (s === null ? '–' : `${s.toFixed(1)} s`);

/**
 * One robot is about this many real members online at the same moment (the owner's method,
 * 2026-11-05; the load-test kit's report/nightly.py and admin_export.py use the same guess). A
 * robot acts every half minute for the whole stage and never hides its tab; a member reads,
 * pauses and leaves the app in the background. An estimate until real usage can check it.
 */
export const ROBOT_TO_MEMBERS: readonly [number, number] = [1.5, 3];
/** Robots as members online at once, low and high. */
export function membersAtOnce(robots: number): [number, number] {
  return [Math.round(robots * ROBOT_TO_MEMBERS[0]), Math.round(robots * ROBOT_TO_MEMBERS[1])];
}
const SCALE = [5, 10, 15, 20, 50, 105];

/** What a number of robots means in members (the owner, 2026-12-05: at the top of the tab). */
function RobotsAsMembers() {
  return (
    <section aria-labelledby="as-members-heading" className={cn(CARD, 'mt-3')}>
      <h2 id="as-members-heading" className="font-semibold text-ink">
        Robots and members
      </h2>
      <p className="mt-1 max-w-[70ch] text-[0.8125rem] text-ink2 leading-[1.5]">
        A robot never stops: it acts every half minute and never puts the phone down. A member
        reads, pauses and leaves the app in the background. So{' '}
        <strong className="text-ink">
          1 robot is about {ROBOT_TO_MEMBERS[0]} to {ROBOT_TO_MEMBERS[1]} members online at once
        </strong>{' '}
        (an estimate, not yet measured). In one shared conversation, as on a call, it is closer to 1
        to 1: a robot acting every 15 seconds makes about as many requests as a person did (see
        Group tests below).
      </p>
      <div className="mt-2 overflow-x-auto">
        <table className="text-[0.8125rem] tabular-nums">
          <thead>
            <tr className="text-left text-[0.75rem] text-ink2">
              <th scope="row" className="pr-3 font-normal">
                Robots
              </th>
              {SCALE.map((r) => (
                <th key={r} scope="col" className="px-2 text-right font-semibold text-ink">
                  {r}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row" className="pr-3 text-left font-normal text-[0.75rem] text-ink2">
                Members at once
              </th>
              {SCALE.map((r) => {
                const [low, high] = membersAtOnce(r);
                return (
                  <td key={r} className="whitespace-nowrap px-2 text-right text-ink">
                    {low}–{high}
                  </td>
                );
              })}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** The group the night's result rests on: the biggest that passed, else the first tried. */
export function topStage(plan: PlanNight): Stage | undefined {
  const passed = plan.stages.filter((s) => s.passed && s.members <= plan.carried);
  return passed.at(-1) ?? plan.stages[0];
}

/** How many nights in a row, ending with the last, the plan handled every robot it tried. */
export function fullStreak(nights: Night[], plan: Plan): number {
  let streak = 0;
  for (let i = nights.length - 1; i >= 0; i--) {
    const p = nights[i]?.plans[plan];
    if (!p || p.carried === 0 || p.carried < p.most) break;
    streak++;
  }
  return streak;
}

function Verdict({ text }: { text: string | null }) {
  if (!text) return null;
  const lower = text.toLowerCase();
  const tone = /better|further/.test(lower)
    ? 'good'
    : /worse|stopped/.test(lower)
      ? 'bad'
      : 'neutral';
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 font-semibold text-[0.71875rem]',
        tone === 'good' && 'bg-[color-mix(in_srgb,var(--stage-new)_14%,transparent)] text-ink',
        tone === 'bad' && 'bg-danger-lt text-danger-ink',
        tone === 'neutral' && 'bg-tint text-ink2',
      )}
    >
      {tone === 'good' ? '▲ ' : tone === 'bad' ? '▼ ' : '● '}
      {text}
    </span>
  );
}

function EffectChip({ effect }: { effect: Effect }) {
  return (
    <span
      className={cn(
        'inline-flex w-[4.5rem] shrink-0 items-center justify-center rounded-full py-0.5 font-semibold text-[0.71875rem]',
        effect === 'helped'
          ? 'bg-[color-mix(in_srgb,var(--stage-new)_14%,transparent)] text-ink'
          : 'bg-danger-lt text-danger-ink',
      )}
    >
      {effect === 'helped' ? '▲ Helped' : '▼ Hurt'}
    </span>
  );
}

/**
 * A night that handled none of its groups is not "the plan handles nobody" (the owner,
 * 2026-12-03): it starts at 10 robots. Its best night of the last week says what it can carry.
 */
export function bestRecent(nights: Night[], plan: Plan, days = 7): Night | undefined {
  const last = nights.at(-1);
  if (!last) return undefined;
  const since = new Date(`${last.date}T00:00:00Z`).getTime() - days * 86_400_000;
  let best: Night | undefined;
  for (const night of nights) {
    const carried = night.plans[plan]?.carried ?? 0;
    if (new Date(`${night.date}T00:00:00Z`).getTime() <= since || carried === 0) continue;
    if (!best || carried >= (best.plans[plan]?.carried ?? 0)) best = night;
  }
  return best;
}

function PlanCard({
  plan,
  night,
  before,
  nights,
}: {
  plan: Plan;
  night: Night;
  before?: Night;
  nights: Night[];
}) {
  const p = night.plans[plan];
  if (!p) return null;
  const best = p.carried === 0 ? bestRecent(nights, plan) : undefined;
  const bestPlan = best?.plans[plan];
  const lasted = p.stages
    .map(
      (s) =>
        `${String(s.members)} robots lasted ${String(s.minutes)} of ${s.tour ? '10' : '15'} minutes`,
    )
    .join(', ');
  const club = bestPlan?.clubSize ?? p.clubSize;
  const handled = bestPlan ? bestPlan.carried : p.carried;
  const [atOnceLow, atOnceHigh] = membersAtOnce(handled);
  const top = topStage(p);
  const was = before?.plans[plan];
  const wasTop = was ? was.stages.find((s) => s.members === top?.members && s.passed) : undefined;
  const actions = p.stages.reduce((sum, s) => sum + s.actions, 0);
  const failed = p.stages.reduce((sum, s) => sum + s.failed, 0);
  const serverErrors = p.stages.reduce((sum, s) => sum + s.serverErrors, 0);
  return (
    <section aria-label={PLAN_NAME[plan]} className={cn(CARD, 'flex-1 basis-72')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold text-ink">{PLAN_NAME[plan]}</h3>
        <Verdict text={p.direction} />
      </div>
      <p className="mt-2 font-display font-semibold text-[2rem] text-ink leading-none tabular-nums">
        {handled}
        <span className="font-body font-normal text-[0.875rem] text-ink2">
          {' '}
          {best
            ? `robots handled, its best night this week (${best.label})`
            : `of ${String(p.most)} robots handled`}
        </span>
      </p>
      {handled > 0 ? (
        <p className="mt-1 text-[0.8125rem] text-ink">
          About{' '}
          <strong>
            {atOnceLow} to {atOnceHigh} members online at once
          </strong>
        </p>
      ) : null}
      {bestPlan ? (
        <p className="mt-1 text-[0.75rem] text-ink2">
          On {night.label} it hit server errors before any group finished: {lasted}.
        </p>
      ) : was ? (
        <p className="mt-1 text-[0.75rem] text-ink2">
          {was.carried === p.carried
            ? `Same as ${before.label}.`
            : `${before.label}: ${String(was.carried)}.`}
        </p>
      ) : null}
      <p className="mt-2 text-[0.8125rem] text-ink leading-[1.5]">{p.headline}</p>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[0.8125rem]">
        <div>
          <dt className="text-[0.75rem] text-ink2">Actions done</dt>
          <dd className="font-semibold text-ink tabular-nums">
            {n0(actions)} <span className="font-normal text-ink2">({n0(failed)} failed)</span>
          </dd>
        </div>
        <div>
          <dt className="text-[0.75rem] text-ink2">Server errors</dt>
          <dd
            className={cn(
              'font-semibold tabular-nums',
              serverErrors ? 'text-destructive' : 'text-ink',
            )}
          >
            {n0(serverErrors)}
          </dd>
        </div>
        {top ? (
          <>
            <div>
              <dt className="text-[0.75rem] text-ink2">Typical page, at {top.members}</dt>
              <dd className="font-semibold text-ink tabular-nums">
                {sec(top.typical)}
                {wasTop ? (
                  <span className="font-normal text-ink2"> (was {sec(wasTop.typical)})</span>
                ) : null}
              </dd>
            </div>
            <div>
              <dt className="text-[0.75rem] text-ink2">Slowest pages, at {top.members}</dt>
              <dd className="font-semibold text-ink tabular-nums">
                {sec(top.slow)}
                {wasTop ? (
                  <span className="font-normal text-ink2"> (was {sec(wasTop.slow)})</span>
                ) : null}
              </dd>
            </div>
          </>
        ) : null}
      </dl>
      {club ? (
        <p className="mt-3 rounded-[10px] bg-tint px-2.5 py-2 text-[0.8125rem] text-ink">
          Enough for a club of about{' '}
          <strong>
            {n0(club[0])} to {n0(club[1])} members
          </strong>{' '}
          <span className="text-ink2">({best ? `from ${best.label}, ` : ''}a rough estimate)</span>
        </p>
      ) : (
        <p className="mt-3 rounded-[10px] bg-danger-lt px-2.5 py-2 text-[0.8125rem] text-danger-ink">
          Did not handle even its smallest group.
        </p>
      )}
    </section>
  );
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

/** Robots handled, night by night: one line a plan, the same scale for both. */
function HandledChart({ nights }: { nights: Night[] }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const height = 200;
  const pad = { left: 34, right: 12, top: 14, bottom: 24 };
  const top = 120;
  const plotW = Math.max(0, width - pad.left - pad.right);
  const plotH = height - pad.top - pad.bottom;
  const x = (i: number) =>
    pad.left + (nights.length > 1 ? (i / (nights.length - 1)) * plotW : plotW / 2);
  const y = (v: number) => pad.top + plotH - (v / top) * plotH;
  const step = Math.max(1, Math.ceil(nights.length / Math.max(1, Math.floor(plotW / 56))));
  const shown = hover === null ? null : nights[hover];
  const plans: Plan[] = ['free', 'pro'];
  // The night nearest the pointer.
  const pick = (clientX: number, target: SVGRectElement) => {
    const box = target.getBoundingClientRect();
    const at = nights.length > 1 ? ((clientX - box.left) / box.width) * (nights.length - 1) : 0;
    setHover(Math.min(nights.length - 1, Math.max(0, Math.round(at))));
  };
  return (
    <section aria-labelledby="handled-heading" className={cn(CARD, 'mt-3')}>
      <h3 id="handled-heading" className="font-semibold text-ink">
        Robots handled each night
      </h3>
      <p className="text-[0.75rem] text-ink2">
        The biggest group the database served with no server errors. Higher is better; 105 is every
        robot there is.
      </p>
      <ul className="mt-2 flex flex-wrap gap-4 text-[0.75rem] text-ink">
        {plans.map((plan) => (
          <li key={plan} className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="inline-block h-[3px] w-4 rounded-full"
              style={{ background: PLAN_COLOR[plan] }}
            />
            {PLAN_NAME[plan]}
          </li>
        ))}
      </ul>
      <div ref={ref} className="relative mt-1">
        <p className="min-h-5 text-[0.75rem] text-ink" aria-live="polite">
          {shown
            ? `${shown.label}: Pro ${String(shown.plans.pro?.carried ?? '–')}, Free ${String(shown.plans.free?.carried ?? '–')}`
            : 'Point at or tap a night for its numbers.'}
        </p>
        {width > 0 ? (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`Robots handled on ${String(nights.length)} nights. The list of nights below has every number.`}
          >
            {[0, 50, 100].map((v) => (
              <g key={v}>
                <line
                  x1={pad.left}
                  x2={width - pad.right}
                  y1={y(v)}
                  y2={y(v)}
                  stroke="var(--line)"
                  strokeWidth={1}
                />
                <text
                  x={pad.left - 6}
                  y={y(v) + 4}
                  textAnchor="end"
                  className="fill-grey text-[0.6875rem]"
                >
                  {v}
                </text>
              </g>
            ))}
            {shown && hover !== null ? (
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={pad.top}
                y2={pad.top + plotH}
                stroke="var(--grey)"
                strokeWidth={1}
              />
            ) : null}
            {plans.map((plan) => {
              const points = nights
                .map((night, i) => [i, night.plans[plan]?.carried] as const)
                .filter((pt): pt is readonly [number, number] => pt[1] !== undefined);
              return (
                <g key={plan}>
                  <polyline
                    fill="none"
                    stroke={PLAN_COLOR[plan]}
                    strokeWidth={2}
                    strokeLinejoin="round"
                    points={points.map(([i, v]) => `${String(x(i))},${String(y(v))}`).join(' ')}
                  />
                  {points.map(([i, v]) => (
                    <circle
                      key={i}
                      cx={x(i)}
                      cy={y(v)}
                      r={hover === i ? 5 : 3.5}
                      fill={PLAN_COLOR[plan]}
                      stroke="var(--paper)"
                      strokeWidth={2}
                    />
                  ))}
                </g>
              );
            })}
            {nights.map((night, i) =>
              (i % step === 0 && i <= nights.length - 1 - step) || i === nights.length - 1 ? (
                <text
                  key={night.date}
                  x={x(i)}
                  y={height - 6}
                  textAnchor={i === nights.length - 1 ? 'end' : i === 0 ? 'start' : 'middle'}
                  className="fill-grey text-[0.6875rem]"
                >
                  {night.label}
                </text>
              ) : null,
            )}
            <rect
              x={pad.left}
              y={pad.top}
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
        ) : null}
      </div>
    </section>
  );
}

const EFFECTS = [
  ['all', 'All'],
  ['helped', 'Helped'],
  ['hurt', 'Hurt'],
] as const;

function Changes({ nights }: { nights: Night[] }) {
  const [effect, setEffect] = useState<(typeof EFFECTS)[number][0]>('all');
  const [all, setAll] = useState(false);
  const list = useMemo(
    () =>
      nights
        .flatMap((night) => night.changes.map((change) => ({ night, change })))
        .reverse()
        .filter(({ change }) => effect === 'all' || change.effect === effect),
    [nights, effect],
  );
  const helped = nights.reduce(
    (n, x) => n + x.changes.filter((c) => c.effect === 'helped').length,
    0,
  );
  const hurt = nights.reduce((n, x) => n + x.changes.filter((c) => c.effect === 'hurt').length, 0);
  const shown = all ? list : list.slice(0, 8);
  return (
    <section aria-labelledby="changes-heading" className="mt-5">
      <h2 id="changes-heading" className={SECTION_HEAD}>
        What helped and what hurt
      </h2>
      <p className="mt-1 text-[0.8125rem] text-ink2 leading-[1.5]">
        Changes to the app or the database that moved the results: {helped} helped, {hurt} hurt
        since the first night. Changes with no visible effect are left out.
      </p>
      <SegmentPills segments={EFFECTS} value={effect} onChange={setEffect} />
      <ul className={cn(CARD, 'divide-y divide-line p-0')}>
        {shown.map(({ night, change }) => (
          <li key={`${night.date}-${change.what}`} className="px-3 py-2.5">
            <div className="flex items-start gap-2">
              <EffectChip effect={change.effect} />
              <div className="min-w-0">
                <p className="text-[0.8125rem] text-ink leading-[1.45]">{change.what}</p>
                <p className="mt-0.5 text-[0.71875rem] text-grey">
                  {night.label} · {change.plans.map((p) => PLAN_NAME[p]).join(' and ')}
                </p>
                {change.why ? (
                  <details className="mt-1">
                    <summary className="min-h-11 cursor-pointer content-center text-[0.75rem] text-ink2 md:min-h-6">
                      The numbers
                    </summary>
                    <p className="pb-1 text-[0.75rem] text-ink2 leading-[1.5]">{change.why}</p>
                  </details>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
      {list.length > shown.length ? (
        <button
          type="button"
          onClick={() => {
            setAll(true);
          }}
          className="mt-2 min-h-11 font-semibold text-[0.8125rem] text-ink2 underline underline-offset-2"
        >
          Show all {list.length}
        </button>
      ) : null}
    </section>
  );
}

function StageTable({ plan, p }: { plan: Plan; p: PlanNight }) {
  const cell = 'px-2 py-1.5 align-top tabular-nums';
  return (
    <div className="mt-2">
      <h4 className="font-semibold text-[0.8125rem] text-ink">
        {PLAN_NAME[plan]}: {p.carried} of {p.most} handled
      </h4>
      <p className="text-[0.8125rem] text-ink2 leading-[1.5]">{p.headline}</p>
      <div className="mt-1 overflow-x-auto">
        <table className="w-full text-[0.75rem]">
          <caption className="sr-only">{PLAN_NAME[plan]}, group by group</caption>
          <thead>
            <tr className="text-left text-ink">
              <th scope="col" className="px-2 py-1 font-semibold">
                Robots
              </th>
              <th scope="col" className="px-2 py-1 font-semibold">
                Result
              </th>
              <th scope="col" className="px-2 py-1 font-semibold">
                Actions
              </th>
              <th scope="col" className="px-2 py-1 font-semibold">
                Failed
              </th>
              <th scope="col" className="px-2 py-1 font-semibold">
                Typical page
              </th>
              <th scope="col" className="px-2 py-1 font-semibold">
                Slowest pages
              </th>
            </tr>
          </thead>
          <tbody>
            {p.stages.map((s, i) => (
              <tr key={`${String(s.members)}-${String(i)}`} className="border-line border-t">
                <th scope="row" className={cn(cell, 'text-left font-medium text-ink')}>
                  {s.members}
                  {s.again ? ' again' : ''}
                </th>
                <td className={cell} title={s.how}>
                  {s.passed ? (
                    <span className="text-ink">✓ Passed</span>
                  ) : (
                    <span className="text-destructive">
                      ✗ {s.serverErrors ? `${String(s.serverErrors)} server errors` : 'Fell short'}
                    </span>
                  )}
                </td>
                <td className={cell}>{n0(s.actions)}</td>
                <td className={cell}>{n0(s.failed)}</td>
                <td className={cell}>{sec(s.typical)}</td>
                <td className={cell}>{sec(s.slow)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Nights({ nights }: { nights: Night[] }) {
  return (
    <section aria-labelledby="nights-heading" className="mt-5">
      <h2 id="nights-heading" className={SECTION_HEAD}>
        Every night
      </h2>
      <ul className="mt-2 space-y-2">
        {[...nights].reverse().map((night) => (
          <li key={night.date}>
            <details className={cn(CARD, 'py-1.5')}>
              <summary className="flex min-h-11 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-[0.8125rem] md:min-h-8">
                <span className="font-semibold text-ink">{night.label}</span>
                {(['free', 'pro'] as const).map((plan) => {
                  const p = night.plans[plan];
                  return p ? (
                    <span key={plan} className="text-ink2 tabular-nums">
                      {plan === 'pro' ? 'Pro' : 'Free'} {p.carried}/{p.most}
                    </span>
                  ) : null;
                })}
                {night.changes.length ? (
                  <span className="text-grey">
                    {night.changes.filter((c) => c.effect === 'helped').length} helped ·{' '}
                    {night.changes.filter((c) => c.effect === 'hurt').length} hurt
                  </span>
                ) : null}
              </summary>
              {night.release ? (
                <p className="mt-1 text-[0.71875rem] text-grey">Tested {night.release}</p>
              ) : null}
              {(['free', 'pro'] as const).map((plan) => {
                const p = night.plans[plan];
                return p ? <StageTable key={plan} plan={plan} p={p} /> : null;
              })}
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One group test: robots all in one conversation, acting on the same beat (the owner, 2026-12-11). */
interface GroupTest {
  date: string;
  label: string;
  /** 'made-up' members, or a 'copy' of the live club's data. */
  data: 'made-up' | 'copy';
  robots: number;
  /** Seconds between rounds: every robot acts once a round. */
  pace: number;
  /** Minutes it ran before finishing or being stopped. */
  minutes: number;
  /** True when it was stopped before its full time. */
  stopped: boolean;
  perMinute: number;
  perRobot: number;
  /** Seconds a message took to appear on the others' screens: half of them, and the slowest tenth. */
  typical: number | null;
  slow: number | null;
  serverErrors: number;
  notSeen: number;
  passed: boolean;
  how: string;
}

interface GroupTests {
  call: {
    label: string;
    people: number;
    devices: number;
    perMinute: number;
    perDevice: number;
    what: string;
  };
  tests: GroupTest[];
}

/**
 * Four people tried the app together on a video call on 2026-12-11 and the database stalled
 * (the owner: "why did the loadtest not show the same?"). The nightly groups spread robots over
 * many conversations; these put them all in one, acting at the same moments, and count the
 * requests each makes. Read from /group-tests.json (admin/public), written by the load-test kit's
 * report/group_export.py.
 */
function GroupTestsSection() {
  const [data, setData] = useState<GroupTests | null>(null);
  useEffect(() => {
    let live = true;
    void fetch('/group-tests.json', { cache: 'no-store' })
      .then((response) => (response.ok ? (response.json() as Promise<GroupTests>) : null))
      .catch(() => null)
      .then((body) => {
        if (live && body && Array.isArray(body.tests)) setData(body);
      });
    return () => {
      live = false;
    };
  }, []);
  if (!data) return null;
  const cell = 'px-2 py-1.5 align-top tabular-nums';
  const head = 'px-2 py-1 font-semibold';
  return (
    <section aria-labelledby="group-heading" className="mt-5">
      <h2 id="group-heading" className={SECTION_HEAD}>
        Group tests: everyone in one conversation
      </h2>
      <p className="mt-1 max-w-[70ch] text-[0.8125rem] text-ink2 leading-[1.5]">
        The nightly groups spread robots over many conversations. On a call, everybody is in the
        same conversation at the same moment, sending, typing and opening photos together. These
        tests put robots in one conversation and have them all act on the same beat, then count the
        requests each one makes to the database.
      </p>
      <div className={cn(CARD, 'mt-2')}>
        <h3 className="font-semibold text-ink">{data.call.label}</h3>
        <p className="mt-1 max-w-[70ch] text-[0.8125rem] text-ink2 leading-[1.5]">
          {data.call.what}{' '}
          <strong className="text-ink">
            About {n0(data.call.perMinute)} requests a minute from {data.call.devices} devices,
            about {n0(data.call.perDevice)} a minute for each of the busiest.
          </strong>
        </p>
      </div>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[34rem] text-[0.75rem]">
          <caption className="sr-only">Group tests, one row each</caption>
          <thead>
            <tr className="text-left text-ink">
              <th scope="col" className={head}>
                Test
              </th>
              <th scope="col" className={head}>
                Robots
              </th>
              <th scope="col" className={head}>
                Requests a minute
              </th>
              <th scope="col" className={head}>
                A message arrives in
              </th>
              <th scope="col" className={head}>
                Result
              </th>
            </tr>
          </thead>
          <tbody>
            {data.tests.map((t) => (
              <tr
                key={`${t.date}-${t.data}-${String(t.robots)}-${String(t.pace)}`}
                className="border-line border-t"
              >
                <th
                  scope="row"
                  className={cn(cell, 'text-left font-medium text-ink')}
                  title={t.how}
                >
                  {t.label}
                  <span className="block font-normal text-ink2">
                    {t.data === 'copy' ? 'Copy of the live club' : 'Made-up club'}, a round every{' '}
                    {t.pace} s
                  </span>
                </th>
                <td className={cell}>{t.robots}</td>
                <td className={cell}>
                  {n0(t.perMinute)}
                  <span className="block text-ink2">{n0(t.perRobot)} each</span>
                </td>
                <td className={cell}>
                  {sec(t.typical)}
                  <span className="block text-ink2">slowest tenth {sec(t.slow)}</span>
                </td>
                <td className={cell}>
                  {t.passed ? (
                    <span className="text-ink">✓ Handled</span>
                  ) : (
                    <span className="text-destructive">
                      {t.stopped
                        ? `✗ Stopped after ${String(t.minutes)} min`
                        : '✗ Ran its time, with problems'}
                      <span className="block text-ink2">
                        {t.serverErrors ? `${String(t.serverErrors)} server errors` : 'too slow'}
                        {t.notSeen ? `, ${String(t.notSeen)} not seen in 60 s` : ''}
                      </span>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function LoadTests() {
  const [nights, setNights] = useState<Night[] | 'loading' | 'failed'>('loading');
  useEffect(() => {
    let live = true;
    void fetch('/load-tests.json', { cache: 'no-store' })
      .then((response) => (response.ok ? (response.json() as Promise<{ nights?: Night[] }>) : null))
      .catch(() => null)
      .then((body) => {
        if (live) setNights(Array.isArray(body?.nights) ? body.nights : 'failed');
      });
    return () => {
      live = false;
    };
  }, []);

  if (nights === 'loading') return <p className="pt-3 text-ink2 text-sm">Reading the nights…</p>;
  const last = nights === 'failed' ? undefined : nights.at(-1);
  if (nights === 'failed' || !last) {
    return <p className="pt-3 text-ink2 text-sm">Could not read the load tests.</p>;
  }
  const before = nights.at(-2);
  const streak = fullStreak(nights, 'pro');
  return (
    <div className="pt-3">
      <p className="max-w-[70ch] text-[0.8125rem] text-ink2 leading-[1.5]">
        Each night, robots use a copy of the club the way members do: signing in, reading Home,
        posting, chatting. They come in growing groups until the database can no longer keep up.
        This shows how many it handled, how fast pages stayed, and which changes made it better or
        worse. {nights.length} nights since {nights[0]?.label}.
      </p>
      <RobotsAsMembers />
      <GroupTestsSection />
      <h2 className={cn(SECTION_HEAD, 'mt-4')}>
        Latest: {last.label}
        {last.release ? (
          <span className="font-normal normal-case tracking-normal"> · {last.release}</span>
        ) : null}
      </h2>
      {streak > 1 ? (
        <p className="mt-1 text-[0.8125rem] text-ink">
          The Pro plan has handled every robot <strong>{streak} nights in a row</strong>.
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-3">
        {(['free', 'pro'] as const).map((plan) => (
          <PlanCard
            key={plan}
            plan={plan}
            night={last}
            nights={nights}
            {...(before ? { before } : {})}
          />
        ))}
      </div>
      <HandledChart nights={nights} />
      <Changes nights={nights} />
      <Nights nights={nights} />
      <section aria-labelledby="words-heading" className="mt-5">
        <h2 id="words-heading" className={SECTION_HEAD}>
          The words
        </h2>
        <dl className="mt-2 grid gap-2 text-[0.8125rem] text-ink2 leading-[1.5] md:grid-cols-2">
          {[
            [
              'Robot',
              'A script that uses the app like a member, on a test copy with 1,200 made-up members. One robot is busier than one real member.',
            ],
            [
              'Handled',
              'The group ran its full time (15 minutes) with no server errors and at most 3 failed actions.',
            ],
            [
              'Server error',
              'The database or a server refused or timed out. Members would see a page that does not load.',
            ],
            [
              'Group test',
              'Robots all in one conversation, acting on the same beat, as four people on a call do. A round is when each of them sends, looks around or sends a photo.',
            ],
            [
              'Request',
              'Each time the app asks the database for something. Opening a page takes a few; a busy minute takes hundreds.',
            ],
            ['Typical page', 'Half of the pages loaded at least this fast.'],
            [
              'Slowest pages',
              'The slowest 5% of pages took this long or longer: what an unlucky member waits.',
            ],
            [
              'Club size',
              `A guess from the biggest group handled, assuming 1 robot is ${String(ROBOT_TO_MEMBERS[0])} to ${String(ROBOT_TO_MEMBERS[1])} members online at once, and 5 to 10% of a club online at its busiest.`,
            ],
            ['Pro and Free', `${PLAN_ABOUT.pro} ${PLAN_ABOUT.free}`],
          ].map(([word, meaning]) => (
            <div key={word}>
              <dt className="font-semibold text-ink">{word}</dt>
              <dd>{meaning}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
