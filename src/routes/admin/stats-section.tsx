import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CountUp } from '@/components/count-up';
import { PageTabs, TabPanel, useTabParam } from '@/components/page-tabs';
import { useRequestNotes } from '@/lib/invite-request-notes';
import { cn } from '@/lib/utils';
import {
  type ClubStats,
  type OnboardingStepKey,
  PERIODS,
  periodPhrase,
  previousPeriod,
  type StatsPeriod,
  useClubStats,
  weekLabel,
} from '@/routes/admin/club-stats';
import {
  type Comeback,
  monthLabel,
  type RetentionWeek,
  useComeback,
} from '@/routes/admin/comeback';
import { SmallButton } from '@/routes/admin/controls';
import { ExperimentsSection } from '@/routes/admin/experiments-section';
import {
  byReach,
  type DeviceReport,
  type MemberDevice,
  type MemberDevices,
  REACHES,
  type Reach,
  reachOf,
  systemCounts,
  useDeviceReport,
} from '@/routes/admin/member-devices';
import { DigestPart, LifecyclePart } from '@/routes/admin/overview-extras';
import { PageSpeedSection } from '@/routes/admin/page-speed-section';
import {
  CAME_LABELS,
  cameByPhrase,
  methodLabel,
  methodOrder,
  methodPhrase,
  type SignInAccount,
  type SignInMethods,
  useSignInMethods,
} from '@/routes/admin/sign-in-methods';
import { GroupsSection, RolloutsSection, SurveysSection } from '@/routes/admin/stats-tools';

/**
 * Admin → Stats: how many members use the club and what they do there.
 *
 * Counts, never names, except for signing in. The club is small enough that
 * "which three opened the app" would be a list of people, and the point of
 * this tab is to see whether the club is working, not to watch anyone in it.
 * How each member signs up and signs in is the one list of names (the owner,
 * 2026-10-16), behind its own button, and what each member uses to reach the
 * club (the owner, 2026-11-02), behind another. See club-stats.ts,
 * sign-in-methods.ts and member-devices.ts.
 */

const HEADING = 'font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]';
const CARD = 'rounded-[14px] border border-line bg-paper';

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The previous period's stats, once they are the ones for this period. */
function matches(previous: ClubStats | null, period: StatsPeriod): ClubStats | null {
  return previous?.period === previousPeriod(period) ? previous : null;
}

/** "+6 on the 7 days before", or null when there is nothing to compare. */
export function changeLine(now: number | null, before: number | null, period: StatsPeriod) {
  const span = BEFORE[period];
  if (now === null || before === null || !span) return null;
  const diff = now - before;
  if (diff === 0) return `Same as ${span}`;
  return `${diff > 0 ? '↑' : '↓'} ${Math.abs(diff)} on ${span}`;
}

const BEFORE: Partial<Record<StatsPeriod, string>> = {
  '24h': 'the day before',
  '7d': 'the 7 days before',
  '30d': 'the 30 days before',
};

function Tile({
  label,
  value,
  detail,
  change,
}: {
  label: string;
  value: number | null;
  detail?: string;
  change?: string | null;
}) {
  return (
    <div className={`${CARD} px-3.5 py-3`}>
      <p className="text-[0.75rem] text-grey leading-[1.35]">{label}</p>
      <p className="mt-1 font-display font-extrabold text-[1.625rem] text-ink leading-none">
        {value === null ? '—' : <CountUp value={value} />}
      </p>
      {change ? (
        <p className="mt-1.5 font-semibold text-[0.75rem] text-ink2 leading-[1.35]">{change}</p>
      ) : null}
      {detail ? <p className="mt-1 text-[0.75rem] text-grey leading-[1.35]">{detail}</p> : null}
    </div>
  );
}

/** A section of Overview: a question as its heading, and what it counts under it. */
function Part({
  id,
  title,
  lead,
  children,
}: {
  id: string;
  title: string;
  lead: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="mt-6 first:mt-0">
      <h3 id={id} className="font-extrabold font-head text-[1rem] text-ink">
        {title}
      </h3>
      <p className="mt-0.5 text-[0.75rem] text-grey leading-[1.45]">{lead}</p>
      <div className="mt-2.5">{children}</div>
    </section>
  );
}

function JoiningPart({ stats, previous }: { stats: ClubStats; previous: ClubStats | null }) {
  const p = stats.period;
  return (
    <Part
      id="stats-joining"
      title="Are people joining?"
      lead={
        p === 'all'
          ? 'Every account and member so far.'
          : `Accounts and members made ${periodPhrase(p)}.`
      }
    >
      <div className="grid grid-cols-2 gap-2.5">
        <Tile
          label="New accounts"
          value={stats.accounts}
          change={changeLine(stats.accounts, previous?.accounts ?? null, p)}
        />
        <Tile
          label="New members"
          value={stats.joined}
          change={changeLine(stats.joined, previous?.joined ?? null, p)}
          detail={`${plural(stats.members, 'member')} now`}
        />
      </div>
    </Part>
  );
}

/**
 * One way in, account to still coming a month on (the owner, 2026-11-30).
 * The onboarding steps and profiles are behind a button, as before.
 */
function WayInPart({ stats, comeback }: { stats: ClubStats; comeback: Comeback | null }) {
  const [open, setOpen] = useState(false);
  const f = comeback?.funnel;
  const unconfirmed = stats.accounts - stats.signedIn;
  const stopped = stats.signedIn - stats.reachedHome;
  return (
    <Part
      id="stats-way-in"
      title="Do they get in and come back?"
      lead={`${stats.period === 'all' ? 'Every account so far' : `The accounts made ${periodPhrase(stats.period)}`}, step by step. Each share is of the step before. Coming back counts only people who joined long enough ago to have had the chance.`}
    >
      <ul className={`${CARD} px-3.5 py-1`} aria-label="The way in">
        <BarRow label="Made an account" value={stats.accounts} of={stats.accounts} />
        <BarRow
          label="Signed in"
          value={stats.signedIn}
          of={stats.accounts}
          note={
            unconfirmed > 0
              ? `${plural(unconfirmed, 'person', 'people')} never pressed the link in their confirmation email.`
              : undefined
          }
        />
        <BarRow
          label="Reached Home"
          value={stats.reachedHome}
          of={stats.signedIn}
          note={
            stopped > 0
              ? `${plural(stopped, 'person', 'people')} signed in and stopped before Home.`
              : undefined
          }
        />
        {f ? (
          <>
            <BarRow
              label="Came back in their first week"
              value={f.cameBack}
              of={f.weekOld}
              note={
                f.weekOld
                  ? `Of the ${plural(f.weekOld, 'member')} who joined a week or more ago.`
                  : 'Nobody here has been a member for a week yet.'
              }
            />
            <BarRow
              label="Still coming in weeks 2 to 4"
              value={f.stayed}
              of={f.monthOld}
              note={
                f.monthOld
                  ? `Of the ${plural(f.monthOld, 'member')} above who joined four weeks or more ago.`
                  : 'Nobody here has been a member for four weeks yet.'
              }
            />
          </>
        ) : null}
      </ul>
      <p className="mt-2 text-[0.75rem] text-ink2 leading-[1.45]">
        {`${plural(stats.notificationsOn, 'member')} turned notifications on.`}
        {f?.weekOld
          ? ` ${f.joinedIn} of ${f.weekOld} posted, messaged, RSVPed or checked in during their first week.`
          : ''}
      </p>
      <div className="mt-2.5">
        <SmallButton
          aria-expanded={open}
          aria-controls="onboarding-details"
          onClick={() => {
            setOpen((was) => !was);
          }}
        >
          {open ? 'Hide onboarding details' : 'Onboarding details'}
        </SmallButton>
      </div>
      {open ? (
        <div id="onboarding-details">
          <Steps stats={stats} />
          <Profiles stats={stats} />
        </div>
      ) : null}
    </Part>
  );
}

function DoingPart({ stats, previous }: { stats: ClubStats; previous: ClubStats | null }) {
  const p = stats.period;
  const change = (key: 'active' | 'questions' | 'replies' | 'messages' | 'rsvps') =>
    changeLine(stats[key], previous?.[key] ?? null, p);
  return (
    <Part
      id="stats-doing"
      title="What are they doing?"
      lead={`${p === 'all' ? 'Since the club began' : `In ${periodPhrase(p).slice(3)}`}. Active is asking, replying, messaging or RSVPing.`}
    >
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Tile
          label={p === 'all' ? 'Ever signed in' : 'Opened the app'}
          value={stats.opened}
          detail={
            stats.opened === null
              ? 'Not kept for an earlier period: the club knows only when each member last used it'
              : `of ${plural(stats.members, 'member')}`
          }
        />
        <Tile label="Active members" value={stats.active} change={change('active')} />
        <Tile label="Questions" value={stats.questions} change={change('questions')} />
        <Tile label="Replies" value={stats.replies} change={change('replies')} />
        <Tile label="Messages" value={stats.messages} change={change('messages')} />
        <Tile label="RSVPs" value={stats.rsvps} change={change('rsvps')} />
      </div>
    </Part>
  );
}

const STEP_ROWS: { key: OnboardingStepKey; label: string }[] = [
  // The terms step went on 2026-10-15: the name is the first step now, and
  // reaching it is getting past the invite check.
  { key: 'name', label: 'Got past the invite check' },
  { key: 'username', label: 'Username' },
  { key: 'birthday', label: 'Birthday' },
  { key: 'injury', label: 'Injury or condition' },
  { key: 'city', label: 'Location' },
  { key: 'phone', label: 'Phone number' },
  { key: 'photo', label: 'Profile picture' },
];

/** A labelled count with a bar, as a share of `of`. */
function BarRow({
  label,
  value,
  of,
  note,
}: {
  label: string;
  value: number;
  of: number;
  note?: string | undefined;
}) {
  const share = of ? Math.round((value / of) * 100) : 0;
  // Fake or imported accounts can be members without a sign-in: never past full.
  const width = Math.min(share, 100);
  return (
    <li className="border-line border-b py-2.5 last:border-b-0">
      <div className="flex items-baseline justify-between gap-3 text-[0.8125rem]">
        <span className="text-ink">{label}</span>
        <span className="shrink-0 tabular-nums">
          <b className="font-extrabold font-head text-ink">{value}</b>
          {of && share <= 100 ? <span className="ml-1.5 text-grey">{share}%</span> : null}
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-tint" aria-hidden="true">
        <div className="h-full rounded-full bg-gold" style={{ width: `${width}%` }} />
      </div>
      {note ? <p className="mt-1.5 text-[0.75rem] text-grey leading-[1.35]">{note}</p> : null}
    </li>
  );
}

function Steps({ stats }: { stats: ClubStats }) {
  const since = stats.stepsSince
    ? new Date(stats.stepsSince).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })
    : null;
  return (
    <>
      <h3 className={`${HEADING} mt-5`}>Step by step</h3>
      <p className="mt-1 text-[0.75rem] text-grey leading-[1.45]">
        Of the accounts made {periodPhrase(stats.period)}, how many reached each step of onboarding.{' '}
        {since ? `Kept since ${since}; earlier accounts have no steps.` : 'Nothing kept yet.'}
      </p>
      <ul className={`${CARD} mt-2 px-3.5 py-1`}>
        {STEP_ROWS.map((row) => (
          <BarRow
            key={row.key}
            label={row.label}
            value={stats.steps[row.key]}
            of={stats.steps.name}
          />
        ))}
      </ul>
    </>
  );
}

const PROFILE_ROWS: { key: keyof ClubStats['profile']; label: string }[] = [
  { key: 'username', label: 'Created a username' },
  { key: 'birthday', label: 'Added a birthday' },
  { key: 'injury', label: 'Added their injury or condition' },
  { key: 'location', label: 'Added a location' },
  { key: 'phone', label: 'Added a phone number' },
  { key: 'photo', label: 'Added a profile picture' },
  { key: 'notifications', label: 'Turned on notifications' },
];

function Profiles({ stats }: { stats: ClubStats }) {
  const of = stats.reachedHome;
  return (
    <>
      <h3 className={`${HEADING} mt-5`}>Profiles</h3>
      <p className="mt-1 text-[0.75rem] text-grey leading-[1.45]">
        Of the {plural(of, 'member')} who joined {periodPhrase(stats.period)}, how many added each.
        Step by step, above, shows where people stop.
      </p>
      <ul className={`${CARD} mt-2 px-3.5 py-1`}>
        {PROFILE_ROWS.map((row) => (
          <BarRow key={row.key} label={row.label} value={stats.profile[row.key]} of={of} />
        ))}
      </ul>
    </>
  );
}

const RETENTION_LABELS: Record<number, string> = {
  1: '1 week',
  2: '2 weeks',
  4: '4 weeks',
  8: '8 weeks',
  12: '12 weeks',
};

/** On a phone, three columns fit without scrolling: the first week, a month and three months. */
const PHONE_WEEKS = new Set([1, 4, 12]);
const weekCell = (n: number) => (PHONE_WEEKS.has(n) ? '' : 'hidden sm:table-cell');

function RetentionCell({ week, joined }: { week: RetentionWeek; joined: number }) {
  if (!week.of)
    return <td className={`px-2 py-2 text-right text-grey ${weekCell(week.week)}`}>—</td>;
  const share = Math.round((week.active / week.of) * 100);
  return (
    <td
      className={`px-2 py-2 text-right text-ink tabular-nums ${weekCell(week.week)}`}
      style={{
        backgroundColor: `color-mix(in srgb, var(--color-gold) ${Math.round(share * 0.4)}%, transparent)`,
      }}
    >
      {share}%
      {week.of < joined ? (
        <span className="block text-[0.6875rem] text-grey">of {week.of}</span>
      ) : null}
    </td>
  );
}

function Retention({ comeback }: { comeback: Comeback }) {
  const weeks = comeback.retention[0]?.weeks.map((w) => w.week) ?? [];
  // Months before anybody joined say nothing: drop them from the oldest end.
  const months = [...comeback.retention];
  while (months.length > 1 && !months[months.length - 1]?.joined) months.pop();
  return (
    <Part
      id="stats-who-stays"
      title="Who stays?"
      lead="By the month members joined, the share active in the week that began 1, 2, 4, 8 and 12 weeks after. Active is anything kept with a time: signing in, seeing a post, opening an event, posting, messaging, RSVPing or checking in. A week counts only members who have finished it."
    >
      <div className={`${CARD} overflow-x-auto`}>
        <table className="w-full text-[0.8125rem]">
          <caption className="sr-only">
            Share of each month's new members active that many weeks after joining, newest month
            first
          </caption>
          <thead>
            <tr className="border-line border-b text-grey">
              <th
                scope="col"
                className="sticky left-0 bg-paper px-3.5 py-2 text-left font-semibold"
              >
                Joined
              </th>
              <th scope="col" className="px-2 py-2 text-right font-semibold">
                Members
              </th>
              {weeks.map((n) => (
                <th
                  key={n}
                  scope="col"
                  className={`px-2 py-2 text-right font-semibold ${weekCell(n)}`}
                >
                  {RETENTION_LABELS[n] ?? `${n} weeks`}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map((month) => (
              <tr key={month.month} className="border-line border-b last:border-b-0">
                <th
                  scope="row"
                  className="sticky left-0 bg-paper px-3.5 py-2 text-left font-semibold text-ink"
                >
                  {monthLabel(month.month)}
                </th>
                <td
                  className={`px-2 py-2 text-right tabular-nums ${month.joined ? 'text-ink' : 'text-grey'}`}
                >
                  {month.joined}
                </td>
                {month.weeks.map((week) => (
                  <RetentionCell key={week.week} week={week} joined={month.joined} />
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-[0.75rem] text-grey leading-[1.45] sm:hidden">
        Weeks 2 and 8 show on a wider screen.
      </p>
    </Part>
  );
}

const DATE: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', year: 'numeric' };
const DATE_TIME: Intl.DateTimeFormatOptions = { ...DATE, hour: 'numeric', minute: '2-digit' };

/** "Google, One-time link": the labels, in the order of the counts. */
function methodList(methods: string[]): string {
  return methodOrder(methods)
    .filter((m) => methods.includes(m))
    .map(methodLabel)
    .join(', ');
}

/**
 * Signing in: the way each account was made and the ways members sign in,
 * then who, behind a button like the onboarding details.
 */
function SigningIn({
  data,
  error,
  period,
}: {
  data: SignInMethods | null;
  error: string | null;
  period: StatsPeriod;
}) {
  const [open, setOpen] = useState(false);
  if (error)
    return (
      <>
        <h3 className={`${HEADING} mt-5`}>Signing in</h3>
        <p role="alert" className="mt-2 text-[0.8125rem] text-destructive leading-[1.45]">
          {error}
        </p>
      </>
    );
  // The other function's answer can arrive first: wait for this period's.
  if (data?.period !== period) return null;

  const made = Object.values(data.signUps).reduce((sum, n) => sum + n, 0);
  const since = data.recordedSince
    ? new Date(data.recordedSince).toLocaleDateString('en-US', DATE)
    : null;
  const { homeScreen } = data;
  return (
    <>
      <h3 className={`${HEADING} mt-5`}>Signing in</h3>
      <p className="mt-1 text-[0.75rem] text-grey leading-[1.45]">
        The way each of the {plural(made, 'account')}
        {period === 'all' ? '' : ` made ${periodPhrase(period)}`} was made.
      </p>
      <ul className={`${CARD} mt-2 px-3.5 py-1`} aria-label="Signed up with">
        {methodOrder(Object.keys(data.signUps)).map((method) => (
          <BarRow
            key={method}
            label={methodLabel(method)}
            value={data.signUps[method] ?? 0}
            of={made}
          />
        ))}
      </ul>

      <p className="mt-3 text-[0.75rem] text-grey leading-[1.45]">
        How those accounts came to the club.
      </p>
      <ul className={`${CARD} mt-2 px-3.5 py-1`} aria-label="How they came">
        {(Object.keys(CAME_LABELS) as (keyof typeof CAME_LABELS)[]).map((way) => (
          <BarRow key={way} label={CAME_LABELS[way]} value={data.cameBy[way] ?? 0} of={made} />
        ))}
      </ul>

      <p className="mt-3 text-[0.75rem] text-grey leading-[1.45]">
        {since
          ? `Sign-ins${period === 'all' ? '' : ` ${periodPhrase(period)}`}, by method. Recorded since ${since}.`
          : 'No sign-ins recorded yet. Each is recorded as a member signs in, from the release that added this.'}
      </p>
      {since ? (
        <ul className={`${CARD} mt-2 px-3.5 py-1`} aria-label="Signed in with">
          {methodOrder(Object.keys(data.signIns)).map((method) => {
            const count = data.signIns[method] ?? { signIns: 0, people: 0 };
            return (
              <li
                key={method}
                className="flex items-baseline justify-between gap-3 border-line border-b py-2.5 text-[0.8125rem] last:border-b-0"
              >
                <span className="text-ink">{methodLabel(method)}</span>
                <span className="shrink-0 text-right tabular-nums">
                  <b className="font-extrabold font-head text-ink">
                    {plural(count.people, 'person', 'people')}
                  </b>
                  <span className="ml-1.5 text-grey">{plural(count.signIns, 'sign-in')}</span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {homeScreen.signIns ? (
        <p className="mt-2 text-[0.75rem] text-ink2 leading-[1.45]">
          {`Of these, ${plural(homeScreen.signIns, 'sign-in')} by ${plural(homeScreen.people, 'person', 'people')} ${homeScreen.signIns === 1 ? 'was' : 'were'} the iPhone Home Screen app taking over a sign-in from Safari or Chrome.`}
        </p>
      ) : null}

      <div className="mt-2.5">
        <SmallButton
          aria-expanded={open}
          aria-controls="sign-in-accounts"
          onClick={() => {
            setOpen((was) => !was);
          }}
        >
          {open ? 'Hide who signed in how' : 'Who signed in how'}
        </SmallButton>
      </div>
      {open ? (
        <div id="sign-in-accounts">
          <p className="mt-3 text-[0.75rem] text-grey leading-[1.45]">
            {period === 'all'
              ? 'Every account, newest sign-in first.'
              : `Every account made or signed in to ${periodPhrase(period)}, newest sign-in first.`}
          </p>
          {data.accounts.length ? (
            <AccountList accounts={data.accounts} period={period} />
          ) : (
            <p className="mt-2 text-[0.8125rem] text-ink2">Nobody.</p>
          )}
        </div>
      ) : null}
    </>
  );
}

/** The accounts, each with what they wrote if they asked for an invite: read once the list opens. */
function AccountList({ accounts, period }: { accounts: SignInAccount[]; period: StatsPeriod }) {
  const notes = useRequestNotes();
  return (
    <ul className={`${CARD} mt-2 px-3.5 py-1`}>
      {accounts.map((account) => (
        <AccountRow
          key={account.id}
          account={account}
          period={period}
          requestNote={notes.byMember.get(account.id) ?? null}
        />
      ))}
    </ul>
  );
}

const STATUS: Record<string, string> = { suspended: 'Suspended', removed: 'Removed' };

function AccountRow({
  account,
  period,
  requestNote,
}: {
  account: SignInAccount;
  period: StatsPeriod;
  requestNote: string | null;
}) {
  const others = account.methods.filter((m) => m !== account.signedUpWith);
  const made = new Date(account.createdAt).toLocaleDateString('en-US', DATE);
  const status = account.status ? STATUS[account.status] : undefined;
  const came = cameByPhrase(account);
  return (
    <li className="border-line border-b py-2.5 text-[0.8125rem] leading-[1.45] last:border-b-0">
      <p className="text-ink">
        {account.member ? (
          <>
            <b className="font-bold">{account.name ?? 'No name'}</b>
            {account.username ? (
              <span className="ml-1.5 text-grey">@{account.username}</span>
            ) : null}
          </>
        ) : (
          <>
            <b className="font-bold">{account.email ?? 'No email address'}</b>
            <span className="ml-1.5 text-grey">Not a member yet</span>
          </>
        )}
        {status ? <span className="ml-1.5 text-destructive">{status}</span> : null}
      </p>
      <p className="text-ink2">
        {account.signedUpWith
          ? `Signed up with ${methodPhrase(account.signedUpWith)} on ${made}.`
          : // An account from the phone days that never added another way in.
            `Made on ${made}, with no way to sign in now.`}
        {others.length ? ` Can also sign in with ${methodList(others)}.` : ''}
      </p>
      {came ? <p className="text-ink2">{came}</p> : null}
      {requestNote ? (
        <p className="text-ink2 [overflow-wrap:anywhere]">
          How they heard of the club, in their words: “{requestNote}”.
        </p>
      ) : null}
      <p className="text-ink2">
        {account.lastSignInAt
          ? `Last signed in ${new Date(account.lastSignInAt).toLocaleString('en-US', DATE_TIME)} with ${methodPhrase(account.lastSignInMethod)}${account.lastSignInHomeScreen ? ', in the Home Screen app' : ''}.`
          : 'No sign-in recorded.'}
        {account.signIns
          ? ` ${plural(account.signIns, 'sign-in')} ${periodPhrase(period)}: ${methodList(account.signInMethods)}.`
          : ''}
      </p>
    </li>
  );
}

const REACH_LABELS: Record<Reach, string> = {
  phone_browser: 'Browser on a phone',
  home_screen: 'Home Screen app',
  app: 'Store app',
  computer: 'Computer only',
  unseen: 'Not seen yet',
};

const OS_LABELS: Record<string, string> = { iOS: 'iPhone', iPadOS: 'iPad' };

const PERMISSIONS: Record<NonNullable<MemberDevice['notifications']>, string> = {
  allowed: 'notifications allowed',
  refused: 'notifications refused',
  not_asked: 'notifications not asked',
};

/** "Safari 18.1 on iPhone, 390×844, dark, notifications refused, Nov 2". */
function deviceLine(device: MemberDevice): string {
  const os = device.os ? (OS_LABELS[device.os] ?? device.os) : 'an unknown device';
  const what =
    device.surface === 'browser'
      ? [device.browser ?? 'Browser', device.browserVersion].filter(Boolean).join(' ')
      : REACH_LABELS[device.surface];
  return [
    `${what} on ${os}`,
    device.screenWidth && device.screenHeight
      ? `${device.screenWidth}×${device.screenHeight}`
      : null,
    device.colorScheme,
    device.notifications ? PERMISSIONS[device.notifications] : null,
    new Date(device.seenAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
  ]
    .filter(Boolean)
    .join(', ');
}

function DeviceRow({ member }: { member: MemberDevices }) {
  return (
    <li className="border-line border-b py-2.5 text-[0.8125rem] leading-[1.45] last:border-b-0">
      <p className="text-ink">
        <Link to={`/peers/${member.id}`} className="font-bold underline-offset-2 hover:underline">
          {member.name ?? 'No name'}
        </Link>
        {member.username ? <span className="ml-1.5 text-grey">@{member.username}</span> : null}
      </p>
      <p className="text-ink2">
        {REACH_LABELS[reachOf(member)]}.{' '}
        {member.notifiedDevices
          ? `Notifications on for ${plural(member.notifiedDevices, 'device')}.`
          : 'Notifications off.'}
      </p>
      {member.devices.map((device) => (
        <p key={device.seenAt} className="text-grey">
          {deviceLine(device)}
        </p>
      ))}
    </li>
  );
}

/** The counts, then who, behind a button like who signed in how. */
function Devices({ report, error }: { report: DeviceReport | null; error: string | null }) {
  const [open, setOpen] = useState(false);
  if (error)
    return (
      <>
        <h3 className={`${HEADING} mt-5`}>Devices</h3>
        <p role="alert" className="mt-2 text-[0.8125rem] text-destructive leading-[1.45]">
          {error}
        </p>
      </>
    );
  if (!report) return null;

  const { members, recordedSince } = report;
  const seen = members.filter((m) => m.devices.length);
  const systems = systemCounts(seen);
  const notified = members.filter((m) => m.notifiedDevices > 0).length;
  const since = recordedSince ? new Date(recordedSince).toLocaleDateString('en-US', DATE) : null;
  return (
    <>
      <h3 className={`${HEADING} mt-5`}>Devices</h3>
      <p className="mt-1 text-[0.75rem] text-grey leading-[1.45]">
        {since
          ? `${plural(seen.length, 'member')} seen since ${since}, whatever the period. Somebody on a phone and a computer counts in both.`
          : 'Nothing recorded yet. Each member appears the next time they use the club.'}
      </p>
      {since ? (
        <>
          <ul className={`${CARD} mt-2 px-3.5 py-1`} aria-label="How members reach the club">
            {REACHES.filter((reach) => reach !== 'unseen').map((reach) => (
              <BarRow
                key={reach}
                label={REACH_LABELS[reach]}
                value={seen.filter((m) => reachOf(m) === reach).length}
                of={seen.length}
              />
            ))}
          </ul>
          <ul className={`${CARD} mt-2 px-3.5 py-1`} aria-label="Which systems members use">
            <BarRow label="iPhone or iPad" value={systems.ios} of={seen.length} />
            <BarRow label="Android" value={systems.android} of={seen.length} />
            <BarRow label="Computer" value={systems.computer} of={seen.length} />
          </ul>
        </>
      ) : null}
      <ul className={`${CARD} mt-2 px-3.5 py-1`} aria-label="Notifications">
        <BarRow label="With notifications on" value={notified} of={members.length} />
      </ul>
      <div className="mt-2.5">
        <SmallButton
          aria-expanded={open}
          aria-controls="member-devices"
          onClick={() => {
            setOpen((was) => !was);
          }}
        >
          {open ? 'Hide who uses what' : 'Who uses what'}
        </SmallButton>
      </div>
      {open ? (
        <ul id="member-devices" className={`${CARD} mt-2 px-3.5 py-1`}>
          {byReach(members).map((member) => (
            <DeviceRow key={member.id} member={member} />
          ))}
        </ul>
      ) : null}
    </>
  );
}

const COLUMNS: { key: keyof Omit<ClubStats['weeks'][number], 'week'>; label: string }[] = [
  { key: 'people', label: 'Active' },
  { key: 'joined', label: 'Joined' },
  { key: 'questions', label: 'Questions' },
  { key: 'replies', label: 'Replies' },
  { key: 'messages', label: 'Messages' },
  { key: 'rsvps', label: 'RSVPs' },
];

/**
 * Active members a week, as bars, oldest on the left. The table below has
 * every number; the chart is for the shape. Hovering a bar names its week.
 */
function WeekChart({ weeks }: { weeks: ClubStats['weeks'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 320;
  const height = 120;
  const top = 18;
  const bottom = 20;
  const max = Math.max(1, ...weeks.map((w) => w.people));
  const slot = width / Math.max(1, weeks.length);
  const bar = Math.min(28, slot - 8);
  const last = weeks.length - 1;
  // This week has only just begun: the headline and label start on the last whole one.
  const lastWhole = Math.max(0, last - 1);
  const peak = weeks.reduce((best, w, i) => (w.people > (weeks[best]?.people ?? 0) ? i : best), 0);
  const shown = hover ?? lastWhole;
  const shownWeek = weeks[shown];
  return (
    <div className={`${CARD} max-w-[600px] px-3.5 pt-3 pb-2`}>
      <p className="min-h-[1.25rem] text-[0.8125rem] text-ink2" aria-live="polite">
        {shownWeek
          ? `Week of ${weekLabel(shownWeek.week)}${shown === last ? ' (so far)' : ''}: ${plural(shownWeek.people, 'active member')}`
          : null}
      </p>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="mt-1 block h-auto w-full"
        role="img"
        aria-label="Active members each week for the last eight weeks; the table has the numbers"
      >
        <line
          x1={0}
          x2={width}
          y1={height - bottom}
          y2={height - bottom}
          className="stroke-line"
          strokeWidth={1}
        />
        {weeks.map((w, i) => {
          const h = Math.round(((height - top - bottom) * w.people) / max);
          const x = i * slot + (slot - bar) / 2;
          const y = height - bottom - h;
          const r = Math.min(4, h);
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: the table below carries the same numbers for keyboards and screen readers.
            <g
              key={w.week}
              onMouseEnter={() => {
                setHover(i);
              }}
              onMouseLeave={() => {
                setHover(null);
              }}
            >
              <rect x={i * slot} y={0} width={slot} height={height} fill="transparent" />
              {h > 0 ? (
                <path
                  d={`M${x},${height - bottom} V${y + r} Q${x},${y} ${x + r},${y} H${x + bar - r} Q${x + bar},${y} ${x + bar},${y + r} V${height - bottom} Z`}
                  className={i === shown ? 'fill-gold-dp' : 'fill-gold'}
                />
              ) : null}
              {i === lastWhole || i === peak ? (
                <text
                  x={x + bar / 2}
                  y={y - 5}
                  textAnchor="middle"
                  className="fill-ink font-bold text-[11px]"
                >
                  {w.people}
                </text>
              ) : null}
              {i % 2 === last % 2 ? (
                <text
                  x={x + bar / 2}
                  y={height - 5}
                  textAnchor="middle"
                  className="fill-grey text-[10px]"
                >
                  {weekLabel(w.week)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function Weeks({ stats }: { stats: ClubStats }) {
  const [table, setTable] = useState(false);
  const newestFirst = [...stats.weeks].reverse();
  return (
    <Part
      id="stats-weeks"
      title="Is it growing?"
      lead="The last eight weeks, week by week. Weeks start on Monday."
    >
      <WeekChart weeks={stats.weeks} />
      <div className="mt-2.5">
        <SmallButton
          aria-expanded={table}
          aria-controls="stats-weeks-table"
          onClick={() => {
            setTable((was) => !was);
          }}
        >
          {table ? 'Hide the numbers' : 'Show every number'}
        </SmallButton>
      </div>
      {table ? (
        <div id="stats-weeks-table" className={`${CARD} mt-2.5 overflow-x-auto`}>
          <table className="w-full min-w-[520px] text-[0.8125rem]">
            <caption className="sr-only">
              Activity for each of the last eight weeks, newest first
            </caption>
            <thead>
              <tr className="border-line border-b text-grey">
                <th
                  scope="col"
                  className="sticky left-0 bg-paper px-3.5 py-2 text-left font-semibold"
                >
                  Week of
                </th>
                {COLUMNS.map((column) => (
                  <th key={column.key} scope="col" className="px-2 py-2 text-right font-semibold">
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {newestFirst.map((week, index) => (
                <tr key={week.week} className="border-line border-b last:border-b-0">
                  <th
                    scope="row"
                    className="sticky left-0 bg-paper px-3.5 py-2 text-left font-semibold text-ink"
                  >
                    {weekLabel(week.week)}
                    {index === 0 ? (
                      <span className="ml-1 font-normal text-grey">(so far)</span>
                    ) : null}
                  </th>
                  {COLUMNS.map((column) => (
                    <td
                      key={column.key}
                      className={`px-2 py-2 text-right tabular-nums ${week[column.key] ? 'text-ink' : 'text-grey'}`}
                    >
                      {week[column.key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Part>
  );
}

/**
 * In parts (the owner, 2026-11-04): on a phone this was four and a half
 * screens. The period is for Overview and Signing in; Devices is since
 * records began, and Page speed has its own.
 *
 * On the admin site the parts are tabs of its Stats area, beside App speed (the owner,
 * 2026-12-06: "pop up all the tabs under stats->usage to just the stats tab"): the site names
 * the part to show (`part`) and draws the tabs itself, from STATS_TABS.
 */
export type StatsPart =
  | 'overview'
  | 'sign-in'
  | 'devices'
  | 'speed'
  | 'experiments'
  | 'rollouts'
  | 'surveys'
  | 'groups';
export const STATS_TABS: readonly { value: StatsPart; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'sign-in', label: 'Signing in' },
  { value: 'devices', label: 'Devices' },
  { value: 'speed', label: 'Page speed' },
  { value: 'experiments', label: 'Experiments' },
  { value: 'rollouts', label: 'Rollouts' },
  { value: 'surveys', label: 'Surveys' },
  { value: 'groups', label: 'Groups' },
];
const STATS_PARTS: readonly StatsPart[] = STATS_TABS.map((tab) => tab.value);
/** Parts that load and refresh on their own, apart from the period's numbers. */
const OWN_PARTS: ReadonlySet<StatsPart> = new Set([
  'speed',
  'experiments',
  'rollouts',
  'surveys',
  'groups',
]);

/** The panel under the section's own tabs; plain when the tabs are somebody else's. */
function PartPanel({
  ownTabs,
  part,
  children,
}: {
  ownTabs: boolean;
  part: StatsPart;
  children: React.ReactNode;
}) {
  return ownTabs ? (
    <TabPanel id="admin-stats" value={part} className="pt-3">
      {children}
    </TabPanel>
  ) : (
    <div className="pt-3">{children}</div>
  );
}

export function StatsSection({ part: chosen }: { part?: StatsPart } = {}) {
  const [own, setPart] = useTabParam(STATS_PARTS, 'overview', undefined, 'part');
  const part = chosen ?? own;
  const [period, setPeriod] = useState<StatsPeriod>('all');
  const { stats, error, loading, reload } = useClubStats(period);
  const before = useClubStats(previousPeriod(period));
  const signIns = useSignInMethods(period);
  const comeback = useComeback(period);
  const devices = useDeviceReport();
  const periodShown = part === 'overview' || part === 'sign-in';

  return (
    <section aria-labelledby="stats-heading">
      {/* Under somebody else's tabs the tab names the part, so the heading is only read out. */}
      <div
        className={cn('flex items-center gap-2', chosen ? 'justify-end' : 'mt-1 justify-between')}
      >
        <h2 id="stats-heading" className={chosen ? 'sr-only' : HEADING}>
          How the club is used
        </h2>
        {OWN_PARTS.has(part) ? null : (
          <SmallButton
            onClick={() => {
              void reload();
              void before.reload();
              void signIns.reload();
              void comeback.reload();
              void devices.reload();
            }}
            disabled={loading}
          >
            {loading ? 'Loading…' : 'Refresh'}
          </SmallButton>
        )}
      </div>
      {chosen ? null : (
        <PageTabs
          nested
          id="admin-stats"
          label="Stats parts"
          value={part}
          onChange={setPart}
          tabs={STATS_TABS}
        />
      )}
      <PartPanel ownTabs={!chosen} part={part}>
        {periodShown ? (
          <div className="mb-3 max-w-[260px]">
            <label htmlFor="stats-period" className="block font-bold text-[0.75rem] text-ink">
              Period
            </label>
            <select
              id="stats-period"
              value={period}
              onChange={(e) => {
                setPeriod(e.target.value as StatsPeriod);
              }}
              className="mt-1.5 min-h-[44px] w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 text-[0.9375rem] text-ink outline-none focus:border-emphasis"
            >
              {PERIODS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {!OWN_PARTS.has(part) && error ? (
          <p
            role="alert"
            className="rounded-[11px] border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[0.8125rem] text-destructive leading-[1.45]"
          >
            {error}
          </p>
        ) : null}

        {part === 'experiments' ? (
          <ExperimentsSection />
        ) : part === 'rollouts' ? (
          <RolloutsSection />
        ) : part === 'surveys' ? (
          <SurveysSection />
        ) : part === 'groups' ? (
          <GroupsSection />
        ) : part === 'speed' ? (
          <PageSpeedSection />
        ) : part === 'devices' ? (
          <Devices report={devices.report} error={devices.error} />
        ) : stats ? (
          part === 'sign-in' ? (
            <SigningIn data={signIns.methods} error={signIns.error} period={period} />
          ) : (
            <>
              <JoiningPart stats={stats} previous={matches(before.stats, period)} />
              <WayInPart
                stats={stats}
                comeback={comeback.comeback?.period === period ? comeback.comeback : null}
              />
              <DoingPart stats={stats} previous={matches(before.stats, period)} />
              {comeback.error ? (
                <p role="alert" className="mt-6 text-[0.8125rem] text-destructive leading-[1.45]">
                  {comeback.error}
                </p>
              ) : null}
              <h3 className={`${HEADING} mt-8 border-line border-t pt-5`}>
                Every member, whatever the period
              </h3>
              <div className="mt-3">
                <Weeks stats={stats} />
                <LifecyclePart />
                {comeback.comeback ? <Retention comeback={comeback.comeback} /> : null}
                <DigestPart />
              </div>
            </>
          )
        ) : loading ? (
          <p className="py-10 text-center text-[0.875rem] text-grey">Counting…</p>
        ) : null}
      </PartPanel>
    </section>
  );
}
