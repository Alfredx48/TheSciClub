import type { Session } from '@supabase/supabase-js';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, Route, Routes, useParams, useSearchParams } from 'react-router-dom';
import { type PageTab, PageTabs, TabPanel } from '@/components/page-tabs';
import { CanChange } from '@/routes/admin/can-change';
import { InviteTrackingSection } from '@/routes/admin/invite-tracking-section';
import { renewalsDue, useRenewals } from '@/routes/admin/renewals';
import { todayIso, useAppleHealth } from '@/routes/admin/sign-in-health';
import { SignInSection } from '@/routes/admin/sign-in-section';
import { STATS_TABS, type StatsPart, StatsSection } from '@/routes/admin/stats-section';
import { AppFeedbackSection } from './app-feedback';
import { AppSpeed } from './app-speed';
import { Bugs } from './bugs';
import { databaseComments, useChangeComments } from './change-comments';
import { ChangeLog } from './change-log';
import { CLOUDFLARE_TABS, type CloudflarePart, CloudflareStats } from './cloudflare-stats';
import {
  ALL_TALK,
  AnswerBanner,
  Discussion,
  type DiscussionFilter,
  forYouToAnswer,
  useKnownChanges,
} from './discussion';
import { InviteLogSection } from './invite-log';
import { LoadTests } from './load-tests';
import { OnboardingFlowSection } from './onboarding-flow';
import { ShareBoardSection } from './share-board';
import { getSupabase } from './supabase';
import {
  AppVersionsSection,
  Crashes,
  Health,
  NotificationSettingsSection,
  Releases,
  Sent,
} from './watch';

/**
 * admin.thesciclub.com (the owner, 2026-11-22): the club's stats, speed and server logs on their
 * own site, which an administrator can add to the Home Screen and which still opens when the app
 * does not. Its own build and its own Cloudflare Worker (cloudflare/admin/), so a broken app
 * release or service worker does not reach it; it shares only the Stats screens' code.
 *
 * Signing in is by a 6-digit code emailed to the address (Supabase's magic-link email, which
 * carries the code: supabase/templates/magic_link.html). A link would open in Safari, not in the
 * Home Screen app. The site is for administrators: anybody else is signed out again, and every
 * read it makes is refused by the database for anybody but an administrator anyway.
 *
 * The SCI Club's own org admins read it too, and change nothing (the owner, 2026-12-04;
 * 20261204185000): admin_site_access says which, and CanChange keeps the buttons away.
 */

/** Where the members' app is, for its status and for a member's profile. */
const APP_ORIGIN = (import.meta.env.VITE_APP_ORIGIN as string | undefined) ?? '';

type Door =
  | { state: 'loading' }
  | { state: 'signed-out' }
  | { state: 'not-admin' }
  | { state: 'error'; message: string }
  | { state: 'admin'; session: Session; name: string | null; canChange: boolean };

export function AdminSite() {
  return (
    <Routes>
      {/* Stats links a member's name to their profile: that is in the app. */}
      <Route path="/peers/:id" element={<ToTheApp />} />
      {/* The link in a chat message about a comment in the change log. */}
      <Route path="/comment/:comment" element={<ToTheComment />} />
      {/* The link in a chat message saying a piece of app feedback was assigned. */}
      <Route path="/feedback/:topic" element={<ToTheFeedback />} />
      {/* The link in a daily digest: what changed since the time it names. */}
      <Route path="/new/:since" element={<ToWhatsNew />} />
      {/* A change's Share link (change-log.tsx, ShareChange). */}
      <Route path="/change/:key" element={<ToTheChange />} />
      <Route path="/week/:monday" element={<ToTheWeek />} />
      <Route path="*" element={<Door />} />
    </Routes>
  );
}

function ToTheApp() {
  const { id = '' } = useParams();
  useEffect(() => {
    window.location.replace(`${APP_ORIGIN}/peers/${encodeURIComponent(id)}`);
  }, [id]);
  return <Shell>Opening the profile in the app…</Shell>;
}

/**
 * A comment in the change log, by the address its chat message carries (the owner, 2026-12-02:
 * "a link that takes the user back to the comment inside the admin site"): /comment/ and the
 * first eight of the comment's id. Short and plain, so that a chat shows all of it: the club
 * cuts a long address down to its site, and the link of the first days read as one to the
 * front page. Turned here into the address the change log reads, before the door, so signing
 * in keeps it.
 */
function ToTheComment() {
  const { comment = '' } = useParams();
  const search = new URLSearchParams({ view: 'changes', comment }).toString();
  return <Navigate replace to={{ pathname: '/', search: `?${search}` }} />;
}

/**
 * A piece of app feedback, by the address in the chat message that says it was assigned (the
 * owner, 2026-12-05): /feedback/ and the first eight of its id. Short for the same reason as
 * /comment/. App feedback opens it (AppFeedbackSection, ?feedback=).
 */
function ToTheFeedback() {
  const { topic = '' } = useParams();
  const search = new URLSearchParams({ view: 'feedback', feedback: topic }).toString();
  return <Navigate replace to={{ pathname: '/', search: `?${search}` }} />;
}

/**
 * A daily digest's link (the owner, 2026-12-03): /new/ and a time, year to minute in UTC. The
 * change log opens with what changed since then (ChangeLog, sinceOf). Short for the same reason
 * as /comment/.
 */
function ToWhatsNew() {
  const { since = '' } = useParams();
  const search = new URLSearchParams({ view: 'changes', since }).toString();
  return <Navigate replace to={{ pathname: '/', search: `?${search}` }} />;
}

/**
 * One change in the change log, by its Share link (the owner, 2026-12-03: "a share button to
 * admin changes so we can link to a specific change and send it in chat"): /change/ and its key,
 * the same on tests, staged and live. Short for the same reason as /comment/. The change log
 * opens where the change is now (ChangeLog, ?change=).
 */
function ToTheChange() {
  const { key = '' } = useParams();
  const search = new URLSearchParams({ view: 'changes', change: key }).toString();
  return <Navigate replace to={{ pathname: '/', search: `?${search}` }} />;
}

/**
 * A week's summary, by the link the Thursday message carries (the owner, 2026-12-03: a summary
 * every Thursday afternoon for Friday's meeting, to comment on): /week/ and its Monday. The
 * change log opens on Summary, at that week.
 */
function ToTheWeek() {
  const { monday = '' } = useParams();
  const search = new URLSearchParams({ view: 'changes', log: 'summary', week: monday }).toString();
  return <Navigate replace to={{ pathname: '/', search: `?${search}` }} />;
}

/** Each try is a fresh DoorRound: Try again starts one. */
function Door() {
  const [round, setRound] = useState(0);
  return (
    <DoorRound
      key={round}
      onRetry={() => {
        setRound((n) => n + 1);
      }}
    />
  );
}

function DoorRound({ onRetry }: { onRetry: () => void }) {
  const [door, setDoor] = useState<Door>({ state: 'loading' });

  useEffect(() => {
    const supabase = getSupabase();
    // An object, so a check that awaited still sees the effect end.
    const run = { live: true };
    const check = async (session: Session | null) => {
      if (!session) {
        if (run.live) setDoor({ state: 'signed-out' });
        return;
      }
      const [access, me] = await Promise.all([
        supabase.rpc('admin_site_access'),
        supabase.from('members').select('display_name').eq('id', session.user.id).maybeSingle(),
      ]);
      if (!run.live) return;
      const error = access.error ?? me.error;
      if (error) {
        setDoor({ state: 'error', message: error.message });
        return;
      }
      const may = access.data as 'change' | 'read' | null;
      const row = me.data as { display_name?: string | null } | null;
      if (may !== 'change' && may !== 'read') {
        await supabase.auth.signOut({ scope: 'local' });
        setDoor({ state: 'not-admin' });
        return;
      }
      setDoor({
        state: 'admin',
        session,
        name: row?.display_name ?? null,
        canChange: may === 'change',
      });
    };
    void supabase.auth.getSession().then(({ data }) => check(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') void check(session);
    });
    return () => {
      run.live = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  if (door.state === 'loading') return <Shell>Opening…</Shell>;
  if (door.state === 'error') {
    return (
      <Shell>
        <p role="alert" className="text-destructive">
          Could not check your account: {door.message}
        </p>
        <button type="button" onClick={onRetry} className={BUTTON}>
          Try again
        </button>
      </Shell>
    );
  }
  if (door.state === 'admin') {
    return (
      <CanChange.Provider value={door.canChange}>
        <Dashboard name={door.name} readOnly={!door.canChange} />
      </CanChange.Provider>
    );
  }
  return <SignIn refused={door.state === 'not-admin'} />;
}

const BUTTON =
  'mt-3 min-h-11 rounded-full bg-action px-5 font-bold text-[0.875rem] text-white disabled:opacity-40';
const INPUT =
  'mt-1.5 min-h-11 w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 text-[1rem] text-ink outline-none focus:border-emphasis';

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[420px] flex-col justify-center px-4 py-10 text-[0.9375rem] text-ink">
      <h1 className="mb-4 font-bold font-head text-[1.375rem]">Sci Club Admin</h1>
      {children}
    </main>
  );
}

function SignIn({ refused }: { refused: boolean }) {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(
    refused ? 'This site is for the club’s administrators and org admins only.' : null,
  );
  // Here by a comment's link: say that signing in leads to it, not to the front page.
  const [params] = useSearchParams();
  const forComment = params.get('view') === 'changes' && params.has('comment');
  const forFeedback = params.get('view') === 'feedback' && params.has('feedback');

  const send = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    const address = email.trim().toLowerCase();
    if (!address.includes('@')) {
      setProblem('Enter your email address.');
      return;
    }
    setBusy(true);
    setProblem(null);
    const { error } = await getSupabase().auth.signInWithOtp({
      email: address,
      options: { shouldCreateUser: false, emailRedirectTo: `${window.location.origin}/` },
    });
    setBusy(false);
    // An address with no account says the same as one with: nothing to learn here.
    if (error?.status === 429) {
      setProblem('Too many codes asked for. Wait a minute, then try again.');
      return;
    }
    setSentTo(address);
  };

  const verify = async (event: { preventDefault: () => void }) => {
    event.preventDefault();
    if (!sentTo) return;
    const token = code.replace(/\D/g, '');
    // Supabase sends 6 to 10 digits, as the project is set (6 on both, 2026-11-22).
    if (token.length < 6 || token.length > 10) {
      setProblem('Enter the code from the email.');
      return;
    }
    setBusy(true);
    setProblem(null);
    const { error } = await getSupabase().auth.verifyOtp({ email: sentTo, token, type: 'email' });
    setBusy(false);
    // Signed in: the door's listener takes it from here.
    if (error) setProblem('That code did not work. Check it, or ask for a new one.');
  };

  return (
    <Shell>
      {sentTo === null ? (
        <form
          onSubmit={(event) => {
            void send(event);
          }}
        >
          <p className="text-ink2">
            For the club’s administrators and org admins.{' '}
            {forComment
              ? 'Sign in with your email to see the comment in the change log.'
              : forFeedback
                ? 'Sign in with your email to see the app feedback assigned to you.'
                : 'Sign in with your email.'}
          </p>
          <label className="mt-4 block font-bold text-[0.8125rem]">
            Email
            <input
              type="email"
              autoComplete="email"
              inputMode="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
              className={INPUT}
            />
          </label>
          {problem ? (
            <p role="alert" className="mt-2 text-[0.8125rem] text-destructive">
              {problem}
            </p>
          ) : null}
          <button type="submit" disabled={busy} className={BUTTON}>
            {busy ? 'Sending…' : 'Email me a code'}
          </button>
        </form>
      ) : (
        <form
          onSubmit={(event) => {
            void verify(event);
          }}
        >
          <p className="text-ink2">
            If <strong className="text-ink">{sentTo}</strong> has an account, a sign-in code is on
            its way. If the email has a link instead, open it on this device.
          </p>
          <label className="mt-4 block font-bold text-[0.8125rem]">
            Code
            <input
              autoComplete="one-time-code"
              inputMode="numeric"
              maxLength={10}
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
              }}
              className={`${INPUT} tracking-[0.3em]`}
            />
          </label>
          {problem ? (
            <p role="alert" className="mt-2 text-[0.8125rem] text-destructive">
              {problem}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={busy} className={BUTTON}>
              {busy ? 'Checking…' : 'Sign in'}
            </button>
            <button
              type="button"
              onClick={() => {
                setSentTo(null);
                setCode('');
                setProblem(null);
              }}
              className="mt-3 min-h-11 px-2 font-semibold text-[0.8125rem] text-ink2 underline underline-offset-2"
            >
              Use another address
            </button>
          </div>
        </form>
      )}
    </Shell>
  );
}

function Dashboard({ name, readOnly }: { name: string | null; readOnly: boolean }) {
  return (
    <div className="min-h-dvh bg-canvas pb-[max(env(safe-area-inset-bottom),16px)]">
      <header className="sticky top-0 z-10 border-line border-b bg-paper pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex w-full max-w-[960px] items-center justify-between gap-3 px-4 py-2">
          <h1 className="font-bold font-head text-[1.0625rem] text-ink">Sci Club Admin</h1>
          <div className="flex items-center gap-3 text-[0.8125rem]">
            {readOnly ? (
              <span className="rounded-full border border-line px-2 py-0.5 font-semibold text-[0.75rem] text-ink2">
                Read only
              </span>
            ) : null}
            {name ? <span className="hidden text-ink2 sm:inline">{name}</span> : null}
            <button
              type="button"
              onClick={() => {
                void getSupabase().auth.signOut({ scope: 'local' });
              }}
              className="min-h-11 font-semibold text-ink2 underline underline-offset-2"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[960px] px-4 pt-3">
        <AppCheck />
        <Views name={name} />
      </main>
    </div>
  );
}

const Posthog = lazy(() => import('./posthog'));

type View =
  | 'posthog'
  | CloudflarePart
  | 'app-speed'
  | 'health'
  | 'stats'
  | 'feedback'
  | 'invites'
  | 'onboarding'
  | 'keys'
  | 'crashes'
  | 'bugs'
  | 'sent'
  | 'notifications'
  | 'app-versions'
  | 'releases'
  | 'changes'
  | 'load'
  | 'discussion';
const VIEWS: readonly View[] = [
  'posthog',
  ...CLOUDFLARE_TABS.map((tab) => tab.value),
  'app-speed',
  'health',
  'stats',
  'feedback',
  'invites',
  'onboarding',
  'keys',
  'crashes',
  'bugs',
  'sent',
  'notifications',
  'app-versions',
  'releases',
  'changes',
  'load',
  'discussion',
];

/**
 * The parts in three areas, each a question an administrator comes with (the owner,
 * 2026-12-04: "Group the tabs or something. Have some nesting"): is anything broken, how is
 * the club doing, what is changing. Bugs is with the changes that bring them in and fix them
 * ("We want to tag bugs with changes"). The address still names the part (?view=crashes), so
 * every link made before keeps working and opens its area too.
 *
 * Stats came out of Members into an area of its own, first, with App speed first in it (the
 * owner, 2026-12-05: "pull out stats from under members and promote it to the top"). Its parts
 * (Overview, Signing in, Devices and the rest) are tabs of the area itself, beside App speed,
 * not a row of their own under a "Usage" tab (the owner, 2026-12-06: "pop up all the tabs under
 * stats->usage to just the stats tab"). The address is as it was, ?view=stats&part=devices.
 */
type Area = 'posthog' | 'stats' | 'cloudflare' | 'health' | 'members' | 'building';
const AREAS: readonly { value: Area; label: string; views: readonly View[] }[] = [
  { value: 'stats', label: 'Stats', views: ['app-speed', 'stats', 'app-versions'] },
  // The same screens from the club's own log at Cloudflare, to compare with Stats before its
  // copy of the server's logs stops (the owner, 2026-12-21).
  {
    value: 'cloudflare',
    label: 'Cloudflare stats',
    views: CLOUDFLARE_TABS.map((tab) => tab.value),
  },
  { value: 'posthog', label: 'PostHog', views: ['posthog'] },
  { value: 'health', label: 'Health', views: ['health', 'crashes', 'load', 'keys'] },
  {
    value: 'members',
    label: 'Members',
    views: ['invites', 'onboarding', 'feedback', 'sent', 'notifications'],
  },
  { value: 'building', label: 'Building', views: ['changes', 'releases', 'bugs', 'discussion'] },
];
const areaOf = (view: View): Area =>
  AREAS.find((area) => area.views.includes(view))?.value ?? 'stats';

const isCloudflare = (view: View): view is CloudflarePart =>
  CLOUDFLARE_TABS.some((tab) => tab.value === view);

/** Each part's tab, in its area's order. */
const PARTS: readonly { value: View; label: string }[] = [
  // Three charts per section from the request logs (the owner, 2026-12-05).
  { value: 'app-speed', label: 'App speed' },
  // How the club is used: each of its parts is a tab here (STATS_TABS), in place of this one.
  { value: 'stats', label: 'Stats' },
  // Which version of the app members are on, by kind (the owner, 2026-12-19).
  { value: 'app-versions', label: 'App versions' },
  ...CLOUDFLARE_TABS,
  { value: 'health', label: 'Overview' },
  { value: 'crashes', label: 'Crashes & errors' },
  // Each night's load test, for a reader who is not an engineer (the owner, 2026-12-03).
  { value: 'load', label: 'Load tests' },
  // Moved from the app's Admin with Stats (the owner, 2026-12-02).
  { value: 'keys', label: 'Keys & renewals' },
  // Every invite email, QR code and invite link (the owner, 2026-11-25).
  { value: 'invites', label: 'Invites' },
  // Every way into the club, screen by screen (the owner, 2026-12-08).
  { value: 'onboarding', label: 'Onboarding' },
  // Every post in the App Feedback room, triaged and answered here (the owner, 2026-12-03).
  { value: 'feedback', label: 'App feedback' },
  { value: 'sent', label: 'Sent' },
  // Who turns texts, emails, pushes and chats off (the owner, 2026-12-19).
  { value: 'notifications', label: 'Notifications' },
  { value: 'changes', label: 'Change log' },
  { value: 'releases', label: 'Releases' },
  // The bugs members ran into and how we will catch the next one (the owner, 2026-12-04).
  { value: 'bugs', label: 'Bugs' },
  // Every comment on a change, and who it waits on (the owner, 2026-12-03).
  { value: 'discussion', label: 'Discussion' },
];

/** A tab in an area's row: a part of the site, or one part of Stats. */
type Tab = Exclude<View, 'stats'> | `stats:${StatsPart}`;
const tabOf = (view: View, part: StatsPart): Tab => (view === 'stats' ? `stats:${part}` : view);

/**
 * Which part is open, and which part of Stats, both kept in the address (?view=, ?part=) and
 * changed in one step: two changes to the address at once would lose one. Read from the address
 * once, then held here, as useTabParam does.
 */
function useWhere() {
  const [params, setParams] = useSearchParams();
  const [where, setWhere] = useState<{ view: View; part: StatsPart }>(() => ({
    view: VIEWS.find((value) => value === params.get('view')) ?? 'app-speed',
    part: STATS_TABS.find((tab) => tab.value === params.get('part'))?.value ?? 'overview',
  }));
  const go = useCallback(
    (view: View, part?: StatsPart) => {
      setWhere((was) => ({ view, part: part ?? was.part }));
      setParams(
        (current) => {
          if (view !== 'posthog') current.delete('report');
          if (view === 'app-speed') current.delete('view');
          else current.set('view', view);
          if (part === 'overview') current.delete('part');
          else if (part) current.set('part', part);
          return current;
        },
        { replace: true },
      );
    },
    [setParams],
  );
  return { ...where, go };
}

/** The site's parts: its own (admin/watch.tsx) and the Stats it shares with the app. */
function Views({ name }: { name: string | null }) {
  const { view, part, go } = useWhere();
  // Read here, not in the panel, so the tab can say what needs renewing
  // without being opened. Apple switched off counts too.
  const apple = useAppleHealth();
  const renewals = useRenewals();
  const toRenew =
    renewalsDue(renewals.renewals, todayIso()) + (apple.health?.enabled === false ? 1 : 0);
  const reloadApple = apple.reload;
  const reloadRenewals = renewals.reload;
  const onRenewed = useCallback(() => {
    reloadApple();
    reloadRenewals();
  }, [reloadApple, reloadRenewals]);
  // The change log's comments, read once for the whole site: the banner above every part says
  // when some wait on the reader (the owner, 2026-12-03), and Discussion lists them all.
  const comments = useChangeComments(databaseComments, null);
  const known = useKnownChanges();
  const toAnswer = useMemo(
    () => forYouToAnswer(comments.byChange, known, name, comments.resolved),
    [comments.byChange, known, name, comments.resolved],
  );
  const [talk, setTalk] = useState<DiscussionFilter>(ALL_TALK);
  const area = areaOf(view);
  // Back to an area opens the part last open there.
  const lastIn = useRef<Partial<Record<Area, View>>>({});
  lastIn.current[area] = view;
  // Both rows of tabs stay at the top together, so a part is a tap away however far down the
  // page is. Somebody far down who opens another part starts at its top, under the tabs.
  const above = useRef<HTMLDivElement>(null);
  const open = (next: View, nextPart?: StatsPart) => {
    go(next, nextPart);
    const mark = above.current;
    if (mark && mark.getBoundingClientRect().top < 0) mark.scrollIntoView({ block: 'start' });
  };
  return (
    <>
      <AnswerBanner
        count={view === 'discussion' && talk.unansweredOnly ? 0 : toAnswer}
        onOpen={() => {
          setTalk({
            unansweredOnly: true,
            to: name?.trim().split(/\s+/)[0]?.toLowerCase() ?? null,
            by: null,
          });
          go('discussion');
        }}
      />
      <div ref={above} aria-hidden="true" />
      <div className="admin-navigation sticky top-0 z-20 bg-canvas">
        <PageTabs
          id="admin-area"
          label="Areas of the admin site"
          measure="max-w-none"
          value={area}
          onChange={(next) => {
            open(
              lastIn.current[next] ?? AREAS.find((a) => a.value === next)?.views[0] ?? 'app-speed',
            );
          }}
          tabs={AREAS.map((a) => ({
            value: a.value,
            label: a.label,
            // What waits inside an area is counted on the area too, so it is seen unopened.
            ...(a.value === 'health'
              ? { count: toRenew, countLabel: 'to renew' }
              : a.value === 'building'
                ? { count: toAnswer, countLabel: 'to answer' }
                : {}),
          }))}
        />
        {area !== 'posthog' && (
          <TabPanel id="admin-area" value={area} className="pt-2">
            <PageTabs
              id="admin-site"
              label={`Parts of ${AREAS.find((a) => a.value === area)?.label ?? 'the admin site'}`}
              nested
              value={tabOf(view, part)}
              onChange={(next: Tab) => {
                if (next.startsWith('stats:')) open('stats', next.slice(6) as StatsPart);
                else open(next as View);
              }}
              tabs={PARTS.filter((each) => areaOf(each.value) === area).flatMap(
                (each): PageTab<Tab>[] =>
                  each.value === 'stats'
                    ? STATS_TABS.map((tab) => ({
                        value: `stats:${tab.value}` as const,
                        label: tab.label,
                      }))
                    : [
                        {
                          value: each.value,
                          label: each.label,
                          ...(each.value === 'keys'
                            ? { count: toRenew, countLabel: 'to renew' }
                            : each.value === 'discussion'
                              ? { count: toAnswer, countLabel: 'to answer' }
                              : {}),
                        },
                      ],
              )}
            />
          </TabPanel>
        )}
      </div>
      {view === 'posthog' ? (
        <TabPanel id="admin-area" value="posthog" className="pt-3">
          <Suspense fallback={<p>Opening reports…</p>}>
            <Posthog />
          </Suspense>
        </TabPanel>
      ) : (
        <TabPanel id="admin-site" value={tabOf(view, part)} className="pt-1 pb-6">
          {view === 'app-speed' ? (
            <AppSpeed />
          ) : view === 'health' ? (
            <Health />
          ) : view === 'stats' ? (
            <div className="pt-3">
              <StatsSection part={part} />
            </div>
          ) : view === 'feedback' ? (
            <AppFeedbackSection />
          ) : view === 'invites' ? (
            <>
              <ShareBoardSection />
              <InviteResults />
              <InviteLogSection />
            </>
          ) : view === 'onboarding' ? (
            <OnboardingFlowSection />
          ) : view === 'keys' ? (
            <div className="pt-3">
              <SignInSection health={apple.health} renewals={renewals} onRenewed={onRenewed} />
            </div>
          ) : view === 'crashes' ? (
            <Crashes />
          ) : view === 'bugs' ? (
            <Bugs />
          ) : view === 'sent' ? (
            <Sent />
          ) : view === 'notifications' ? (
            <NotificationSettingsSection />
          ) : view === 'app-versions' ? (
            <AppVersionsSection />
          ) : view === 'releases' ? (
            <Releases />
          ) : isCloudflare(view) ? (
            <CloudflareStats part={view} />
          ) : view === 'load' ? (
            <LoadTests />
          ) : view === 'changes' ? (
            <ChangeLog shared={comments} />
          ) : (
            <Discussion
              comments={comments}
              known={known}
              reader={name}
              filter={talk}
              onFilter={setTalk}
            />
          )}
        </TabPanel>
      )}
    </>
  );
}

/** The club's emailed invites, as the app's Admin › Invites had them until 2026-12-02. */
function InviteResults() {
  return (
    <section aria-labelledby="invite-results-heading" className="mt-4">
      <h2
        id="invite-results-heading"
        className="font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]"
      >
        How the invites did
      </h2>
      <p className="mt-1 mb-2 text-[0.8125rem] text-ink2 leading-[1.5]">
        Club invites, one card per sender and day. Tap a card for each person. An event’s invites
        are on its guest list. “Opened” is approximate: some mail apps open every email
        automatically, and others never report it.
      </p>
      <div className="overflow-hidden rounded-[14px] border border-line bg-paper">
        <InviteTrackingSection />
      </div>
    </section>
  );
}

interface AppAnswer {
  up: boolean;
  status: number | null;
  ms: number | null;
  built: string | null;
}

/**
 * Is the members' app answering? Asked of this site's Worker (cloudflare/admin/worker.ts), which
 * fetches the app's /version.json: the app does not let other sites read it from a browser.
 */
function AppCheck() {
  const [round, setRound] = useState(0);
  return (
    <AppStatus
      key={round}
      onCheck={() => {
        setRound((n) => n + 1);
      }}
    />
  );
}

function AppStatus({ onCheck }: { onCheck: () => void }) {
  const [answer, setAnswer] = useState<AppAnswer | 'checking' | 'unknown'>('checking');
  useEffect(() => {
    let live = true;
    const read = async (): Promise<AppAnswer | 'unknown'> => {
      try {
        const response = await fetch('/app-status', { cache: 'no-store' });
        return response.ok ? ((await response.json()) as AppAnswer) : 'unknown';
      } catch {
        return 'unknown';
      }
    };
    void read().then((found) => {
      if (live) setAnswer(found);
    });
    return () => {
      live = false;
    };
  }, []);

  const built =
    typeof answer === 'object' && answer.built
      ? new Date(`${answer.built}Z`).toLocaleString('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          timeZone: 'America/Los_Angeles',
        })
      : null;

  return (
    <section
      aria-label="The app"
      className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-line bg-paper px-3 py-2 text-[0.8125rem]"
    >
      <p className="text-ink">
        {answer === 'checking' ? (
          'Checking the app…'
        ) : answer === 'unknown' ? (
          'Could not check the app from here.'
        ) : answer.up ? (
          <>
            <strong>The app is answering</strong>
            {answer.ms === null ? '' : ` (${String(answer.ms)} ms)`}
            {built ? `. Release built ${built}.` : '.'}
          </>
        ) : (
          <strong className="text-destructive">
            The app is not answering
            {answer.status ? ` (it said ${String(answer.status)})` : ''}.
          </strong>
        )}
      </p>
      <span className="flex items-center gap-3">
        {APP_ORIGIN ? (
          <a
            href={APP_ORIGIN}
            className="min-h-11 content-center font-semibold text-ink2 underline underline-offset-2"
          >
            Open the app
          </a>
        ) : null}
        <button
          type="button"
          onClick={onCheck}
          className="min-h-11 font-semibold text-ink2 underline underline-offset-2"
        >
          Check again
        </button>
      </span>
    </section>
  );
}
