import { useCallback, useEffect, useState } from 'react';
import { describeError } from '@/lib/describe-error';
import { getSupabase } from '@/lib/supabase';
import { useCanChange } from '@/routes/admin/can-change';
import { weekLabel } from '@/routes/admin/club-stats';
import { SmallButton } from '@/routes/admin/controls';
import { CARD, Part } from '@/routes/admin/experiments-section';

/**
 * Two parts of Stats → Overview: who is coming and going each week
 * (20261201120000), and the administrators' Monday email (20261201140000).
 */

type Failure = Parameters<typeof describeError>[0];

function useRead<T>(fn: string, fallback: string, initial: T | null = null) {
  const [data, setData] = useState<T | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const { data: got, error: failed } = (await getSupabase().rpc(fn)) as {
      data: T | null;
      error: Failure | null;
    };
    if (failed || got === null) {
      setError(failed ? describeError(failed, fallback) : fallback);
      return;
    }
    setData(got);
    setError(null);
  }, [fn, fallback]);
  useEffect(() => {
    void load();
  }, [load]);
  return { data, error, load };
}

interface LifecycleWeek {
  week: string;
  new: number;
  returning: number;
  back: number;
  quiet: number;
}

const LIFE_COLUMNS: { key: keyof Omit<LifecycleWeek, 'week'>; label: string }[] = [
  { key: 'new', label: 'New' },
  { key: 'returning', label: 'Returning' },
  { key: 'back', label: 'Back' },
  { key: 'quiet', label: 'Gone quiet' },
];

export function LifecyclePart() {
  const { data, error } = useRead<LifecycleWeek[]>(
    'admin_club_lifecycle',
    'Could not load who is coming and going.',
  );
  const newestFirst = data ? [...data].reverse() : [];
  // The last whole week: this one has only begun.
  const last = newestFirst[1];
  return (
    <Part
      id="stats-lifecycle"
      title="Who is coming and going?"
      lead="Each week: new members; returning, active this week and last; back after a break; and gone quiet, active last week but not this one (counted once the week is over). Active is anything kept with a time, reading included."
    >
      {error ? (
        <p role="alert" className="text-[0.8125rem] text-destructive">
          {error}
        </p>
      ) : !data ? (
        <p className="text-[0.8125rem] text-grey">Counting…</p>
      ) : (
        <>
          {last ? (
            <p className="mb-2.5 font-semibold text-[0.8125rem] text-ink2 leading-[1.45]">
              {`Week of ${weekLabel(last.week)}: ${last.new} new, ${last.returning} returning, ${last.back} back after a break, ${last.quiet} gone quiet.`}
            </p>
          ) : null}
          <div className={`${CARD} overflow-x-auto`}>
            <table className="w-full text-[0.8125rem]">
              <caption className="sr-only">
                New, returning, back and gone-quiet members each week, newest first
              </caption>
              <thead>
                <tr className="border-line border-b text-grey">
                  <th
                    scope="col"
                    className="sticky left-0 bg-paper px-3.5 py-2 text-left font-semibold"
                  >
                    Week of
                  </th>
                  {LIFE_COLUMNS.map((c) => (
                    <th key={c.key} scope="col" className="px-2 py-2 text-right font-semibold">
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {newestFirst.map((w, i) => (
                  <tr key={w.week} className="border-line border-b last:border-b-0">
                    <th
                      scope="row"
                      className="sticky left-0 bg-paper px-3.5 py-2 text-left font-semibold text-ink"
                    >
                      {weekLabel(w.week)}
                      {i === 0 ? (
                        <span className="ml-1 font-normal text-grey">(so far)</span>
                      ) : null}
                    </th>
                    {LIFE_COLUMNS.map((c) =>
                      // This week has only begun: nobody has gone quiet yet.
                      i === 0 && c.key === 'quiet' ? (
                        <td key={c.key} className="px-2 py-2 text-right text-grey">
                          —
                        </td>
                      ) : (
                        <td
                          key={c.key}
                          className={`px-2 py-2 text-right tabular-nums ${w[c.key] ? 'text-ink' : 'text-grey'}`}
                        >
                          {w[c.key]}
                        </td>
                      ),
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Part>
  );
}

interface WeekCounts {
  accounts: number;
  members: number;
  active: number;
  posts: number;
  rsvps: number;
  checkIns: number;
  surveyAnswers: number;
}
interface Digest {
  weekOf: string;
  last: WeekCounts;
  before: WeekCounts;
  alerts: { kind: string; text: string }[];
  optedOut: boolean;
}

const DIGEST_ROWS: [keyof WeekCounts, string][] = [
  ['active', 'Active members'],
  ['accounts', 'New accounts'],
  ['members', 'New members'],
  ['posts', 'Questions, replies and messages'],
  ['rsvps', 'RSVPs'],
  ['checkIns', 'Check-ins'],
  ['surveyAnswers', 'Survey answers'],
];

function changeText(now: number, before: number): string {
  if (now === before) return 'same';
  return `${now > before ? '↑' : '↓'} ${Math.abs(now - before)}`;
}

export function DigestPart() {
  const { data, error, load } = useRead<Digest>(
    'admin_digest_preview',
    'Could not load the email.',
  );
  const [busy, setBusy] = useState(false);
  const [toggleError, setToggleError] = useState<string | null>(null);
  // The email goes to administrators: a reader neither gets it nor turns it on.
  const canChange = useCanChange();

  async function toggle(on: boolean) {
    setBusy(true);
    const { error: failed } = (await getSupabase().rpc('admin_digest_set', { p_on: on })) as {
      error: Failure | null;
    };
    setBusy(false);
    setToggleError(failed ? describeError(failed, 'Could not change it.') : null);
    void load();
  }

  return (
    <Part
      id="stats-digest"
      title="The Monday email"
      lead="Each Monday morning, every administrator who has it on gets last week's numbers by email. Any morning something looks wrong (no new accounts for a week, a burst of crashes, far fewer active members), it says so the same day. Here is what it would say now."
    >
      {error ? (
        <p role="alert" className="text-[0.8125rem] text-destructive">
          {error}
        </p>
      ) : !data ? (
        <p className="text-[0.8125rem] text-grey">Loading…</p>
      ) : (
        <div className={`${CARD} px-3.5 py-3`}>
          {data.alerts.length ? (
            <div className="mb-3 rounded-[11px] bg-tint px-3 py-2.5">
              <p className="font-bold text-[0.8125rem] text-ink">Needs a look</p>
              <ul className="mt-1 list-disc pl-5 text-[0.8125rem] text-ink leading-[1.45]">
                {data.alerts.map((a) => (
                  <li key={a.kind}>{a.text}</li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="text-[0.75rem] text-grey">{`The week of ${weekLabel(data.weekOf)}, against the week before`}</p>
          <dl className="mt-1.5">
            {DIGEST_ROWS.map(([key, label]) => (
              <div
                key={key}
                className="flex items-baseline justify-between gap-3 border-line border-b py-1.5 text-[0.8125rem] last:border-b-0"
              >
                <dt className="text-ink">{label}</dt>
                <dd className="shrink-0 tabular-nums">
                  <b className="font-extrabold font-head text-ink">{data.last[key]}</b>
                  <span className="ml-1.5 text-grey">
                    {changeText(data.last[key], data.before[key])}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
          {canChange ? (
            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <p className="text-[0.8125rem] text-ink2">
                {data.optedOut ? 'You have it turned off.' : 'You get it.'}
              </p>
              <SmallButton
                disabled={busy}
                onClick={() => {
                  void toggle(data.optedOut);
                }}
              >
                {data.optedOut ? 'Turn it on for me' : 'Turn it off for me'}
              </SmallButton>
            </div>
          ) : null}
          {toggleError ? (
            <p role="alert" className="mt-2 text-[0.8125rem] text-destructive">
              {toggleError}
            </p>
          ) : null}
        </div>
      )}
    </Part>
  );
}
