import { useCallback, useEffect, useState } from 'react';
import { describeError } from '@/lib/describe-error';
import { FLAGS, forgetFlags } from '@/lib/flags';
import { getSupabase } from '@/lib/supabase';
import { useCanChange } from '@/routes/admin/can-change';
import { SmallButton } from '@/routes/admin/controls';
import { CARD, FIELD, LABEL, Part } from '@/routes/admin/experiments-section';
import { INJURY_TYPE_TEXT, stateNameFor } from '@/types/domain';

/**
 * Admin → Stats → Rollouts, Surveys and Groups (20261201110000,
 * 20261201120000, 20261201130000). Administrators only; the database refuses
 * anybody else.
 */

type Failure = Parameters<typeof describeError>[0];

/** An administrator-only read: the data, or a sentence saying why not. */
function useAdminRead<T>(fn: string, fallback: string, initial: T | null = null) {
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
  return {
    data,
    error,
    reload: () => {
      void load();
    },
  };
}

/** Call an administrator's change; a sentence when it fails. */
async function change(fn: string, args: Record<string, unknown>, fallback: string) {
  const { error } = (await getSupabase().rpc(fn, args)) as { error: Failure | null };
  return error ? describeError(error, fallback) : null;
}

function Problem({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="mt-2 text-[0.8125rem] text-destructive leading-[1.45]">
      {text}
    </p>
  ) : null;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
}

/** A count with a bar, as a share of `of`. */
function Bar({ label, value, of }: { label: string; value: number; of: number }) {
  const share = of ? Math.round((value / of) * 100) : 0;
  return (
    <li className="py-1.5">
      <div className="flex items-baseline justify-between gap-3 text-[0.8125rem]">
        <span className="text-ink">{label}</span>
        <span className="shrink-0 tabular-nums">
          <b className="font-extrabold font-head text-ink">{value}</b>
          <span className="ml-1.5 text-grey">{share}%</span>
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-tint" aria-hidden="true">
        <div className="h-full rounded-full bg-gold" style={{ width: `${share}%` }} />
      </div>
    </li>
  );
}

const dateOf = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

// ---------------------------------------------------------------------------
// Rollouts
// ---------------------------------------------------------------------------

type FlagState = 'off' | 'admins' | 'some' | 'on';
interface FlagRow {
  key: string;
  state: FlagState;
  percent: number;
  updatedAt: string;
  updatedBy: string | null;
}

const STATES: Record<FlagState, string> = {
  off: 'Off',
  admins: 'Administrators only',
  some: 'Some members',
  on: 'Everybody',
};
const PERCENTS = [5, 10, 25, 50, 75];

function FlagControl({
  flagKey,
  name,
  row,
  onChanged,
}: {
  flagKey: string;
  name: string;
  row: FlagRow | undefined;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canChange = useCanChange();
  const state = row?.state ?? 'off';
  const percent = row && row.percent > 0 ? row.percent : 10;

  async function set(next: FlagState, nextPercent: number) {
    setBusy(true);
    const failed = await change(
      'admin_flag_set',
      { p_key: flagKey, p_state: next, p_percent: nextPercent },
      'Could not change it.',
    );
    setBusy(false);
    setError(failed);
    forgetFlags();
    onChanged();
  }

  return (
    <li className={`${CARD} mt-2.5 px-3.5 py-3`}>
      <p className="font-bold text-[0.9375rem] text-ink">{name}</p>
      <p className="text-[0.75rem] text-grey">
        {row
          ? `Changed ${dateOf(row.updatedAt)}${row.updatedBy ? ` by ${row.updatedBy}` : ''}`
          : 'Never switched on'}
      </p>
      <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
        <label className={LABEL}>
          On for
          <select
            className={FIELD}
            value={state}
            disabled={busy || !canChange}
            onChange={(e) => {
              void set(e.target.value as FlagState, percent);
            }}
          >
            {(Object.keys(STATES) as FlagState[]).map((s) => (
              <option key={s} value={s}>
                {STATES[s]}
              </option>
            ))}
          </select>
        </label>
        {state === 'some' ? (
          <label className={LABEL}>
            Share of members
            <select
              className={FIELD}
              value={percent}
              disabled={busy || !canChange}
              onChange={(e) => {
                void set('some', Number(e.target.value));
              }}
            >
              {PERCENTS.map((p) => (
                <option key={p} value={p}>
                  {`${p}%`}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
      <Problem text={error} />
    </li>
  );
}

export function RolloutsSection() {
  const { data, error, reload } = useAdminRead<FlagRow[]>(
    'admin_flags',
    'Could not load rollouts.',
  );
  const gone = (data ?? []).filter((r) => r.state !== 'off' && !FLAGS.some((f) => f.key === r.key));
  return (
    <div>
      <p className="text-[0.8125rem] text-ink2 leading-[1.5]">
        Turn a new feature on a little at a time, with no release. Administrators get it first, then
        a share of members (the same ones each time, more as the share grows), then everybody. Off
        takes it away at once.
      </p>
      <Problem text={error} />
      {FLAGS.length === 0 && gone.length === 0 ? (
        <p className={`${CARD} mt-4 px-3.5 py-3 text-[0.8125rem] text-ink2 leading-[1.5]`}>
          No features are built to roll out yet. Once one is built behind a switch, it shows up
          here.
        </p>
      ) : (
        <ul className="mt-2">
          {FLAGS.map((f) => (
            <FlagControl
              key={f.key}
              flagKey={f.key}
              name={f.name}
              row={data?.find((r) => r.key === f.key)}
              onChanged={reload}
            />
          ))}
          {gone.map((r) => (
            <FlagControl
              key={r.key}
              flagKey={r.key}
              name={`${r.key} (no longer in the app)`}
              row={r}
              onChanged={reload}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Surveys
// ---------------------------------------------------------------------------

type SurveyKind = 'choice' | 'scale' | 'text';
type Audience =
  | 'all'
  | 'new'
  | 'sci'
  | 'quad'
  | 'high_para'
  | 'low_para'
  | 'condition'
  | 'family'
  | 'professional'
  | 'mentor'
  | 'state'
  | 'group';
// The level wording is what members chose from (INJURY_TYPE_TEXT).
const AUDIENCES: Record<Exclude<Audience, 'state' | 'group'>, string> = {
  all: 'Every member',
  new: 'Members who joined in the last 30 days',
  sci: 'People with SCI',
  quad: INJURY_TYPE_TEXT.quad.title,
  high_para: INJURY_TYPE_TEXT.high_para.title,
  low_para: INJURY_TYPE_TEXT.low_para.title,
  condition: INJURY_TYPE_TEXT.condition.title,
  family: INJURY_TYPE_TEXT.family.title,
  professional: INJURY_TYPE_TEXT.professional.title,
  mentor: 'Mentors',
};

function audienceOf(survey: Pick<Survey, 'audience' | 'groupName' | 'state'>): string {
  if (survey.audience === 'group') return `The group ${survey.groupName ?? ''}`;
  if (survey.audience === 'state') {
    return `Members in ${stateNameFor(survey.state ?? '') ?? survey.state ?? ''}`;
  }
  return AUDIENCES[survey.audience];
}

interface Survey {
  id: string;
  question: string;
  kind: SurveyKind;
  choices: string[] | null;
  audience: Audience;
  groupName: string | null;
  state: string | null;
  anonymous: boolean;
  status: 'running' | 'ended';
  startedAt: string;
  endedAt: string | null;
  answered: number;
  dismissed: number;
  counts: number[] | null;
  words: { words: string; on: string; name: string | null }[] | null;
}

const KINDS: Record<SurveyKind, string> = {
  choice: 'Choose an answer',
  scale: 'A score from 1 to 5',
  text: 'A few words',
};

function SurveyCard({ survey, onChanged }: { survey: Survey; onChanged: () => void }) {
  const [ending, setEnding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const counts = survey.counts ?? [];
  const total = counts.reduce((sum, n) => sum + n, 0);
  const average =
    survey.kind === 'scale' && total
      ? counts.reduce((sum, n, i) => sum + n * (i + 1), 0) / total
      : null;
  const running = survey.status === 'running';
  const canChange = useCanChange();

  return (
    <article className={`${CARD} mt-2.5 px-3.5 py-3`} aria-label={survey.question}>
      <h4 className="font-bold text-[0.9375rem] text-ink leading-[1.35]">{survey.question}</h4>
      <p className="mt-0.5 text-[0.75rem] text-grey leading-[1.45]">
        {`${KINDS[survey.kind]}. ${audienceOf(survey)}. ${survey.anonymous ? 'Anonymous' : 'Named'}. `}
        {running
          ? `Asking since ${dateOf(survey.startedAt)}.`
          : `Asked ${dateOf(survey.startedAt)} to ${dateOf(survey.endedAt ?? survey.startedAt)}.`}
      </p>
      <p className="mt-1.5 text-[0.8125rem] text-ink2">
        {`${plural(survey.answered, 'answer')}, ${survey.dismissed} said Not now.`}
      </p>
      {survey.kind === 'choice' && survey.choices ? (
        <ul className="mt-1.5">
          {survey.choices.map((c, i) => (
            <Bar key={c} label={c} value={counts[i] ?? 0} of={total} />
          ))}
        </ul>
      ) : null}
      {survey.kind === 'scale' ? (
        <>
          <ul className="mt-1.5">
            {[1, 2, 3, 4, 5].map((n) => (
              <Bar key={n} label={`${n}`} value={counts[n - 1] ?? 0} of={total} />
            ))}
          </ul>
          {average !== null ? (
            <p className="mt-1 font-semibold text-[0.8125rem] text-ink">{`Average ${average.toFixed(1)} of 5`}</p>
          ) : null}
        </>
      ) : null}
      {survey.kind === 'text' ? (
        survey.words?.length ? (
          <ul className="mt-1.5 max-h-[320px] overflow-y-auto">
            {survey.words.map((w, i) => (
              <li
                // Anonymous answers have nothing else to tell them apart.
                // biome-ignore lint/suspicious/noArrayIndexKey: answers never move within a load
                key={i}
                className="border-line border-b py-2 text-[0.8125rem] leading-[1.45] last:border-b-0"
              >
                <p className="whitespace-pre-wrap text-ink">{w.words}</p>
                <p className="mt-0.5 text-[0.75rem] text-grey">
                  {`${w.name ?? (survey.anonymous ? 'Anonymous' : 'Somebody no longer in the club')}, ${dateOf(w.on)}`}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1.5 text-[0.8125rem] text-grey">No answers yet.</p>
        )
      ) : null}
      {running && canChange ? (
        ending ? (
          <div className="mt-2.5 rounded-[11px] bg-tint px-3 py-2.5">
            <p className="text-[0.8125rem] text-ink">Stop asking? The answers stay here.</p>
            <div className="mt-2 flex gap-2">
              <SmallButton
                onClick={() => {
                  void change('admin_survey_end', { p_id: survey.id }, 'Could not stop it.').then(
                    (failed) => {
                      setError(failed);
                      setEnding(false);
                      onChanged();
                    },
                  );
                }}
              >
                Stop asking
              </SmallButton>
              <SmallButton
                onClick={() => {
                  setEnding(false);
                }}
              >
                Not yet
              </SmallButton>
            </div>
          </div>
        ) : (
          <div className="mt-2.5">
            <SmallButton
              onClick={() => {
                setEnding(true);
              }}
            >
              Stop asking
            </SmallButton>
          </div>
        )
      ) : null}
      <Problem text={error} />
    </article>
  );
}

function NewSurvey({ onStarted }: { onStarted: () => void }) {
  const [question, setQuestion] = useState('');
  const [kind, setKind] = useState<SurveyKind>('choice');
  const [choices, setChoices] = useState(['', '']);
  // A saved group is 'group:<id>'.
  const [audience, setAudience] = useState('all');
  const groups = useAdminRead<Compare>('admin_cohorts_compare', 'Could not load your groups.');
  const saved = groups.data?.groups ?? [];
  // A state is 'state:<code>'.
  const states = useAdminRead<{ state: string; members: number }[]>(
    'admin_member_states',
    'Could not load the states.',
  ).data;
  const [anonymous, setAnonymous] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filled = choices.map((c) => c.trim()).filter(Boolean);
  const ready = question.trim().length >= 3 && (kind !== 'choice' || filled.length >= 2);

  async function start() {
    setBusy(true);
    const failed = await change(
      'admin_survey_start',
      {
        p_question: question.trim(),
        p_kind: kind,
        p_choices: kind === 'choice' ? filled : null,
        p_audience: audience.split(':')[0],
        p_anonymous: anonymous,
        p_group: audience.startsWith('group:') ? audience.slice('group:'.length) : null,
        p_state: audience.startsWith('state:') ? audience.slice('state:'.length) : null,
      },
      'Could not start the survey.',
    );
    setBusy(false);
    setError(failed);
    if (!failed) {
      setQuestion('');
      setChoices(['', '']);
      onStarted();
    }
  }

  return (
    <div className={`${CARD} grid gap-3 px-3.5 py-3`}>
      <label className={LABEL}>
        Question
        <input
          className={FIELD}
          value={question}
          maxLength={200}
          placeholder="What almost stopped you joining?"
          onChange={(e) => {
            setQuestion(e.target.value);
          }}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={LABEL}>
          Answer with
          <select
            className={FIELD}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as SurveyKind);
            }}
          >
            {(Object.keys(KINDS) as SurveyKind[]).map((k) => (
              <option key={k} value={k}>
                {KINDS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          Ask
          <select
            className={FIELD}
            value={audience}
            onChange={(e) => {
              setAudience(e.target.value);
            }}
          >
            {Object.entries(AUDIENCES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
            {states?.length ? (
              <optgroup label="Members in one state">
                {states.map((st) => (
                  <option key={st.state} value={`state:${st.state}`}>
                    {`${stateNameFor(st.state) ?? st.state} (${plural(st.members, 'member')})`}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {saved.length ? (
              <optgroup label="Your groups (Stats → Groups)">
                {saved.map((g) => (
                  <option key={g.id} value={`group:${g.id}`}>
                    {g.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </label>
      </div>
      {kind === 'choice' ? (
        <fieldset>
          <legend className={LABEL}>Answers to choose from (2 to 5)</legend>
          {choices.map((c, i) => (
            <input
              // biome-ignore lint/suspicious/noArrayIndexKey: the boxes are only ever added or removed at the end
              key={i}
              aria-label={`Answer ${i + 1}`}
              className={FIELD}
              value={c}
              maxLength={60}
              onChange={(e) => {
                setChoices(choices.map((old, j) => (j === i ? e.target.value : old)));
              }}
            />
          ))}
          <div className="mt-2 flex gap-2">
            {choices.length < 5 ? (
              <SmallButton
                onClick={() => {
                  setChoices([...choices, '']);
                }}
              >
                Add an answer
              </SmallButton>
            ) : null}
            {choices.length > 2 ? (
              <SmallButton
                onClick={() => {
                  setChoices(choices.slice(0, -1));
                }}
              >
                Remove the last
              </SmallButton>
            ) : null}
          </div>
        </fieldset>
      ) : null}
      <label className="flex min-h-[44px] items-center gap-2.5 text-[0.875rem] text-ink">
        <input
          type="checkbox"
          className="h-5 w-5 accent-[var(--color-emphasis)]"
          checked={anonymous}
          onChange={(e) => {
            setAnonymous(e.target.checked);
          }}
        />
        Anonymous: answers keep no name, only the day. The card says so.
      </label>
      <div>
        <SmallButton
          disabled={!ready || busy}
          onClick={() => {
            void start();
          }}
        >
          {busy ? 'Starting…' : 'Start asking'}
        </SmallButton>
      </div>
      <Problem text={error} />
    </div>
  );
}

export function SurveysSection() {
  const { data, error, reload } = useAdminRead<Survey[]>(
    'admin_surveys',
    'Could not load surveys.',
  );
  const canChange = useCanChange();
  const running = data?.filter((s) => s.status === 'running') ?? [];
  const ended = data?.filter((s) => s.status === 'ended') ?? [];
  return (
    <div>
      <p className="text-[0.8125rem] text-ink2 leading-[1.5]">
        Ask members one question on Home. Each member sees it until they answer or say Not now, and
        is never asked it again. With more than one running, members get the oldest first.
      </p>
      <Problem text={error} />
      <div className="mt-6">
        <Part id="surveys-running" title="Asking now">
          {running.length ? (
            running.map((s) => <SurveyCard key={s.id} survey={s} onChanged={reload} />)
          ) : (
            <p className="text-[0.8125rem] text-ink2">Nothing is being asked.</p>
          )}
        </Part>
        {canChange ? (
          <Part id="surveys-new" title="Ask a question">
            <NewSurvey onStarted={reload} />
          </Part>
        ) : null}
        {ended.length ? (
          <Part id="surveys-ended" title="Finished">
            {ended.map((s) => (
              <SurveyCard key={s.id} survey={s} onChanged={reload} />
            ))}
          </Part>
        ) : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

interface Share {
  of: number;
  n: number;
}
interface Numbers {
  members: number;
  active30: number;
  cameBack: Share;
  posted: Share;
  week4: Share;
}
interface Compare {
  everybody: Numbers;
  groups: { id: string; name: string; kind: GroupKind; numbers: Numbers }[];
}
interface Choices {
  organizations: { id: string; name: string }[];
  events: { id: string; title: string; start: string }[];
}

type GroupKind = 'sci' | 'family' | 'professional' | 'mentor' | 'organization' | 'event' | 'joined';
const GROUP_KINDS: Record<GroupKind, string> = {
  sci: 'People with SCI',
  family: 'Relatives and spouses',
  professional: 'Professionals',
  mentor: 'Mentors',
  organization: 'Members of an organization',
  event: 'Checked in at an event',
  joined: 'Joined between two dates',
};

function shareOf({ of, n }: Share) {
  return of ? `${Math.round((n / of) * 100)}%` : '—';
}

function GroupRow({
  name,
  numbers,
  onRemove,
}: {
  name: string;
  numbers: Numbers;
  onRemove?: (() => void) | undefined;
}) {
  return (
    <tr className="border-line border-b last:border-b-0">
      <th
        scope="row"
        className="sticky left-0 bg-paper px-3.5 py-2 text-left font-semibold text-ink"
      >
        {name}
        {onRemove ? (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`Remove ${name}`}
            className="ml-1 inline-grid h-8 w-8 place-items-center rounded-full align-middle font-normal text-[1rem] text-grey hover:bg-tint"
          >
            ×
          </button>
        ) : null}
      </th>
      <td className="px-2 py-2 text-right tabular-nums">{numbers.members}</td>
      <td className="px-2 py-2 text-right tabular-nums">
        {shareOf({ of: numbers.members, n: numbers.active30 })}
      </td>
      <td className="px-2 py-2 text-right tabular-nums">{shareOf(numbers.cameBack)}</td>
      <td className="px-2 py-2 text-right tabular-nums">{shareOf(numbers.posted)}</td>
      <td className="px-2 py-2 text-right tabular-nums">{shareOf(numbers.week4)}</td>
    </tr>
  );
}

function NewGroup({ onSaved }: { onSaved: () => void }) {
  const choices = useAdminRead<Choices>('admin_cohort_choices', 'Could not load organizations.');
  const [name, setName] = useState('');
  const [kind, setKind] = useState<GroupKind>('mentor');
  const [ref, setRef] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsRef = kind === 'organization' || kind === 'event';
  const ready =
    (!needsRef || ref !== '') && (kind !== 'joined' || (from !== '' && to !== '' && from <= to));

  async function save() {
    setBusy(true);
    const failed = await change(
      'admin_cohort_save',
      {
        p_name: name.trim() || GROUP_KINDS[kind],
        p_kind: kind,
        p_ref: needsRef ? ref : null,
        p_from: kind === 'joined' ? from : null,
        p_to: kind === 'joined' ? to : null,
      },
      'Could not save the group.',
    );
    setBusy(false);
    setError(failed);
    if (!failed) {
      setName('');
      onSaved();
    }
  }

  return (
    <div className={`${CARD} grid gap-3 px-3.5 py-3`}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={LABEL}>
          Who
          <select
            className={FIELD}
            value={kind}
            onChange={(e) => {
              setKind(e.target.value as GroupKind);
              setRef('');
            }}
          >
            {(Object.keys(GROUP_KINDS) as GroupKind[]).map((k) => (
              <option key={k} value={k}>
                {GROUP_KINDS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className={LABEL}>
          Name
          <input
            className={FIELD}
            value={name}
            maxLength={60}
            placeholder={GROUP_KINDS[kind]}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        </label>
      </div>
      {kind === 'organization' ? (
        <label className={LABEL}>
          Organization
          <select
            className={FIELD}
            value={ref}
            onChange={(e) => {
              setRef(e.target.value);
            }}
          >
            <option value="">Choose…</option>
            {choices.data?.organizations.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {kind === 'event' ? (
        <label className={LABEL}>
          Event
          <select
            className={FIELD}
            value={ref}
            onChange={(e) => {
              setRef(e.target.value);
            }}
          >
            <option value="">Choose…</option>
            {choices.data?.events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {`${ev.title}, ${dateOf(ev.start)}`}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {kind === 'joined' ? (
        <div className="grid grid-cols-2 gap-3">
          <label className={LABEL}>
            From
            <input
              type="date"
              className={FIELD}
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
              }}
            />
          </label>
          <label className={LABEL}>
            To
            <input
              type="date"
              className={FIELD}
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
              }}
            />
          </label>
        </div>
      ) : null}
      <div>
        <SmallButton
          disabled={!ready || busy}
          onClick={() => {
            void save();
          }}
        >
          {busy ? 'Saving…' : 'Save the group'}
        </SmallButton>
      </div>
      <Problem text={error ?? choices.error} />
    </div>
  );
}

export function GroupsSection() {
  const { data, error, reload } = useAdminRead<Compare>(
    'admin_cohorts_compare',
    'Could not compare groups.',
  );
  const [removeError, setRemoveError] = useState<string | null>(null);
  const canChange = useCanChange();
  return (
    <div>
      <p className="text-[0.8125rem] text-ink2 leading-[1.5]">
        Save a group of members and compare it with everybody: how many are active, and how many
        come back and take part after joining. Counts only. Organization accounts are not counted.
      </p>
      <Problem text={error ?? removeError} />
      <div className="mt-6">
        <Part
          id="groups-compare"
          title="How groups compare"
          lead="Active: in the last 30 days. Week 1: of those who joined a week or more ago, came back after their first day, or posted, messaged or RSVPed. Week 5: of those who joined five weeks or more ago, active that week."
        >
          {data ? (
            <div className={`${CARD} overflow-x-auto`}>
              <table className="w-full min-w-[560px] text-[0.8125rem]">
                <caption className="sr-only">Each group's numbers next to everybody's</caption>
                <thead>
                  <tr className="border-line border-b text-grey">
                    <th
                      scope="col"
                      className="sticky left-0 bg-paper px-3.5 py-2 text-left font-semibold"
                    >
                      Group
                    </th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">
                      Members
                    </th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">
                      Active
                    </th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">
                      Came back, week 1
                    </th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">
                      Took part, week 1
                    </th>
                    <th scope="col" className="px-2 py-2 text-right font-semibold">
                      Active, week 5
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <GroupRow name="Everybody" numbers={data.everybody} />
                  {data.groups.map((g) => (
                    <GroupRow
                      key={g.id}
                      name={g.name}
                      numbers={g.numbers}
                      onRemove={
                        canChange
                          ? () => {
                              void change(
                                'admin_cohort_delete',
                                { p_id: g.id },
                                'Could not remove it.',
                              ).then((failed) => {
                                setRemoveError(failed);
                                reload();
                              });
                            }
                          : undefined
                      }
                    />
                  ))}
                </tbody>
              </table>
            </div>
          ) : !error ? (
            <p className="text-[0.8125rem] text-grey">Counting…</p>
          ) : null}
        </Part>
        {canChange ? (
          <Part id="groups-new" title="Save a group">
            <NewGroup onSaved={reload} />
          </Part>
        ) : null}
      </div>
    </div>
  );
}
