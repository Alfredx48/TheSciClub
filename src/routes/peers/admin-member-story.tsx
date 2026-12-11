import { Check, Mail, MessageSquare, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAccount } from '@/lib/account';
import { chatDayHeading } from '@/lib/chat/time';
import { PARTNER_ROLE_NAME } from '@/lib/club-partners';
import { describeError } from '@/lib/describe-error';
import { displayPhone } from '@/lib/event-phone';
import { useRequestNotes } from '@/lib/invite-request-notes';
import { fetchShareRef, noteShareTap, withRef } from '@/lib/share-refs';
import { getSupabase } from '@/lib/supabase';
import { madeWhen, methodLabel } from '@/routes/admin/sign-in-methods';
import { AdminMemberEmails } from '@/routes/peers/admin-member-emails';
import { CreateEmailEditor } from '@/routes/peers/create-email-editor';
import {
  firstName,
  ME_TAB_URL,
  mentorAskMailto,
  mentorAskSms,
  profileComplete,
  SEND_GAP_MS,
  sentUntil,
} from '@/routes/peers/mentor-ask-email';
import { DetailRow, Section } from '@/routes/peers/profile-parts';

/**
 * At the foot of a member's page, for the club's administrators only: how the
 * member joined, what they use, whether the club can notify them, how they
 * sign in, and how often they come (the owner, 2026-11-18). Nothing new is
 * recorded; admin_member_story (20261118150000) reads what Admin → Stats and
 * Admin → Members already keep, and refuses anyone else.
 *
 * Values are short and carry no full stop, as the profile's Details card.
 */

interface StoryDevice {
  surface: 'browser' | 'home_screen' | 'app';
  browser: string | null;
  browserVersion: string | null;
  os: string | null;
  screenWidth: number | null;
  screenHeight: number | null;
  colorScheme: 'light' | 'dark' | null;
  notifications: 'allowed' | 'refused' | 'not_asked' | null;
  appBuilt: string | null;
  seenAt: string;
}

/** The club's app on iOS or Android with its store version, or the website as the release it was built as. */
export interface AppVersion {
  platform: 'web' | 'ios' | 'android';
  /** "1.4 (52)" for the app (null from one built before it said); the build minute for the web. */
  version: string | null;
  seenAt: string;
}

export interface MemberStory {
  joinedAt: string;
  came: {
    way: 'qr' | 'open' | 'organization' | 'member';
    claimedProfile: boolean;
    registered: boolean;
    invitedAt: string | null;
    sentAt: string | null;
    emailOpenedAt: string | null;
    linkOpenedAt: string | null;
    acceptedAt: string | null;
    by: { id: string; name: string | null } | null;
    organization: string | null;
    qrCode: {
      event: string | null;
      organization: string | null;
      /** Who made the code, when, and how (20261125120000); absent before it. */
      madeBy?: { id: string; name: string | null } | null;
      madeAt?: string | null;
      /** The button on Me, both, or a shared post; null for a code made before it was kept. */
      madeAs?: 'qr' | 'link' | 'qr_and_link' | 'share' | null;
      asPartner?: boolean;
      post?: { id: string; roomId: string; title: string } | null;
    } | null;
    event: { id: string; title: string } | null;
    note: string | null;
    message: string | null;
  } | null;
  askedForInvite: boolean;
  signIns: {
    signedUpWith: string | null;
    linked: string[];
    count: number;
    firstAt: string | null;
    lastAt: string | null;
  };
  devices: StoryDevice[];
  appLastSeen: string | null;
  notify: { app: number; web: number };
  activeDays: number;
  lastActive: string | null;
  recordedSince: string | null;
  /** Days with any activity among the last 7 and 30, Pacific time (20261210200000); absent before it. */
  activeLast7?: number;
  activeLast30?: number;
  /** The latest version of each way they come, newest first (20261210200000). */
  appVersions?: AppVersion[];
  /** The latest push, email and text the club sent them (20261210200000). */
  lastSent?: {
    push: { at: string; kind: string | null; outcome: string } | null;
    email: { at: string; subject: string | null; outcome: string } | null;
    text: { at: string } | null;
  };
  /** Counts of what they have done (20261118160000); absent before it. */
  did?: {
    postsViewed: number;
    questionsAsked: number;
    questionsAnswered: number;
    messagesSent: number;
    eventsViewed: number;
    eventsGoing: number;
    reviewsWritten: number;
  };
}

/**
 * What they have done, as numbers. Events viewed is a count, never which;
 * reviews are those under their own name, as anonymous ones stay hidden.
 */
function DidCard({ did }: { did: NonNullable<MemberStory['did']> }) {
  const rows: [string, number][] = [
    ['Posts viewed', did.postsViewed],
    ['Questions asked', did.questionsAsked],
    ['Others’ questions answered', did.questionsAnswered],
    ['Messages sent', did.messagesSent],
    ['Events viewed', did.eventsViewed],
    ['Events RSVP’d going', did.eventsGoing],
    ['Reviews written', did.reviewsWritten],
  ];
  return (
    <>
      <h3 className="mt-4 mb-2 font-bold text-[0.78125rem] text-grey">Activity</h3>
      <div className="flow-root rounded-[17px] border border-line bg-paper px-3.5 py-1">
        <dl>
          {rows.map(([label, n]) => (
            <div
              key={label}
              className="flex justify-between gap-3 border-line border-b py-2.5 last:border-b-0"
            >
              <dt className="text-[0.78125rem] text-grey">{label}</dt>
              <dd className="font-semibold text-[0.85rem]">{n.toLocaleString('en-US')}</dd>
            </div>
          ))}
        </dl>
        <p className="border-line border-t py-2.5 text-[0.75rem] text-grey leading-[1.45]">
          Totals are all-time. Views are counted from Oct 11 for posts and Nov 3 for events, each
          post or event once, however often they opened it. Anonymous reviews are not counted.
        </p>
      </div>
    </>
  );
}

/** "Nov 10", or "Nov 10, 2025" in another year. */
function shortDate(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  return at.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** Mid-sentence: "today", "yesterday", "Monday", "Thu, Nov 6". */
function inline(iso: string): string {
  const said = chatDayHeading(iso);
  return said === 'Today' || said === 'Yesterday' ? said.toLowerCase() : said;
}

const plural = (n: number, one: string, many = `${one}s`) => `${String(n)} ${n === 1 ? one : many}`;

const capital = (line: string) => line.charAt(0).toUpperCase() + line.slice(1);

type QrCodeCame = NonNullable<MemberStory['came']>['qrCode'];

/**
 * What they came by: a QR code or an invite link (both made on Me › Create
 * QR code or invite link), or a shared post's link. Codes made before
 * 20261125120000 do not say which button made them, so they are "a QR code
 * or invite link".
 */
export function qrSentence(code: QrCodeCame): React.ReactNode {
  const madeAs = code?.madeAs ?? null;
  const from = code?.organization ? ` from ${code.organization}` : '';
  const at = code?.event ? ` for ${code.event}` : '';
  if (madeAs === 'share') {
    return code?.post ? (
      <>
        Opened a shared link to the post{' '}
        <Link
          to={`/chat/rooms/${code.post.roomId}/topics/${code.post.id}`}
          className="underline underline-offset-2"
        >
          {code.post.title}
        </Link>
        {from}
      </>
    ) : (
      `Opened a shared link to a post${from}`
    );
  }
  const what =
    madeAs === 'qr'
      ? 'Scanned a QR code'
      : madeAs === 'link'
        ? 'Opened an invite link'
        : madeAs === 'qr_and_link'
          ? 'Scanned a QR code or opened its invite link'
          : 'Came by a QR code or invite link';
  return `${what}${from}${at}`;
}

/**
 * Who made the code, when and how (the owner, 2026-11-25: "it should specify
 * who and when the code was generated and how. Same with invite link"). Null
 * from a database that does not say yet.
 */
export function qrMadeLine(code: QrCodeCame): React.ReactNode {
  if (!code || !('madeBy' in code)) return null;
  const madeAs = code.madeAs ?? null;
  const who = code.madeBy ? (
    <Link to={`/peers/${code.madeBy.id}`} className="underline underline-offset-2">
      {code.madeBy.name ?? 'a member'}
    </Link>
  ) : (
    'somebody no longer in the club'
  );
  const when = code.madeAt ? madeWhen(code.madeAt) : null;
  const partner =
    code.asPartner && !code.organization ? ` as ${PARTNER_ROLE_NAME.toLowerCase()}` : '';
  const how =
    madeAs === 'qr'
      ? ', with Make QR code on the Me tab'
      : madeAs === 'link'
        ? ', with Make invite link on the Me tab'
        : madeAs === 'qr_and_link'
          ? ', with both Make QR code and Make invite link on the Me tab'
          : madeAs === 'share'
            ? ', by sharing the post'
            : ' (which button made it was not kept then)';
  return (
    <>
      {madeAs === 'share' ? 'Shared' : 'Made'} by {who}
      {partner}
      {when ? ` on ${when}` : ''}
      {how}
    </>
  );
}

/**
 * The share link they joined through, when no invite brought them, from
 * admin_member_share_join (20261128100000).
 */
interface ShareJoin {
  by: { id: string; name: string | null };
  kind: string;
  how: string;
  title: string | null;
  path: string;
}

const SHARED_ON: Record<string, string> = {
  post: 'the post',
  event: 'the event',
  room: 'the room',
  organization: 'the organization',
};

async function fetchShareJoin(memberId: string): Promise<ShareJoin | null> {
  try {
    const { data, error } = (await getSupabase().rpc('admin_member_share_join', {
      p_member: memberId,
    })) as { data: unknown; error: unknown };
    if (error || typeof data !== 'object' || data === null) return null;
    const j = data as Partial<ShareJoin>;
    if (typeof j.by?.id !== 'string' || typeof j.kind !== 'string' || typeof j.path !== 'string') {
      return null;
    }
    return data as ShareJoin;
  } catch {
    return null;
  }
}

function shareJoinSentence(j: ShareJoin): React.ReactNode {
  const button =
    j.kind === 'invite'
      ? j.how === 'share'
        ? 'Share the link'
        : 'Make a link'
      : j.how === 'share'
        ? 'Share elsewhere'
        : 'Copy link';
  const on = SHARED_ON[j.kind];
  return (
    <>
      Through a link{' '}
      <Link to={`/peers/${j.by.id}`} className="underline underline-offset-2">
        {j.by.name ?? 'a member'}
      </Link>{' '}
      shared ({button})
      {on ? (
        <>
          {` on ${on} `}
          <Link to={j.path} className="underline underline-offset-2">
            {j.title ?? j.path}
          </Link>
        </>
      ) : null}
    </>
  );
}

/** Who or what brought them. */
export function cameSentence(story: MemberStory): React.ReactNode {
  const came = story.came;
  if (!came) {
    return story.askedForInvite
      ? 'Asked for an invite; no invite is on record'
      : 'No invite on record: added by hand, or before invites were kept';
  }
  const claimed = came.claimedProfile ? ', and claimed their directory profile' : '';
  const event = came.event ? (
    <>
      {came.registered ? ' after registering for ' : ' for '}
      <Link to={`/events/${came.event.id}`} className="underline underline-offset-2">
        {came.event.title}
      </Link>
    </>
  ) : null;
  if (came.way === 'open') return 'Joined while anybody could join, with no invite';
  if (came.way === 'qr')
    return (
      <>
        {qrSentence(came.qrCode)}
        {claimed}
      </>
    );
  if (came.way === 'organization') {
    return (
      <>
        Invited by {came.organization ?? 'an organization'}
        {event}
        {claimed}
      </>
    );
  }
  return (
    <>
      Invited by{' '}
      {came.by?.name ? (
        <Link to={`/peers/${came.by.id}`} className="underline underline-offset-2">
          {came.by.name}
        </Link>
      ) : (
        'a member who has since left'
      )}
      {event}
      {claimed}
    </>
  );
}

/** "Sent Nov 3 · link used Nov 4 · joined Nov 4": the one join date. Opens are not kept (2026-12-03). */
function cameSteps(story: MemberStory): string {
  const came = story.came;
  // A code's invite is written as they arrive, so nothing was sent; the line
  // above says when the code was made (the owner, 2026-11-25).
  const sent = came && came.way !== 'qr' ? (came.sentAt ?? came.invitedAt) : null;
  const steps = [
    sent ? `sent ${shortDate(sent)}` : null,
    came?.linkOpenedAt ? `link used ${shortDate(came.linkOpenedAt)}` : null,
    `joined ${shortDate(story.joinedAt)}`,
    story.askedForInvite && came ? 'had asked for an invite' : null,
  ].filter((step): step is string => step !== null);
  return capital(steps.join(' · '));
}

const DEVICE: Record<string, string> = {
  iOS: 'iPhone',
  iPadOS: 'iPad',
  macOS: 'Mac',
  Android: 'Android phone',
  Windows: 'Windows computer',
  ChromeOS: 'Chromebook',
  Linux: 'Linux computer',
};

/** The device first: "iPhone · the club's app", "Mac · Chrome 157". */
export function deviceName(device: StoryDevice): string {
  const what = (device.os ? DEVICE[device.os] : undefined) ?? device.os ?? 'Unknown device';
  if (device.surface === 'app') return `${what} · the club’s app`;
  const browser = device.browser
    ? `${device.browser}${device.browserVersion ? ` ${device.browserVersion}` : ''}`
    : 'a browser';
  if (device.surface === 'home_screen') return `${what} · Home Screen shortcut (${browser})`;
  return `${what} · ${browser}`;
}

/** When, and what it says of notifications; why not, where it cannot be asked. */
function deviceDetails(device: StoryDevice): string {
  const notifications =
    device.notifications === 'allowed'
      ? 'notifications allowed'
      : device.notifications === 'refused'
        ? 'notifications blocked'
        : device.notifications === 'not_asked'
          ? 'notifications never turned on'
          : device.surface === 'browser' && (device.os === 'iOS' || device.os === 'iPadOS')
            ? 'no notifications in an iPhone browser'
            : null;
  return [`seen ${inline(device.seenAt)}`, notifications].filter(Boolean).join(' · ');
}

/** The ways they come, plainly: the club's app, the shortcut, the website. */
export function usesSentence(story: MemberStory): string {
  const app = story.appLastSeen !== null || story.devices.some((d) => d.surface === 'app');
  const ways = [
    app ? 'the club’s app' : null,
    story.devices.some((d) => d.surface === 'home_screen') ? 'the Home Screen shortcut' : null,
    story.devices.some((d) => d.surface === 'browser') ? 'the website in a browser' : null,
  ].filter((way): way is string => way !== null);
  const last = ways.pop();
  if (last === undefined) return 'Not seen yet';
  return capital(ways.length ? `${ways.join(', ')} and ${last}` : last);
}

/** Whether the club can reach them now, which is more than a permission. */
export function notifySentence(story: MemberStory): string {
  const { app, web } = story.notify;
  if (app + web === 0) {
    return story.devices.some((d) => d.notifications === 'refused')
      ? 'No: blocked on a device'
      : 'No: never turned on';
  }
  const on = [app ? plural(app, 'phone app') : null, web ? plural(web, 'browser') : null].filter(
    Boolean,
  );
  return `Yes, on ${on.join(' and ')}`;
}

export function activeSentence(story: MemberStory): string | null {
  if (story.activeLast7 !== undefined && story.activeLast30 !== undefined) {
    // "Days active" is the row's label, so the numbers alone fit a phone's width on one line.
    return `${String(story.activeLast7)} of the last 7 · ${String(story.activeLast30)} of the last 30`;
  }
  if (!story.recordedSince) return null;
  return `On ${plural(story.activeDays, 'day')} since ${shortDate(story.recordedSince)}, when counting began`;
}

const HOUR_MS = 3_600_000;

/**
 * In hours, as the owner asked (2026-12-10): "Under an hour ago", "5 hours ago", and past two
 * days "53 hours ago (2 days)", so a long absence still reads at a glance.
 */
export function hoursAgo(iso: string, now: number = Date.now()): string {
  const hours = Math.floor((now - new Date(iso).getTime()) / HOUR_MS);
  if (!(hours >= 1)) return 'Under an hour ago';
  if (hours < 48) return `${plural(hours, 'hour')} ago`;
  return `${hours.toLocaleString('en-US')} hours ago (${plural(Math.floor(hours / 24), 'day')})`;
}

/** "Under an hour ago", "5 hours ago", "3 days ago": when something was sent. */
function sentAgo(iso: string, now: number): string {
  const hours = Math.floor((now - new Date(iso).getTime()) / HOUR_MS);
  if (!(hours >= 1)) return 'Under an hour ago';
  if (hours < 48) return `${plural(hours, 'hour')} ago`;
  return `${plural(Math.floor(hours / 24), 'day')} ago`;
}

const PLATFORM = { web: 'Web', ios: 'iOS app', android: 'Android app' } as const;

/** "iOS app 1.4 (52)", "Web · release Dec 8, 3:37 PM": the release a build minute names. */
export function appVersionLine(version: AppVersion): string {
  if (version.platform !== 'web') {
    return `${PLATFORM[version.platform]} ${version.version ?? '(an older build, which does not say)'}`;
  }
  const built = version.version ? new Date(`${version.version}Z`) : null;
  if (!built || Number.isNaN(built.getTime())) return 'Web';
  const time = built.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `Web · release ${shortDate(built.toISOString())}, ${time}`;
}

/** The latest of each way the club reaches them: what it was, then when; or that none was sent. */
export function sentLines(
  sent: NonNullable<MemberStory['lastSent']>,
  now: number = Date.now(),
): { what: string; when: string | null }[] {
  const how = (outcome: string) =>
    outcome === 'sent' || outcome === 'delivered' ? '' : ` (${outcome})`;
  return [
    sent.push
      ? {
          what: `Notification · ${capital((sent.push.kind ?? 'push').replaceAll('_', ' '))}${how(sent.push.outcome)}`,
          when: sentAgo(sent.push.at, now),
        }
      : { what: 'No notification sent', when: null },
    sent.email
      ? {
          what: `Email · ${sent.email.subject ?? 'No subject'}${how(sent.email.outcome)}`,
          when: sentAgo(sent.email.at, now),
        }
      : { what: 'No email sent', when: null },
    sent.text
      ? { what: 'Text · A sign-in code', when: sentAgo(sent.text.at, now) }
      : { what: 'No text sent', when: null },
  ];
}

const METHOD_PHRASE: Record<string, string> = {
  email: 'email and password',
  link: 'a one-time link',
  passkey: 'a passkey',
  oauth: 'Google or Apple',
};
const phrase = (method: string) => METHOD_PHRASE[method] ?? methodLabel(method);

type State =
  | { status: 'loading' }
  | { status: 'ready'; story: MemberStory; shareJoin: ShareJoin | null }
  | { status: 'hidden' }
  | { status: 'error'; message: string };

export function AdminMemberStory({ memberId, name }: { memberId: string; name: string }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const requestNote = useRequestNotes(memberId).byMember.get(memberId) ?? null;

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    void (async () => {
      const [{ data, error }, shareJoin] = await Promise.all([
        getSupabase()
          .rpc('admin_member_story', { p_member: memberId })
          .abortSignal(controller.signal) as unknown as Promise<{
          data: MemberStory | null;
          error: { code?: string; message: string } | null;
        }>,
        fetchShareJoin(memberId),
      ]);
      if (controller.signal.aborted) return;
      // Not there yet (a database before 20261118150000) or not an
      // administrator after all: nothing to show, and nothing to say.
      if (error?.code === 'PGRST202' || error?.code === '42501' || (!error && !data)) {
        setState({ status: 'hidden' });
        return;
      }
      if (error) {
        setState({
          status: 'error',
          message: describeError(error, 'Could not load this member’s activity.'),
        });
        return;
      }
      if (!data) return;
      setState({ status: 'ready', story: data, shareJoin });
    })();
    return () => {
      controller.abort();
    };
  }, [memberId]);

  if (state.status === 'hidden') return null;

  return (
    <Section title="For administrators">
      <p className="-mt-1 mb-2.5 flex items-center gap-1.5 text-[0.78125rem] text-grey leading-[1.45]">
        <ShieldCheck aria-hidden="true" className="h-4 w-4 flex-none" />
        Only the club’s administrators see this, not {name} or other members.
      </p>
      <MentorAskCard memberId={memberId} name={name} />
      {state.status === 'loading' ? (
        <p className="text-[0.8125rem] text-grey">Loading…</p>
      ) : state.status === 'error' ? (
        <p role="alert" className="text-[0.8125rem] text-destructive">
          {state.message}
        </p>
      ) : (
        <>
          <StoryCards story={state.story} shareJoin={state.shareJoin} requestNote={requestNote} />
          <AdminMemberEmails memberId={memberId} />
        </>
      )}
    </Section>
  );
}

interface StoryProps {
  story: MemberStory;
  shareJoin: ShareJoin | null;
  /** What they wrote when they asked for an invite (20261208150000). */
  requestNote: string | null;
}

function StoryCard({ story, shareJoin, requestNote }: StoryProps) {
  const signedUp = story.signIns.signedUpWith;
  const others = story.signIns.linked.filter((m) => m !== signedUp);
  const signIns = story.signIns.count
    ? `Signed in ${plural(story.signIns.count, 'time')}${
        story.signIns.lastAt ? `, most recently ${inline(story.signIns.lastAt)}` : ''
      }`
    : null;
  const note = 'mt-1 block text-[0.78125rem] text-grey';
  return (
    <div className="flow-root rounded-[17px] border border-line bg-paper px-3.5 py-1">
      <DetailRow
        label="How they joined"
        value={
          <>
            {!story.came && shareJoin ? shareJoinSentence(shareJoin) : cameSentence(story)}
            {story.came?.way === 'qr' && qrMadeLine(story.came.qrCode) ? (
              <span className={note}>{qrMadeLine(story.came.qrCode)}</span>
            ) : null}
            <span className={note}>{cameSteps(story)}</span>
            {requestNote ? (
              <span className="mt-1 block text-[0.78125rem] text-ink2">
                How they heard of the club, in their words: “{requestNote}”
              </span>
            ) : null}
            {story.came?.message ? (
              <span className={note}>Their invite said: “{story.came.message}”</span>
            ) : null}
            {story.came?.note &&
            !(requestNote && story.came.note.endsWith('(asked for an invite)')) ? (
              <span className={note}>Note on the invite: {story.came.note}</span>
            ) : null}
          </>
        }
      />
      <DetailRow label="Uses" value={usesSentence(story)} />
      <DetailRow
        label="Devices"
        value={
          story.devices.length ? (
            <ul className="space-y-2">
              {story.devices.map((device) => (
                <li key={`${device.surface}:${device.os ?? ''}:${device.browser ?? ''}`}>
                  {deviceName(device)}
                  <span className="block text-[0.78125rem] text-grey">{deviceDetails(device)}</span>
                </li>
              ))}
            </ul>
          ) : (
            'None seen yet'
          )
        }
      />
      {story.appVersions ? (
        <DetailRow
          label="App version"
          value={
            story.appVersions.length ? (
              <ul className="space-y-2">
                {story.appVersions.map((version) => (
                  <li key={version.platform}>{appVersionLine(version)}</li>
                ))}
              </ul>
            ) : (
              'None seen yet'
            )
          }
        />
      ) : null}
      <DetailRow label="Notifications" value={notifySentence(story)} />
      {story.lastSent ? (
        <DetailRow
          label="Last sent"
          value={
            <ul className="space-y-2">
              {sentLines(story.lastSent).map((line) => (
                <li key={line.what}>
                  {line.what}
                  {line.when ? (
                    <span className="block text-[0.78125rem] text-grey">{line.when}</span>
                  ) : null}
                </li>
              ))}
            </ul>
          }
        />
      ) : null}
      <DetailRow
        label="Sign-in"
        value={
          signedUp || signIns ? (
            <>
              {signedUp
                ? `Signed up with ${phrase(signedUp)}${
                    others.length ? `; can also use ${others.map(phrase).join(', ')}` : ''
                  }`
                : 'Sign-up way not recorded'}
              {signIns ? <span className={note}>{signIns}</span> : null}
            </>
          ) : null
        }
      />
      <DetailRow
        label="Last active"
        value={story.lastActive ? hoursAgo(story.lastActive) : 'Not seen since counting began'}
      />
      <DetailRow label="Days active" value={activeSentence(story)} />
    </div>
  );
}

function StoryCards({ story, shareJoin, requestNote }: StoryProps) {
  return (
    <>
      <StoryCard story={story} shareJoin={shareJoin} requestNote={requestNote} />
      {story.did ? <DidCard did={story.did} /> : null}
    </>
  );
}

/**
 * Create email: the administrator's own mail app opens on an email to the
 * member, written and addressed, asking them to complete their profile,
 * install the app and post (the owner, 2026-11-20: "I want it to come from
 * me. Maybe a mailto link. Something I can do on my phone"). The club sends
 * nothing; they read it over and press Send. The address comes from
 * admin_member_email (20261121010000), as Admin → Members shows it.
 *
 * Its link carries the administrator's ref (share-refs.ts), so Admin ›
 * Invites says whether the member came back through it; and the card says
 * who already created the email, and when (the owner, 2026-11-28: "notify
 * admins if someone else clicked that button and when. No need to spam
 * people"), from admin_member_asks (20261128100000). After it, Confirm sent;
 * once anybody confirms one, Create email is grey for 72 hours (the owner,
 * 2026-11-30: "So we do not have multiple people e-mailing the user the same
 * day.. Maybe the button should change to confirm sent … Then grey out the
 * button for 72 hours"), from admin_member_ask_sent (20261130150000).
 *
 * A member whose account is a phone number has no address, and had no card.
 * Now the card is there for every profile not complete (2026-12-03): Create
 * text opens the administrator’s own Messages app on the same message, to the
 * number Auth confirmed (admin_member_phone, 20261203140000), and Send in the
 * app needs neither. A text is kept, confirmed and waited for as an email is,
 * under the same ref: the club cannot tell which of the two an administrator
 * sent, so where a member has both the lines say "email or text".
 */
function MentorAskCard({ memberId, name }: { memberId: string; name: string }) {
  const account = useAccount();
  // Where to write to. Null: nothing to offer. Undefined: not read yet.
  const [contact, setContact] = useState<
    { email: string | null; phone: string | null } | null | undefined
  >(undefined);
  // Which of the two this administrator opened last, for Open again.
  const [opened, setOpened] = useState<'email' | 'text' | null>(null);
  const [link, setLink] = useState<{ url: string; ref: string | null }>({
    url: ME_TAB_URL,
    ref: null,
  });
  const [asks, setAsks] = useState<Ask[]>([]);
  const [pressed, setPressed] = useState(0);
  const [justPressed, setJustPressed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [notSent, setNotSent] = useState<string | null>(() => readNotSent(memberId));
  const [editing, setEditing] = useState(false);
  const [written, setWritten] = useState<{ subject: string; body: string } | undefined>(undefined);
  const [sentThread, setSentThread] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setContact(undefined);
    void (async () => {
      const supabase = getSupabase();
      const [email, phone, answered, ref] = (await Promise.all([
        supabase.rpc('admin_member_email', { p_member: memberId }).abortSignal(controller.signal),
        supabase.rpc('admin_member_phone', { p_member: memberId }).abortSignal(controller.signal),
        supabase
          .rpc('admin_member_answered', { p_member: memberId })
          .abortSignal(controller.signal),
        fetchShareRef({ kind: 'ask', target: memberId, title: name }, ME_TAB_URL, 'email'),
      ])) as [
        { data: string | null; error: unknown },
        { data: string | null; error: unknown },
        { data: Record<string, unknown> | null; error: unknown },
        string | null,
      ];
      if (controller.signal.aborted) return;
      // A complete profile has nothing to ask for. If whether it is cannot be
      // read (a database before 20261121020000), the button stays.
      const complete = !answered.error && answered.data ? profileComplete(answered.data) : false;
      setContact(
        email.error || complete
          ? null
          : {
              email: email.data ?? null,
              // A database before 20261203140000 has no number to give: no Create SMS text.
              phone:
                !phone.error && typeof phone.data === 'string' && phone.data ? phone.data : null,
            },
      );
      setLink({ url: withRef(ME_TAB_URL, ref), ref });
    })();
    return () => {
      controller.abort();
    };
  }, [memberId, name]);

  // Read again a moment after a press, so the card says this one too.
  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(
      () => {
        void fetchAsks(memberId).then((read) => {
          if (live) setAsks(read);
        });
      },
      pressed ? 1500 : 0,
    );
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [memberId, pressed]);

  // Not there yet, or a complete profile: nothing to offer.
  if (!contact) return null;
  const { email: to, phone } = contact;
  const first = firstName(name) || name;
  const names = { member: name, admin: account.displayName, link: link.url };
  /** The mail app or Messages, on the message as written. */
  const hrefFor = (how: 'email' | 'text', message?: { subject: string; body: string }) =>
    how === 'email' && to
      ? mentorAskMailto({ to, ...names, ...(message ? { message } : {}) })
      : phone
        ? mentorAskSms({ to: phone, ...names, ...(message ? { message } : {}) })
        : null;
  const again = hrefFor(opened ?? (to ? 'email' : 'text'), written);
  // What went from outside the app: the club cannot tell an email from a text.
  const noun = to && phone ? 'email or text' : phone ? 'text' : to ? 'email' : 'message';
  const label = to ? 'Create email' : phone ? 'Create SMS text' : 'Create message';
  const LabelIcon = to ? Mail : MessageSquare;
  /** Create email or Create SMS text pressed in the editor: open it, then Confirm sent. */
  const openOutside = (how: 'email' | 'text', message: { subject: string; body: string }) => {
    const href = hrefFor(how, message);
    if (!href) return;
    setWritten(message);
    setOpened(how);
    setEditing(false);
    noteShareTap(link.ref);
    setJustPressed(true);
    setPressed((n) => n + 1);
    window.location.href = href;
  };
  const now = Date.now();
  const until = sentUntil(asks);
  const locked = until !== null && until > now;
  const lastSent = until === null ? null : until - SEND_GAP_MS;
  const sentByMe = asks.some(
    (ask) => ask.by.id === account.userId && ask.sentAt && Date.parse(ask.sentAt) === lastSent,
  );
  const mine = asks.find((ask) => ask.by.id === account.userId);
  // After Create email, Confirm sent until they press it, say Not sent, or a day passes.
  const waiting =
    !locked &&
    (justPressed ||
      (mine !== undefined &&
        mine.at !== notSent &&
        now - Date.parse(mine.at) < CONFIRM_FOR_MS &&
        (!mine.sentAt || Date.parse(mine.at) > Date.parse(mine.sentAt))));
  // A Create email nobody confirmed, from before the latest one sent, is over,
  // unless its link was clicked.
  const shown = asks.filter(
    (ask) =>
      ask.sentAt !== null ||
      ask.clickedAt !== null ||
      ask.signedOutAt !== null ||
      lastSent === null ||
      Date.parse(ask.at) > lastSent,
  );
  // Somebody else pressed Create email lately and has not said whether it went.
  const others = locked
    ? []
    : shown.filter(
        (ask) =>
          ask.by.id !== account.userId && !ask.sentAt && now - Date.parse(ask.at) < SEND_GAP_MS,
      );

  /** Send in the app went: kept as sent, as Confirm sent is (20261203100000). */
  async function sentInApp(threadId: string) {
    setSentThread(threadId);
    setEditing(false);
    setJustPressed(false);
    try {
      const { error } = await getSupabase().rpc('admin_member_ask_sent_in_app', {
        p_member: memberId,
      });
      if (error) {
        setConfirmError(
          `${describeError(error, 'The message went, but it was not kept as sent.')} Press Confirm sent if it shows.`,
        );
      }
    } catch {
      setConfirmError('The message went, but it was not kept as sent.');
    }
    setAsks(await fetchAsks(memberId));
  }

  async function undoSent() {
    setConfirming(true);
    setConfirmError(null);
    try {
      const { error } = await getSupabase().rpc('admin_member_ask_unsent', {
        p_member: memberId,
      });
      if (error) {
        setConfirmError(describeError(error, 'Could not undo it. Try again.'));
        return;
      }
      setAsks(await fetchAsks(memberId));
    } catch {
      setConfirmError('Could not undo it. Try again.');
    } finally {
      setConfirming(false);
    }
  }

  async function confirmSent() {
    setConfirming(true);
    setConfirmError(null);
    try {
      const { error } = await getSupabase().rpc('admin_member_ask_sent', { p_member: memberId });
      if (error) {
        setConfirmError(describeError(error, 'Could not confirm it. Try again.'));
        return;
      }
      setJustPressed(false);
      setAsks(await fetchAsks(memberId));
    } catch {
      setConfirmError('Could not confirm it. Try again.');
    } finally {
      setConfirming(false);
    }
  }

  const button =
    'mt-3 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-5 font-bold font-head text-[0.9375rem]';
  return (
    <div className="mb-4 rounded-[17px] border border-line bg-paper p-3.5">
      <p className="text-[0.85rem] leading-[1.42]">
        Ask {first} to complete their profile, install the app and answer or ask a question.
      </p>
      {shown.length ? (
        <ul className="mt-2 space-y-1 rounded-xl bg-tint px-3 py-2 text-[0.8125rem] text-ink leading-[1.45]">
          {shown.map((ask) => (
            <li key={ask.by.id}>
              <b className="font-bold">
                {ask.by.id === account.userId ? 'You' : (ask.by.name ?? 'An administrator')}
              </b>{' '}
              {ask.sentAt
                ? `${ask.sentHow === 'app' ? 'sent this as a message in the app' : `sent this ${noun}`} ${askWhen(ask.sentAt)}${ask.sends > 1 ? ` (${String(ask.sends)} times)` : ''}.`
                : ask.by.id === account.userId && ask.at === notSent
                  ? `created this ${noun} ${askWhen(ask.at)} but did not send it.`
                  : ask.clickedAt !== null || ask.signedOutAt !== null
                    ? `created this ${noun} ${askWhen(ask.at)} and did not press Confirm sent.`
                    : `created this ${noun} ${askWhen(ask.at)} but ${ask.by.id === account.userId ? 'have' : 'has'} not confirmed sending it.`}
              {clickLine(ask, first) ? (
                <span className="mt-0.5 block">{clickLine(ask, first)}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {others.length ? (
        <p
          role="note"
          className="mt-2 flex gap-2 rounded-xl border border-line px-3 py-2 font-bold text-[0.8125rem] text-ink leading-[1.45]"
        >
          <TriangleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 flex-none" />
          <span>
            Check with {others.map((ask) => ask.by.name ?? 'the administrator').join(' and ')}{' '}
            before you send, so {first} does not get {to && !phone ? 'two emails' : 'it twice'}.
          </span>
        </p>
      ) : null}
      {confirmError ? (
        <p role="alert" className="mt-2 text-[0.78125rem] text-destructive">
          {confirmError}
        </p>
      ) : null}
      {locked ? (
        <>
          <button
            type="button"
            disabled
            className={`${button} cursor-not-allowed bg-line text-grey`}
          >
            <LabelIcon aria-hidden="true" className="h-[18px] w-[18px]" />
            {label}
          </button>
          <p className="mt-2 text-[0.78125rem] text-grey leading-[1.45]">
            No second {to && phone ? 'message' : noun} within 72 hours: {label} works again{' '}
            {askWhen(until)}.
          </p>
          {sentThread ? (
            <Link
              to={`/chat/t/${sentThread}`}
              className="mt-2 flex min-h-[44px] items-center justify-center rounded-xl border border-line px-3 text-center font-bold text-[0.8125rem] text-ink"
            >
              Sent in the app: open the conversation
            </Link>
          ) : null}
          {sentByMe ? (
            <div className="mt-2 flex">
              <button
                type="button"
                disabled={confirming}
                onClick={() => {
                  void undoSent();
                }}
                className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-line px-3 text-center font-bold text-[0.8125rem] text-ink"
              >
                Not sent after all? Undo
              </button>
            </div>
          ) : null}
        </>
      ) : waiting ? (
        <>
          <button
            type="button"
            disabled={confirming}
            onClick={() => {
              void confirmSent();
            }}
            className={`${button} bg-action text-white disabled:opacity-60`}
          >
            <Check aria-hidden="true" className="h-[18px] w-[18px]" />
            {confirming ? 'Confirming…' : 'Confirm sent'}
          </button>
          <p className="mt-2 text-[0.78125rem] text-grey leading-[1.45]">
            Sent it? Press Confirm sent, so the other administrators know and nobody can create
            another for 72 hours.
          </p>
          <div className="mt-2 flex gap-2">
            {again ? (
              <a
                href={again}
                onClick={() => {
                  noteShareTap(link.ref);
                }}
                className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-line px-3 text-center font-bold text-[0.8125rem] text-ink"
              >
                Open again
              </a>
            ) : null}
            <button
              type="button"
              onClick={() => {
                const at = mine?.at ?? null;
                setJustPressed(false);
                setNotSent(at);
                keepNotSent(memberId, at);
              }}
              className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-line px-3 text-center font-bold text-[0.8125rem] text-ink"
            >
              Not sent
            </button>
          </div>
        </>
      ) : editing ? (
        <CreateEmailEditor
          memberId={memberId}
          member={name}
          to={to}
          phone={phone}
          admin={account.displayName}
          me={account.userId}
          link={link.url}
          onEmail={(message) => {
            openOutside('email', message);
          }}
          onText={(message) => {
            openOutside('text', message);
          }}
          onSentInApp={sentInApp}
          onCancel={() => {
            setEditing(false);
          }}
        />
      ) : (
        <>
          <button
            type="button"
            onClick={() => {
              setEditing(true);
            }}
            className={`${button} bg-action text-white`}
          >
            <LabelIcon aria-hidden="true" className="h-[18px] w-[18px]" />
            {label}
          </button>
          <p className="mt-2 break-words text-[0.78125rem] text-grey leading-[1.45]">
            Shows the message first, to change or swap for a saved one. Then send it{' '}
            {[
              to ? `from your mail app to ${to},` : '',
              phone ? `as a text from your Messages app to ${displayPhone(phone)},` : '',
              to || phone ? 'or' : '',
              'as a message in the app.',
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
        </>
      )}
    </div>
  );
}

/** After Create email, Confirm sent stays offered for a day. */
const CONFIRM_FOR_MS = 24 * 3600_000;

/** Not sent, on this device only: the Create email press it answers. */
const notSentKey = (memberId: string) => `sciclub.askNotSent.${memberId}`;

function readNotSent(memberId: string): string | null {
  try {
    return window.localStorage.getItem(notSentKey(memberId));
  } catch {
    return null;
  }
}

function keepNotSent(memberId: string, at: string | null) {
  try {
    if (at) window.localStorage.setItem(notSentKey(memberId), at);
  } catch {
    // Private browsing: Not sent lasts until the page is left.
  }
}

/** An administrator's Create email to this member, as admin_member_asks says it. */
interface Ask {
  by: { id: string; name: string | null };
  at: string;
  times: number;
  /** Their latest Confirm sent (20261130150000); absent before it. */
  sentAt: string | null;
  sends: number;
  /** How the latest went: Confirm sent after an email, or Send in the app (20261203100000). */
  sentHow: 'email' | 'app' | null;
  openedAt: string | null;
  came: 'joined' | 'returned' | 'opened' | null;
  /** The member's latest click of this email's link, how many, and the latest that brought them back (20261130150000). */
  clickedAt: string | null;
  clicks: number;
  backAt: string | null;
  /** Its link opened on a device not signed in. */
  signedOutAt: string | null;
}

/** Under the sender's line: whether, when and how often the member clicked the email's link. */
function clickLine(ask: Ask, first: string): string {
  const { clickedAt, backAt, signedOutAt } = ask;
  const more = ask.clicks > 1 ? ` (${String(ask.clicks)} clicks in all)` : '';
  if (clickedAt && (!signedOutAt || Date.parse(clickedAt) >= Date.parse(signedOutAt))) {
    if (backAt === clickedAt)
      return `${first} clicked the link in it and came back to the app ${askWhen(clickedAt)}${more}.`;
    if (backAt)
      return `${first} clicked the link in it and came back to the app ${askWhen(backAt)}, and last clicked it ${askWhen(clickedAt)}${more}.`;
    return `${first} clicked the link in it ${askWhen(clickedAt)}${more}, but had already used the app in the three days before, so it did not bring them back.`;
  }
  if (signedOutAt)
    return `Someone opened the link in it ${askWhen(signedOutAt)} without being signed in, so it is not known whether it was ${first}.`;
  return '';
}

async function fetchAsks(memberId: string): Promise<Ask[]> {
  try {
    const { data, error } = (await getSupabase().rpc('admin_member_asks', {
      p_member: memberId,
    })) as { data: unknown; error: unknown };
    if (error || !Array.isArray(data)) return [];
    return data
      .filter(
        (a: unknown): a is Ask =>
          typeof a === 'object' &&
          a !== null &&
          typeof (a as Ask).at === 'string' &&
          typeof (a as { by?: { id?: unknown } }).by?.id === 'string',
      )
      .map((a) => ({
        ...a,
        // A database before 20261130150000 says nothing of Confirm sent.
        sentAt: typeof a.sentAt === 'string' ? a.sentAt : null,
        sends: typeof a.sends === 'number' ? a.sends : 0,
        sentHow: a.sentHow === 'app' || a.sentHow === 'email' ? a.sentHow : null,
        // Before 20261130150000: the first opening only.
        clickedAt: typeof a.clickedAt === 'string' ? a.clickedAt : a.openedAt,
        clicks: typeof a.clicks === 'number' ? a.clicks : a.openedAt ? 1 : 0,
        backAt:
          typeof a.backAt === 'string'
            ? a.backAt
            : a.came === 'returned' || a.came === 'joined'
              ? a.openedAt
              : null,
        signedOutAt: typeof a.signedOutAt === 'string' ? a.signedOutAt : null,
      }));
  } catch {
    return [];
  }
}

/** "on Nov 26 at 3:10 PM". */
function askWhen(when: string | number): string {
  const date = new Date(when);
  if (Number.isNaN(date.getTime())) return '';
  const day = date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  // "Nov 30" and "at 11:58 AM" each kept whole; the line may break between them.
  return `on ${day.replace(/\s/g, ' ')} ${`at ${time}`.replace(/\s/g, ' ')}`;
}
