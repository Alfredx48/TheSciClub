import { useCallback, useEffect, useState } from 'react';
import { describeError } from '@/lib/describe-error';
import { SWITCHES } from '@/lib/experiments';
import { getSupabase } from '@/lib/supabase';
import { useCanChange } from '@/routes/admin/can-change';
import { SmallButton } from '@/routes/admin/controls';
import {
  type Arm,
  peoplePerVersion,
  type Verdict,
  verdict,
  weeksNeeded,
} from '@/routes/admin/experiment-math';

/**
 * Admin → Stats → Experiments (20261201100000): plan a test, start one on a
 * switch the code reads, watch it, and end it keeping A or B. Counts only.
 */

export const CARD = 'rounded-[14px] border border-line bg-paper';
export const FIELD =
  'mt-1.5 min-h-[44px] w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 text-[0.9375rem] text-ink outline-none focus:border-emphasis';
export const LABEL = 'block font-bold text-[0.75rem] text-ink';

export const GOALS = {
  reached_home: 'Finished joining within a week',
  active_next_day: 'Came back the next day',
  came_back_week: 'Came back within a week',
  posted_week: 'Posted or messaged within a week',
  rsvp_month: 'RSVPed within 30 days',
  checked_in_month: 'Checked in at an event within 30 days',
} as const;
type Goal = keyof typeof GOALS;
const GOAL_KEYS = Object.keys(GOALS) as Goal[];

const AUDIENCES = { all: 'Everybody', new: 'New members only' } as const;
type Audience = keyof typeof AUDIENCES;

interface VariantCounts extends Arm {
  variant: 'a' | 'b';
  exposed: number;
}

interface Experiment {
  id: string;
  switch: string;
  name: string;
  goal: Goal;
  audience: Audience;
  split: number;
  status: 'running' | 'ended';
  winner: 'a' | 'b' | null;
  startedAt: string;
  endedAt: string | null;
  variants: VariantCounts[];
}

interface Plan {
  people: number;
  reached: number;
  weekly: number;
}

type Failure = Parameters<typeof describeError>[0];

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

function share(n: number, of: number): string {
  return of ? `${Math.round((n / of) * 100)}%` : '—';
}

const dateOf = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

function useExperiments() {
  const [list, setList] = useState<Experiment[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const { data, error: failed } = (await getSupabase().rpc('admin_experiments')) as {
      data: Experiment[] | null;
      error: Failure | null;
    };
    if (failed || !data) {
      setError(
        failed
          ? describeError(failed, 'Could not load the experiments.')
          : 'Could not load the experiments.',
      );
      return;
    }
    setList(data);
    setError(null);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return { list, error, reload: load };
}

const VERDICT_LINE: Record<Verdict, (chance: string) => string> = {
  'too-early': (chance) =>
    `Too early to say: a winner needs two weeks and 30 people in each version who have had the time. So far, a ${chance} chance B is better.`,
  'b-better': (chance) => `B is better: a ${chance} chance.`,
  'a-better': (chance) => `A, what happens now, is better: only a ${chance} chance B is.`,
  'no-difference-yet': (chance) =>
    `No clear difference yet: a ${chance} chance B is better. Keep it running, or end it keeping A.`,
};

function ExperimentCard({
  experiment,
  onChange,
}: {
  experiment: Experiment;
  onChange: () => void;
}) {
  const [ending, setEnding] = useState<'a' | 'b' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const a = experiment.variants.find((v) => v.variant === 'a');
  const b = experiment.variants.find((v) => v.variant === 'b');
  const known = SWITCHES.find((s) => s.key === experiment.switch);
  const days = Math.floor((Date.now() - new Date(experiment.startedAt).getTime()) / 86_400_000);
  const result = a && b ? verdict(a, b, days) : null;
  const running = experiment.status === 'running';
  const canChange = useCanChange();

  async function end(winner: 'a' | 'b') {
    setBusy(true);
    const { error: failed } = (await getSupabase().rpc('admin_experiment_end', {
      p_id: experiment.id,
      p_winner: winner,
    })) as { error: Failure | null };
    setBusy(false);
    if (failed) {
      setError(describeError(failed, 'Could not end the experiment.'));
      return;
    }
    setEnding(null);
    onChange();
  }

  return (
    <article className={`${CARD} mt-2.5 px-3.5 py-3`} aria-label={experiment.name}>
      <h4 className="font-bold text-[0.9375rem] text-ink">{experiment.name}</h4>
      <p className="mt-0.5 text-[0.75rem] text-grey leading-[1.45]">
        {`Goal: ${GOALS[experiment.goal]}. ${AUDIENCES[experiment.audience]}. `}
        {running
          ? `Running since ${dateOf(experiment.startedAt)}, ${plural(days, 'day')}.`
          : `Ran ${dateOf(experiment.startedAt)} to ${dateOf(experiment.endedAt ?? experiment.startedAt)}; kept ${experiment.winner === 'b' ? 'B' : 'A'}.`}
      </p>
      {known ? (
        <dl className="mt-2 grid gap-1 text-[0.8125rem] leading-[1.4]">
          <div>
            <dt className="inline font-bold text-ink">A </dt>
            <dd className="inline text-ink2">{known.a}</dd>
          </div>
          <div>
            <dt className="inline font-bold text-ink">B </dt>
            <dd className="inline text-ink2">{known.b}</dd>
          </div>
        </dl>
      ) : null}
      <div className="mt-2.5 overflow-x-auto">
        <table className="w-full text-[0.8125rem]">
          <caption className="sr-only">{`${experiment.name}: each version's results`}</caption>
          <thead>
            <tr className="border-line border-b text-grey">
              <th scope="col" className="py-1.5 pr-2 text-left font-semibold">
                Version
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                Saw it
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                Had the time
              </th>
              <th scope="col" className="px-2 py-1.5 text-right font-semibold">
                Reached the goal
              </th>
            </tr>
          </thead>
          <tbody>
            {experiment.variants.map((v) => (
              <tr key={v.variant} className="border-line border-b last:border-b-0">
                <th scope="row" className="py-1.5 pr-2 text-left font-bold text-ink">
                  {v.variant === 'a' ? 'A (now)' : 'B'}
                </th>
                <td className="px-2 py-1.5 text-right text-ink tabular-nums">{v.exposed}</td>
                <td className="px-2 py-1.5 text-right text-ink tabular-nums">{v.finished}</td>
                <td className="px-2 py-1.5 text-right text-ink tabular-nums">
                  {v.reached}
                  <span className="ml-1.5 text-grey">{share(v.reached, v.finished)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {running && result ? (
        <p className="mt-2.5 font-semibold text-[0.8125rem] text-ink2 leading-[1.45]">
          {VERDICT_LINE[result.verdict](`${Math.round(result.chance * 100)}%`)}
        </p>
      ) : null}
      {running && canChange ? (
        ending ? (
          <div className="mt-2.5 rounded-[11px] bg-tint px-3 py-2.5">
            <p className="text-[0.8125rem] text-ink leading-[1.45]">
              {`End it and show everybody ${ending === 'a' ? 'A, what happens now' : 'B'}? This cannot be undone; a new experiment starts afresh.`}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <SmallButton
                disabled={busy}
                onClick={() => {
                  void end(ending);
                }}
              >
                {busy ? 'Ending…' : `End, keeping ${ending.toUpperCase()}`}
              </SmallButton>
              <SmallButton
                onClick={() => {
                  setEnding(null);
                }}
              >
                Not yet
              </SmallButton>
            </div>
          </div>
        ) : (
          <div className="mt-2.5 flex flex-wrap gap-2">
            <SmallButton
              onClick={() => {
                setEnding('a');
              }}
            >
              End, keeping A
            </SmallButton>
            <SmallButton
              onClick={() => {
                setEnding('b');
              }}
            >
              End, keeping B
            </SmallButton>
          </div>
        )
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-[0.8125rem] text-destructive">
          {error}
        </p>
      ) : null}
    </article>
  );
}

const CHANGES = [0.05, 0.1, 0.15, 0.2] as const;

function Planner() {
  const [goal, setGoal] = useState<Goal>('posted_week');
  const [audience, setAudience] = useState<Audience>('all');
  const [change, setChange] = useState<number>(0.15);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const state = { live: true };
    setPlan(null);
    void (async () => {
      const { data, error: failed } = (await getSupabase().rpc('admin_experiment_plan', {
        p_goal: goal,
        p_audience: audience,
      })) as { data: Plan | null; error: Failure | null };
      if (!state.live) return;
      if (failed || !data) {
        setError(failed ? describeError(failed, 'Could not plan.') : 'Could not plan.');
        return;
      }
      setError(null);
      setPlan(data);
    })();
    return () => {
      state.live = false;
    };
  }, [goal, audience]);

  const base = plan?.people ? plan.reached / plan.people : null;
  const perVersion = base === null ? null : peoplePerVersion(base, change);
  const weeks = perVersion && plan ? weeksNeeded(perVersion, plan.weekly) : null;

  return (
    <div className={`${CARD} px-3.5 py-3`}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className={LABEL}>
          Goal
          <select
            className={FIELD}
            value={goal}
            onChange={(e) => {
              setGoal(e.target.value as Goal);
            }}
          >
            {GOAL_KEYS.map((g) => (
              <option key={g} value={g}>
                {GOALS[g]}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          Who
          <select
            className={FIELD}
            value={audience}
            onChange={(e) => {
              setAudience(e.target.value as Audience);
            }}
          >
            {(Object.keys(AUDIENCES) as Audience[]).map((a) => (
              <option key={a} value={a}>
                {AUDIENCES[a]}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          A change of
          <select
            className={FIELD}
            value={change}
            onChange={(e) => {
              setChange(Number(e.target.value));
            }}
          >
            {CHANGES.map((c) => (
              <option key={c} value={c}>
                {`${Math.round(c * 100)} points or more`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-3 text-[0.8125rem] text-ink leading-[1.5]" aria-live="polite">
        {error ? (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        ) : !plan ? (
          <p className="text-grey">Working it out…</p>
        ) : base === null ? (
          <p>Not enough members have had the time yet to say how often this happens now.</p>
        ) : (
          <>
            <p>
              {`Now: ${share(plan.reached, plan.people)} (${plan.reached} of ${plural(plan.people, 'member')} who joined in the last six months). About ${plural(Math.round(plan.weekly), 'person', 'people')} a week would see the test.`}
            </p>
            <p className="mt-1.5 font-bold">
              {perVersion === null
                ? 'That change does not fit: it would go past 100%.'
                : weeks === null
                  ? `Needs ${plural(perVersion, 'person', 'people')} in each version, and nobody a week would see it.`
                  : `Needs ${plural(perVersion, 'person', 'people')} in each version: about ${plural(weeks, 'week')}.`}
            </p>
            {weeks !== null && weeks > 26 ? (
              <p className="mt-1 text-ink2">
                Longer than six months. Try a bigger change, everybody instead of new members, or a
                goal more people reach.
              </p>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

function StartForm({ running, onStarted }: { running: Set<string>; onStarted: () => void }) {
  const free = SWITCHES.filter((s) => !running.has(s.key));
  const [key, setKey] = useState(free[0]?.key ?? '');
  const chosen = free.find((s) => s.key === key) ?? free[0];
  const [name, setName] = useState('');
  const [goal, setGoal] = useState<Goal>('posted_week');
  const [audience, setAudience] = useState<Audience>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!SWITCHES.length)
    return (
      <p className={`${CARD} px-3.5 py-3 text-[0.8125rem] text-ink2 leading-[1.5]`}>
        No second versions are built yet. Once one is built into the app, its switch shows up here
        to start.
      </p>
    );
  if (!chosen)
    return (
      <p className={`${CARD} px-3.5 py-3 text-[0.8125rem] text-ink2 leading-[1.5]`}>
        Every switch built so far has an experiment running.
      </p>
    );

  async function start() {
    if (!chosen) return;
    setBusy(true);
    const { error: failed } = (await getSupabase().rpc('admin_experiment_start', {
      p_switch: chosen.key,
      p_name: name.trim() || chosen.name,
      p_goal: goal,
      p_audience: audience,
      p_split: 50,
    })) as { error: Failure | null };
    setBusy(false);
    if (failed) {
      setError(describeError(failed, 'Could not start the experiment.'));
      return;
    }
    setError(null);
    setName('');
    onStarted();
  }

  return (
    <div className={`${CARD} grid gap-3 px-3.5 py-3`}>
      <label className={LABEL}>
        What to test
        <select
          className={FIELD}
          value={chosen.key}
          onChange={(e) => {
            setKey(e.target.value);
          }}
        >
          {free.map((s) => (
            <option key={s.key} value={s.key}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      <p className="text-[0.8125rem] text-ink2 leading-[1.45]">
        <b className="text-ink">A</b> {chosen.a} <b className="text-ink">B</b> {chosen.b}
      </p>
      <label className={LABEL}>
        Name
        <input
          className={FIELD}
          value={name}
          placeholder={chosen.name}
          maxLength={100}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={LABEL}>
          Goal
          <select
            className={FIELD}
            value={goal}
            onChange={(e) => {
              setGoal(e.target.value as Goal);
            }}
          >
            {GOAL_KEYS.map((g) => (
              <option key={g} value={g}>
                {GOALS[g]}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          Who
          <select
            className={FIELD}
            value={audience}
            onChange={(e) => {
              setAudience(e.target.value as Audience);
            }}
          >
            {(Object.keys(AUDIENCES) as Audience[]).map((a) => (
              <option key={a} value={a}>
                {AUDIENCES[a]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div>
        <SmallButton
          disabled={busy}
          onClick={() => {
            void start();
          }}
        >
          {busy ? 'Starting…' : 'Start, half A and half B'}
        </SmallButton>
      </div>
      {error ? (
        <p role="alert" className="text-[0.8125rem] text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Part({
  id,
  title,
  lead,
  children,
}: {
  id: string;
  title: string;
  lead?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="mt-6 first:mt-0">
      <h3 id={id} className="font-extrabold font-head text-[1rem] text-ink">
        {title}
      </h3>
      {lead ? <p className="mt-0.5 text-[0.75rem] text-grey leading-[1.45]">{lead}</p> : null}
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

export function ExperimentsSection() {
  const { list, error, reload } = useExperiments();
  const canChange = useCanChange();
  const running = list?.filter((e) => e.status === 'running') ?? [];
  const ended = list?.filter((e) => e.status === 'ended') ?? [];
  const refresh = () => {
    void reload();
  };
  return (
    <div>
      <p className="text-[0.8125rem] text-ink2 leading-[1.5]">
        Show members two versions of a screen, notification or email at random, and see which does
        better on one goal. Each member always sees the same version. Counts only, never who.
      </p>
      <p className="mt-2 rounded-[11px] bg-tint px-3 py-2.5 text-[0.75rem] text-ink leading-[1.5]">
        Never for legal text, consent, blocking, reporting or privacy settings, and never a version
        less accessible than the other.
      </p>
      {error ? (
        <p role="alert" className="mt-4 text-[0.8125rem] text-destructive leading-[1.45]">
          {error}
        </p>
      ) : null}

      <div className="mt-6">
        <Part
          id="experiments-running"
          title="Running"
          lead="A goal counts only people who have had its whole time since they first saw the test."
        >
          {list === null && !error ? (
            <p className="text-[0.8125rem] text-grey">Loading…</p>
          ) : running.length ? (
            running.map((e) => <ExperimentCard key={e.id} experiment={e} onChange={refresh} />)
          ) : (
            <p className="text-[0.8125rem] text-ink2">Nothing is being tested.</p>
          )}
        </Part>

        <Part
          id="experiments-plan"
          title="Is it worth testing?"
          lead="How long a test would take, from how often the goal happens now and how many people a week would see it. Rough: a test that takes months is not worth starting."
        >
          <Planner />
        </Part>

        {canChange ? (
          <Part id="experiments-start" title="Start a test">
            <StartForm running={new Set(running.map((e) => e.switch))} onStarted={refresh} />
          </Part>
        ) : null}

        {ended.length ? (
          <Part id="experiments-ended" title="Finished">
            {ended.map((e) => (
              <ExperimentCard key={e.id} experiment={e} onChange={refresh} />
            ))}
          </Part>
        ) : null}
      </div>
    </div>
  );
}
