import { Check, Mail, MessageSquare } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { BackLink } from '@/components/back-link';
import { MentorField } from '@/components/invite-list';
import { OrganizationCombobox } from '@/components/organization-combobox';
import { useAccount } from '@/lib/account';
import { looksLikeEmail } from '@/lib/auth-email';
import { describeThrown } from '@/lib/describe-error';
import { useInvitePermissions } from '@/lib/invite-permissions';
import {
  answerInviteRequest,
  fetchMyInviteRequests,
  inviteFromRequest,
  markRequestTexted,
  type ReceivedInviteRequest,
} from '@/lib/invite-requests';
import { useMemberOrganizations } from '@/lib/organization-members';
import { useMyOrganizations } from '@/lib/organization-representatives';
import { useOrganizations } from '@/lib/organizations';
import { formatPhoneInput, isCompletePhone } from '@/lib/phone';
import { addedButNotSent, sendInvite } from '@/lib/send-invite';
import { copyLink } from '@/lib/share-link';
import { createTextInvite, textInviteToken, textInviteUrl } from '@/lib/text-invites';
import { InviteSheet } from '@/routes/admin/invite-sheet';
import {
  canWithdraw,
  createMyInvite,
  fetchMyInvites,
  findListedInvite,
  inviteState,
  type ListedInvite,
  MENTOR_ALLOWANCE,
  type MentorInvite,
  resendMyInvite,
  slotsLeft,
  withdrawMyInvite,
} from '@/routes/invites/mentor-invites';

/**
 * A mentor's invites.
 *
 * A mentor invites by email address. The club emails them a link; whoever
 * opens it while signed in takes the invite, whatever address they signed up
 * with.
 *
 * Nothing here decides who may invite. `create_my_invite` and the mentor
 * policies do, and supabase/tests/mentor-invites.sql runs them as a real
 * mentor session. What this screen owes a member is that the database's
 * answer arrives as a sentence rather than as a constraint name.
 *
 * An org admin also sees the requests people sent from /request-invite
 * (20261029030000) above the form: Send invite is the same invite as the form
 * makes, then the request is marked answered; Dismiss only marks it.
 */

/** Formatted the way the club writes numbers back to people: +1 (408) 555-0112. */
function displayPhone(e164: string): string {
  const d = e164.length === 11 && e164.startsWith('1') ? e164.slice(1) : e164;
  if (d.length !== 10) return e164;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

/**
 * The text an administrator sends from their own phone (the owner,
 * 2026-12-06): the club texts nobody until its texts are approved, so the
 * invitation comes from them, in their words. Its link opens Join with the
 * number filled in and no code to wait for (20261206120000). `asked`: they
 * asked for an invite, so it says that, and is not mistaken for spam. Plain
 * quotes and dashes, so it stays one text part as SMS.
 */
export function textInviteBody(
  name: string | null,
  from: string | null,
  token: string,
  asked: boolean,
): string {
  const first = name?.trim().split(/\s+/)[0] ?? '';
  const me = from?.trim().split(/\s+/)[0] ?? '';
  const hi = `Hi${first ? ` ${first}` : ''}`;
  const opening = me
    ? asked
      ? `${hi}, it's ${me} from The SCI Club. You asked for an invite - here it is`
      : `${hi}, it's ${me}. I've invited you to The SCI Club`
    : asked
      ? `${hi}, you asked for an invite to The SCI Club - here it is`
      : `${hi}, you're invited to The SCI Club`;
  return `${opening}: ${textInviteUrl(token)}`;
}

/** "?&body=" is the spelling iPhone and Android both read; the body is percent-encoded. */
export function textInviteLink(phone: string, body: string): string {
  const digits = phone.replace(/\D/g, '');
  const number = digits.length === 10 ? `1${digits}` : digits;
  return `sms:+${number}?&body=${encodeURIComponent(body)}`;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? name;
}

const TEXTED_AT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

/** The token for a pending invite's texted link (20261206120000), asked for once. */
function useTextToken(inviteId: string | null): string | null {
  const [token, setToken] = useState<string | null>(null);
  useEffect(() => {
    if (!inviteId) return;
    let live = true;
    void textInviteToken(inviteId).then((result) => {
      if (live && result.ok) setToken(result.value);
    });
    return () => {
      live = false;
    };
  }, [inviteId]);
  return token;
}

/**
 * "Text them the invitation" from the administrator's own phone, and "Copy
 * it" for a computer with no Messages app. Waiting while the link is made.
 */
function TextButtons({
  phone,
  name,
  words,
  onSent,
  onCopied,
}: {
  phone: string;
  name: string | null;
  words: string | null;
  onSent: () => void;
  /** Whether the clipboard took it, and the words, to show when it did not. */
  onCopied: (copied: boolean, words: string) => void;
}) {
  const who = name?.trim() ? firstName(name) : 'them';
  const sendClass =
    'flex min-h-[40px] flex-1 items-center justify-center rounded-full bg-action px-3.5 font-bold font-head text-[0.8125rem] text-white';
  return (
    <span className="mt-2.5 flex gap-2">
      {words ? (
        <a href={textInviteLink(phone, words)} onClick={onSent} className={sendClass}>
          Text {who} the invitation
        </a>
      ) : (
        <span aria-disabled="true" className={`${sendClass} opacity-40`}>
          Text {who} the invitation
        </span>
      )}
      <button
        type="button"
        disabled={!words}
        onClick={() => {
          if (!words) return;
          // Marked only once it is copied: refused, it has not been sent.
          void copyLink(words).then((copied) => {
            if (copied) onSent();
            onCopied(copied, words);
          });
        }}
        className="min-h-[40px] flex-none rounded-full bg-tint px-3.5 font-bold font-head text-[0.8125rem] text-ink2 disabled:opacity-40"
      >
        Copy it
      </button>
    </span>
  );
}

/**
 * On a request answered with a number, until they join: the invitation from
 * the administrator's own phone, or "Copy it" on a computer. Once anybody has
 * sent it, greyed for everybody, with who and when, so nobody texts it twice
 * (the owner, 2026-12-06; 20261206110000).
 */
function TextTheInvitation({
  request,
  phone,
  from,
  onSent,
  onCopied,
}: {
  request: ReceivedInviteRequest;
  phone: string;
  from: string | null;
  onSent: () => void;
  /** Whether the clipboard took it, and the words, to show when it did not. */
  onCopied: (copied: boolean, words: string) => void;
}) {
  const token = useTextToken(request.inviteId);
  const words = token ? textInviteBody(request.name, from, token, true) : null;
  if (request.textedAt) {
    // Said as sent, not texted: copying it counts too. The words stay to
    // hand, in case the first text did not go.
    return (
      <p className="mt-2.5 flex flex-wrap items-center gap-x-2 text-[0.8125rem] text-ink">
        <Check className="h-4 w-4 flex-none text-emphasis" aria-hidden="true" />
        <span className="font-bold">
          Invitation sent by {request.textedBy ?? 'an administrator'} ·{' '}
          {TEXTED_AT.format(new Date(request.textedAt))}
        </span>
        <button
          type="button"
          disabled={!words}
          onClick={() => {
            if (!words) return;
            void copyLink(words).then((copied) => {
              onCopied(copied, words);
            });
          }}
          className="min-h-[36px] font-bold text-emphasis underline underline-offset-2 disabled:opacity-40"
        >
          Copy it again
        </button>
      </p>
    );
  }
  return (
    <TextButtons
      phone={phone}
      name={request.name}
      words={words}
      onSent={onSent}
      onCopied={onCopied}
    />
  );
}

/** On a number in the invited list, still pending: the same invitation, to text again. */
function TextAgain({
  invite,
  from,
  onCopied,
}: {
  invite: MentorInvite;
  from: string | null;
  onCopied: (copied: boolean, words: string) => void;
}) {
  const token = useTextToken(invite.id);
  if (!invite.phone) return null;
  const words = token ? textInviteBody(invite.name ?? null, from, token, false) : null;
  return (
    <TextButtons
      phone={invite.phone}
      name={invite.name ?? null}
      words={words}
      onSent={() => undefined}
      onCopied={onCopied}
    />
  );
}

/** The choice of no organization, as against none chosen yet (''). */
const NO_ORGANIZATION = 'none';

export default function InvitesPage() {
  const account = useAccount();
  const userId = account.status === 'member' ? account.userId : null;
  const permissions = useInvitePermissions(userId);
  const [invites, setInvites] = useState<MentorInvite[]>([]);
  const [requests, setRequests] = useState<ReceivedInviteRequest[]>([]);
  const [email, setEmail] = useState('');
  // By email, or by a text from their own phone (the owner, 2026-12-06).
  const [by, setBy] = useState<'email' | 'text'>('email');
  const [textPhone, setTextPhone] = useState('');
  // Just added by text: the words to send, until something else is done.
  const [textReady, setTextReady] = useState<{
    phone: string;
    name: string;
    words: string;
  } | null>(null);
  const [note, setNote] = useState('');
  // Optional (the owner, 2026-11-15): "Hi Ana," and joining's name.
  const [name, setName] = useState('');
  // Quoted in the email (the owner, 2026-11-17).
  const [message, setMessage] = useState('');
  // Asked only of an org admin of several (the owner, 2026-10-30); of one, the
  // database knows which.
  const [organizationId, setOrganizationId] = useState('');
  const mine = useMyOrganizations(userId);
  const { byId, organizations } = useOrganizations();
  const isAdmin = account.status === 'member' && account.isAdmin;
  const memberOf = useMemberOrganizations(userId ?? undefined);
  // Every organization they belong to, not only those they run (the owner,
  // 2026-11-05; 20261105010000). Whoever joins on it joins it too, so one that
  // approves its members first is only for its org admins and administrators.
  const myOrganizations = [...new Set([...mine.ids, ...memberOf])]
    .map((id) => byId.get(id))
    .filter((organization) => organization !== undefined)
    .filter(
      (organization) => isAdmin || mine.ids.has(organization.id) || !organization.joinsNeedApproval,
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  // Optional for everybody (the owner, 2026-11-15: "make choosing an
  // organization optional ... If it is not selected, then the user is not
  // auto-associated with an organization"). It was required of an org admin
  // of several (2026-10-30). An administrator or org admin with only one is
  // given it ("If an admin has only one org then just assign it to that org").
  // The club's administrators choose from every organization (the owner,
  // 2026-11-25), so theirs is never assumed.
  const assigned =
    !isAdmin && mine.ids.size > 0 && myOrganizations.length === 1 ? myOrganizations[0] : undefined;
  const choosesOrganization = isAdmin || (!assigned && myOrganizations.length > 0);
  const everyOrganization = isAdmin
    ? [...organizations].sort((a, b) => a.name.localeCompare(b.name))
    : [];
  // The organization the invite is for, once known, and whether they may make
  // its mentors (the owner, 2026-11-19; 20261119200000).
  const inviteOrganization =
    assigned ??
    (organizationId !== '' && organizationId !== NO_ORGANIZATION
      ? byId.get(organizationId)
      : undefined);
  const mentorOrganization =
    inviteOrganization && (isAdmin || mine.ids.has(inviteOrganization.id))
      ? inviteOrganization
      : undefined;
  const [asMentor, setAsMentor] = useState(false);
  // A club administrator answering a request picks who the invite is for, from
  // the organizations they belong to (the owner, 2026-11-01).
  const [invitingFor, setInvitingFor] = useState<Record<string, string>>({});
  const organizationsFor = (request: ReceivedInviteRequest) =>
    [...new Set([request.organizationId, ...mine.ids, ...memberOf])]
      .map((id) => byId.get(id))
      .filter((organization) => organization !== undefined)
      .sort((a, b) => a.name.localeCompare(b.name));
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // An address already on the list, with the invite behind it when this
  // member may see it, so its link can be sent again (the owner, 2026-12-02).
  const [already, setAlready] = useState<{
    email: string;
    invite: ListedInvite | null;
    requestId: string | null;
  } | null>(null);

  const load = useCallback(async () => {
    const [result, asked] = await Promise.all([fetchMyInvites(), fetchMyInviteRequests()]);
    if (result.ok) setInvites(result.invites);
    else setError(result.error);
    // A failure here leaves the list empty: the invites are what this page is for.
    if (asked.ok) setRequests(asked.value);
    setLoading(false);
  }, []);

  useEffect(() => {
    if (account.status === 'member') void load();
  }, [account.status, load]);

  if (account.status === 'loading' || permissions.loading)
    return <div className="min-h-dvh bg-canvas" />;
  if (account.status !== 'member') return <Navigate to="/join" replace />;
  // Not the permission check — the insert policy refuses a peer either way.
  // This is so somebody who follows a stale link sees the club rather than a
  // form that would fail on submit.
  if (permissions.error)
    return (
      <div className="p-4">
        <BackLink to="/me" label="Me" />
        <p role="alert" className="mt-3 text-destructive">
          {permissions.error}
        </p>
        <button
          type="button"
          onClick={permissions.reload}
          className="min-h-[44px] text-emphasis underline"
        >
          Retry invite permissions
        </button>
      </div>
    );
  if (!permissions.canInvite) return <Navigate to="/me" replace />;

  const left = permissions.unlimited ? Infinity : slotsLeft(invites);
  // Chosen, never left blank (the owner, 2026-11-15: "better to have an
  // explicit no org selection. To prevent people from being lazy").
  const from = account.displayName;
  const ready =
    (by === 'text' ? isCompletePhone(textPhone) : looksLikeEmail(email)) &&
    left > 0 &&
    userId !== null &&
    (!choosesOrganization || organizationId !== '');

  /**
   * Deliberately not async: these are handed to onClick, which expects void,
   * and an async handler's rejection there goes unhandled — so a dropped
   * connection would leave a row spinning with no error shown.
   */
  function act(
    id: string,
    run: () => Promise<{ ok: boolean; error?: string }>,
    keepAlready = false,
  ) {
    setBusyId(id);
    setNotice(null);
    if (!keepAlready) setAlready(null);
    run()
      .then(async (result) => {
        if (!result.ok) {
          setError(result.error ?? 'That did not work.');
          return;
        }
        setError(null);
        await load();
      })
      .catch((e: unknown) => {
        setError(describeThrown(e, 'That did not work.'));
      })
      .finally(() => {
        setBusyId(null);
      });
  }

  /** In place of "already on the club's list": what is there, and Resend. */
  async function offerResend(email: string, requestId: string | null) {
    const invite = await findListedInvite(email, isAdmin);
    setAlready({ email, invite, requestId });
    return { ok: true };
  }

  function resendExisting() {
    if (!already?.invite) return;
    const { email, invite, requestId } = already;
    act(
      invite.id,
      async () => {
        const sent = await resendMyInvite(invite.id);
        if (!sent.ok) return sent;
        if (requestId) {
          const answered = await answerInviteRequest(requestId, 'invited');
          if (!answered.ok) return answered;
        }
        if (email === emailTyped()) {
          setEmail('');
          setName('');
          setNote('');
          setMessage('');
        }
        setAlready(null);
        setNotice(`A new link is on its way to ${email}. The old link no longer works.`);
        return sent;
      },
      true,
    );
  }

  function emailTyped() {
    return email.trim().toLowerCase();
  }

  function add() {
    if (!userId) return;
    setTextReady(null);
    const address = email.trim();
    const mentorFor = asMentor && mentorOrganization ? mentorOrganization.name : null;
    act('new', async () => {
      const result = await createMyInvite({
        email: address,
        note: note.trim() || null,
        ...(name.trim() ? { name } : {}),
        ...(message.trim() ? { message } : {}),
        ...(permissions.unlimited ? { unlimited: true } : {}),
        ...(mentorFor ? { asMentor: true } : {}),
        ...(assigned
          ? { organizationId: assigned.id }
          : organizationId === NO_ORGANIZATION
            ? // Chosen: none, just the club (20261115160000).
              { noOrganization: true }
            : organizationId !== ''
              ? { organizationId }
              : {}),
      });
      if (result.duplicate) return offerResend(address, null);
      if (result.ok) {
        setEmail('');
        setName('');
        setAsMentor(false);
        setNote('');
        setMessage('');
        setOrganizationId('');
        // On the list, but the email did not go: say so, and the row has Resend.
        setNotice(
          result.sendError ??
            `The link is on its way to ${address}${mentorFor ? `, as a mentor for ${mentorFor}` : ''}.`,
        );
      }
      return result;
    });
  }

  /**
   * By text (20261206120000): the number on the list, then the words to text
   * it from their own phone, with the link that fills it in.
   */
  function addByText() {
    if (!userId) return;
    const phone = textPhone;
    const invitee = name.trim();
    setTextReady(null);
    act('new', async () => {
      const result = await createTextInvite({
        phone,
        name: invitee,
        note,
        organizationId: assigned
          ? assigned.id
          : organizationId !== '' && organizationId !== NO_ORGANIZATION
            ? organizationId
            : null,
      });
      if (!result.ok) return result;
      setTextPhone('');
      setName('');
      setNote('');
      setOrganizationId('');
      setTextReady({
        phone,
        name: invitee,
        words: textInviteBody(invitee || null, from, result.value.token, false),
      });
      return result;
    });
  }

  /**
   * Asked with a number (20261206100000): the invite is made out to the number
   * and any email in one go, then the email, if any, sends the link. Nothing
   * is texted; the request form told them to sign in by text again.
   */
  function sendRequestedByNumber(request: ReceivedInviteRequest, phone: string) {
    act(request.id, async () => {
      const made = await inviteFromRequest(
        request.id,
        invitingFor[request.id] ?? request.organizationId,
      );
      if (!made.ok && made.duplicate && request.email) {
        return offerResend(request.email, request.id);
      }
      if (!made.ok && made.duplicate) {
        return { ok: false, error: `${displayPhone(phone)} is already on the list.` };
      }
      if (!made.ok) return made;
      const onList = `${request.name}, ${displayPhone(phone)}, is on the invite list.`;
      if (!made.value.email) {
        setNotice(
          `${onList} The club can’t text invitations yet, so text ${firstName(request.name)} yourself with the button below.`,
        );
        return made;
      }
      const sent = await sendInvite(made.value.id);
      setNotice(
        sent.ok
          ? `${onList} The link is also on its way to ${made.value.email}.`
          : addedButNotSent(sent.error),
      );
      return { ok: true };
    });
  }

  /**
   * The first administrator to text or copy the invitation marks it; the
   * others then see it greyed, with who sent it (the owner, 2026-12-06).
   */
  function markTexted(request: ReceivedInviteRequest) {
    void markRequestTexted(request.id).then(async (result) => {
      if (result.ok && result.value) {
        setNotice(`${result.value} had already texted ${firstName(request.name)} the invitation.`);
      }
      await load();
    });
  }

  function sendRequested(request: ReceivedInviteRequest) {
    if (request.phone) {
      sendRequestedByNumber(request, request.phone);
      return;
    }
    const email = request.email ?? '';
    act(request.id, async () => {
      const result = await createMyInvite({
        email,
        note: `${request.name} (asked for an invite)`,
        name: request.name,
        ...(permissions.unlimited ? { unlimited: true } : {}),
        organizationId: invitingFor[request.id] ?? request.organizationId,
      });
      if (result.duplicate) return offerResend(email, request.id);
      if (!result.ok) return result;
      const answered = await answerInviteRequest(request.id, 'invited');
      setNotice(result.sendError ?? `The link is on its way to ${email}.`);
      return answered;
    });
  }

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <header className="flex-none border-line border-b bg-paper px-[18px] pt-[18px] pb-3">
        {/* The same measure as the content below. Left at the page edge, the
            title sat 460px to the left of the card it names on a desktop, and
            read as a heading for the empty space beside it. */}
        <div className="mx-auto w-full max-w-[560px]">
          <BackLink to="/me" label="Me" />
          <h1 className="mt-1 font-extrabold font-display text-[1.5625rem] text-ink tracking-[-0.01em]">
            Invite new members
          </h1>
          <p className="mt-1 text-[0.78125rem] text-grey">
            {permissions.unlimited
              ? 'You can invite people without a limit.'
              : left === 0
                ? `All ${MENTOR_ALLOWANCE} of your invites are in use.`
                : `${left} of your ${MENTOR_ALLOWANCE} invites ${left === 1 ? 'is' : 'are'} free.`}
          </p>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-3.5">
        <div className="mx-auto w-full max-w-[560px]">
          {error ? (
            <p
              role="alert"
              className="mb-3 rounded-[11px] border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[0.8125rem] text-destructive leading-[1.45]"
            >
              {error}
            </p>
          ) : null}

          {already ? (
            <AlreadyListed
              email={already.email}
              invite={already.invite}
              busy={busyId !== null}
              onResend={resendExisting}
              onDismissRequest={
                already.requestId
                  ? () => {
                      const id = already.requestId ?? '';
                      act(id, () => answerInviteRequest(id, 'dismissed'));
                    }
                  : null
              }
              onClose={() => {
                setAlready(null);
              }}
            />
          ) : null}

          {notice ? (
            <p
              role="status"
              className="mb-3 rounded-[11px] border border-line bg-paper px-3 py-2.5 text-[0.8125rem] text-ink leading-[1.45]"
            >
              {notice}
            </p>
          ) : null}

          {textReady ? (
            <div
              role="status"
              className="mb-3 rounded-[11px] border border-line bg-paper px-3 py-2.5 text-[0.8125rem] text-ink leading-[1.45]"
            >
              <p>
                {textReady.name ? `${textReady.name}, ${textReady.phone},` : textReady.phone} is on
                the invite list. Now text {textReady.name ? firstName(textReady.name) : 'them'} the
                invitation from your phone.
              </p>
              <TextButtons
                phone={textReady.phone}
                name={textReady.name || null}
                words={textReady.words}
                onSent={() => undefined}
                onCopied={(copied, words) => {
                  setNotice(
                    copied
                      ? `Copied. Paste it into a text to ${textReady.phone}.`
                      : `This browser would not copy it. Copy it from here: ${words}`,
                  );
                }}
              />
            </div>
          ) : null}

          {/* Asked, then added by number and waiting for the invitation to be
              texted and for them to join (20261206110000). */}
          {[
            {
              id: 'requests',
              heading: 'Asking for an invite',
              list: requests.filter((r) => r.status !== 'invited'),
            },
            {
              id: 'requests-added',
              heading: 'On the list, not joined yet',
              list: requests.filter((r) => r.status === 'invited'),
            },
          ].map((group) =>
            group.list.length > 0 ? (
              <section key={group.id} id={group.id} className="mb-5">
                <h2 className="mb-2.5 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]">
                  {group.heading}
                </h2>
                <ul className="overflow-hidden rounded-[14px] border border-line bg-paper">
                  {group.list.map((request) => (
                    <li key={request.id} className="border-line border-b p-3.5 last:border-b-0">
                      <span className="block font-extrabold font-head text-[0.9375rem] text-ink">
                        {request.name}
                      </span>
                      {request.phone ? (
                        <span className="mt-0.5 block text-[0.8125rem] text-ink2">
                          {displayPhone(request.phone)}
                        </span>
                      ) : null}
                      {request.email ? (
                        <span className="mt-0.5 block break-all text-[0.8125rem] text-ink2">
                          {request.email}
                        </span>
                      ) : null}
                      <span className="mt-0.5 block text-[0.75rem] text-grey">
                        {request.organizationName}
                        {request.status === 'invited'
                          ? ` · on the invite list${request.addedBy ? `, added by ${request.addedBy}` : ''}`
                          : request.asked
                            ? ` · asked ${request.asked}`
                            : ''}
                      </span>
                      {request.note ? (
                        <p className="mt-1.5 whitespace-pre-line text-[0.8125rem] text-ink leading-[1.45]">
                          {request.note}
                        </p>
                      ) : null}
                      {request.status === 'invited' && request.phone ? (
                        <TextTheInvitation
                          request={request}
                          phone={request.phone}
                          from={from}
                          onSent={() => {
                            setNotice(null);
                            markTexted(request);
                          }}
                          onCopied={(copied, words) => {
                            setNotice(
                              copied
                                ? `Copied. Paste it into a text to ${displayPhone(request.phone ?? '')}.`
                                : `This browser would not copy it. Copy it from here: ${words}`,
                            );
                          }}
                        />
                      ) : null}
                      {request.status !== 'invited' && isAdmin ? (
                        <div className="mt-2.5">
                          <OrganizationCombobox
                            id={`request-organization-${request.id}`}
                            label="Inviting for"
                            labelClassName="block font-bold text-[0.75rem] text-ink"
                            yours={organizationsFor(request)}
                            others={everyOrganization}
                            value={invitingFor[request.id] ?? request.organizationId}
                            onChange={(id) => {
                              setInvitingFor((now) => ({ ...now, [request.id]: id }));
                            }}
                            className="mt-1.5 w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 text-[0.9375rem] text-ink outline-none focus:border-emphasis"
                          />
                        </div>
                      ) : null}
                      {request.status !== 'invited' ? (
                        <div className="mt-2.5 flex gap-2">
                          <button
                            type="button"
                            disabled={busyId !== null || left === 0}
                            onClick={() => {
                              sendRequested(request);
                            }}
                            className="min-h-[40px] flex-1 rounded-full bg-action px-3.5 font-bold font-head text-[0.8125rem] text-white disabled:opacity-40"
                          >
                            {busyId === request.id
                              ? 'Sending…'
                              : request.phone && !request.email
                                ? 'Add to the list'
                                : 'Send invite'}
                          </button>
                          <button
                            type="button"
                            disabled={busyId !== null}
                            onClick={() => {
                              act(request.id, () => answerInviteRequest(request.id, 'dismissed'));
                            }}
                            className="min-h-[40px] flex-none rounded-full bg-tint px-3.5 font-bold font-head text-[0.8125rem] text-ink2 disabled:opacity-40"
                          >
                            Dismiss
                          </button>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null,
          )}

          {/* Stated before the form, not after a refusal. */}
          <div className="rounded-[14px] border border-line bg-paper p-3.5">
            {/* By email, or by text from their own phone (the owner, 2026-12-06). */}
            <div className="mb-3 flex rounded-full bg-tint p-1">
              {(['email', 'text'] as const).map((way) => (
                <button
                  key={way}
                  type="button"
                  aria-pressed={by === way}
                  onClick={() => {
                    setBy(way);
                  }}
                  className={`min-h-[36px] flex-1 rounded-full font-bold font-head text-[0.8125rem] ${
                    by === way ? 'bg-paper text-ink shadow-sm' : 'text-ink2'
                  }`}
                >
                  {way === 'email' ? 'By email' : 'By text'}
                </button>
              ))}
            </div>
            <div className="flex items-start gap-2.5">
              <span className="grid h-[34px] w-[34px] flex-none place-items-center rounded-[11px] bg-tint text-emphasis">
                {by === 'text' ? (
                  <MessageSquare className="h-4 w-4" />
                ) : (
                  <Mail className="h-4 w-4" />
                )}
              </span>
              <p className="min-w-0 flex-1 text-[0.78125rem] text-ink2 leading-[1.45]">
                {by === 'text'
                  ? 'You text them the invitation from your phone. Its link opens Join with their number filled in, with no code to wait for.'
                  : 'The club emails them a link to join. You may want to tell them to look for it, and in their spam folder. Anyone who opens the link while signed in takes the invite.'}
              </p>
            </div>

            {/* Above the fields, not under the button. Below it, a mentor
                with nothing left met a dead form first and the reason for it
                last. */}
            {left === 0 ? (
              <p className="mt-3 rounded-r-[9px] border-gold border-l-[3px] bg-gold-lt px-3 py-2 text-[0.78125rem] text-gold-ink leading-[1.45]">
                Withdraw one below to free a slot. An invite somebody has already used stays spent
                until they leave the club.
              </p>
            ) : null}

            {assigned ? (
              <p className="mt-3 text-[0.78125rem] text-ink2 leading-[1.45]">
                They join <b className="font-bold text-ink">{assigned.name}</b> with this invite.
              </p>
            ) : null}

            {choosesOrganization ? (
              <div className="mt-3">
                <OrganizationCombobox
                  id="mentor-invite-organization"
                  label="Inviting for"
                  labelClassName="block font-bold text-[0.75rem] text-ink"
                  yours={myOrganizations}
                  others={everyOrganization}
                  value={organizationId}
                  onChange={setOrganizationId}
                  none="No organization, just the club"
                  noneValue={NO_ORGANIZATION}
                  placeholder="Choose an organization"
                  disabled={left === 0}
                  className="mt-1.5 w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 text-[0.9375rem] outline-none focus:border-emphasis disabled:opacity-40"
                />
              </div>
            ) : null}

            {mentorOrganization && by === 'email' ? (
              <MentorField
                id="mentor-invite"
                organization={mentorOrganization.name}
                checked={asMentor}
                onChange={setAsMentor}
              />
            ) : null}

            {by === 'text' ? (
              <div className="mt-3">
                <label
                  htmlFor="mentor-invite-phone"
                  className="block font-bold text-[0.75rem] text-ink"
                >
                  Mobile number
                </label>
                <input
                  id="mentor-invite-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  placeholder="(408) 555-0112"
                  value={textPhone}
                  disabled={left === 0}
                  onChange={(e) => {
                    setTextPhone(formatPhoneInput(e.target.value));
                  }}
                  className="mt-1.5 w-full rounded-[11px] border-[1.6px] border-line px-3 py-2 text-[0.9375rem] outline-none focus:border-emphasis disabled:opacity-40"
                />
              </div>
            ) : (
              <div className="mt-3">
                <label
                  htmlFor="mentor-invite-email"
                  className="block font-bold text-[0.75rem] text-ink"
                >
                  Email address
                </label>
                <input
                  id="mentor-invite-email"
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  autoCapitalize="none"
                  placeholder="name@example.com"
                  value={email}
                  disabled={left === 0}
                  onChange={(e) => {
                    setEmail(e.target.value);
                  }}
                  className="mt-1.5 w-full rounded-[11px] border-[1.6px] border-line px-3 py-2 text-[0.9375rem] outline-none focus:border-emphasis disabled:opacity-40"
                />
              </div>
            )}

            <div className="mt-2.5">
              <label
                htmlFor="mentor-invite-name"
                className="block font-bold text-[0.75rem] text-ink"
              >
                Their name (optional)
              </label>
              <input
                id="mentor-invite-name"
                autoComplete="off"
                autoCapitalize="words"
                maxLength={80}
                placeholder="Ana Lopez"
                value={name}
                disabled={left === 0}
                aria-describedby="mentor-invite-name-hint"
                onChange={(e) => {
                  setName(e.target.value);
                }}
                className="mt-1.5 w-full rounded-[11px] border-[1.6px] border-line px-3 py-2 text-[0.9375rem] outline-none focus:border-emphasis disabled:opacity-40"
              />
              <p
                id="mentor-invite-name-hint"
                className="mt-1 text-[0.75rem] text-grey leading-[1.4]"
              >
                {by === 'text'
                  ? 'Optional. The text says hi to them by it, and it is filled in when they join.'
                  : 'Optional. The email says hello to them by it, and it is filled in when they join.'}
              </p>
            </div>

            <div className="mt-2.5">
              <label
                htmlFor="mentor-invite-note"
                className="block font-bold text-[0.75rem] text-ink"
              >
                Who are they? (only you see this)
              </label>
              <input
                id="mentor-invite-note"
                placeholder="Met at rugby practice"
                value={note}
                disabled={left === 0}
                onChange={(e) => {
                  setNote(e.target.value);
                }}
                className="mt-1.5 w-full rounded-[11px] border-[1.6px] border-line px-3 py-2 text-[0.9375rem] outline-none focus:border-emphasis disabled:opacity-40"
              />
            </div>

            {by === 'email' ? (
              <div className="mt-2.5">
                <label
                  htmlFor="mentor-invite-message"
                  className="block font-bold text-[0.75rem] text-ink"
                >
                  Note in the email (optional)
                </label>
                <textarea
                  id="mentor-invite-message"
                  rows={3}
                  maxLength={1000}
                  value={message}
                  disabled={left === 0}
                  aria-describedby="mentor-invite-message-hint"
                  onChange={(e) => {
                    setMessage(e.target.value);
                  }}
                  className="mt-1.5 w-full rounded-[11px] border-[1.6px] border-line px-3 py-2 text-[0.9375rem] leading-[1.45] outline-none focus:border-emphasis disabled:opacity-40"
                />
                <p
                  id="mentor-invite-message-hint"
                  className="mt-1 text-[0.75rem] text-grey leading-[1.4]"
                >
                  Shown in the email as a note from you. Others may see their inbox, so leave out
                  anything private.
                </p>
              </div>
            ) : null}

            <button
              type="button"
              disabled={!ready || busyId !== null}
              onClick={by === 'text' ? addByText : add}
              className="mt-3 flex min-h-[48px] w-full items-center justify-center rounded-[11px] bg-action font-bold font-head text-[0.875rem] text-white disabled:opacity-40"
            >
              {busyId === 'new'
                ? 'Adding…'
                : by === 'text'
                  ? 'Add to the list'
                  : 'Add and send the link'}
            </button>
          </div>

          {/* Here rather than in Admin (the owner, 2026-11-18: "a little section
              with a button above the People you have invited section"). For
              administrators: inviteList is theirs (members-admin.ts). */}
          {isAdmin ? (
            <section aria-labelledby="invite-sheet-title" className="mt-5">
              <h2
                id="invite-sheet-title"
                className="mb-1 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]"
              >
                From a spreadsheet
              </h2>
              <p className="mb-2.5 text-[0.78125rem] text-grey leading-[1.4]">
                A Google Sheet link or rows pasted from any spreadsheet. Each person gets an email
                from you, with your message.
              </p>
              {sheetOpen ? (
                <div className="overflow-hidden rounded-[14px] border border-line bg-paper">
                  <InviteSheet
                    onCreated={() => {
                      void load();
                    }}
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSheetOpen(true);
                  }}
                  className="flex min-h-[44px] items-center justify-center rounded-[11px] border border-line bg-paper px-4 font-bold font-head text-[0.875rem] text-emphasis"
                >
                  Invite from a spreadsheet
                </button>
              )}
            </section>
          ) : null}

          <h2 className="mt-5 mb-2.5 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]">
            People you have invited
          </h2>

          {loading ? (
            <p className="py-8 text-center text-[0.875rem] text-grey">Loading your invites…</p>
          ) : invites.length === 0 ? (
            <p className="rounded-[14px] border border-line bg-paper px-3.5 py-6 text-center text-[0.875rem] text-grey leading-[1.5]">
              You have not invited anybody yet.
            </p>
          ) : (
            <ul className="overflow-hidden rounded-[14px] border border-line bg-paper">
              {invites.map((invite) => (
                <li key={invite.id} className="border-line border-b p-3.5 last:border-b-0">
                  {/* The buttons sit below, so a long address has the row's whole width. */}
                  <span className="block font-extrabold font-head text-[0.9375rem] text-ink [overflow-wrap:anywhere]">
                    {invite.email ?? (invite.phone ? displayPhone(invite.phone) : 'Unknown')}
                  </span>
                  <span className="mt-0.5 block text-[0.78125rem] text-grey leading-[1.45]">
                    {inviteState(invite)}
                    {invite.status === 'pending' && invite.email
                      ? invite.sentAt
                        ? ' · link sent'
                        : ' · link not sent yet'
                      : ''}
                    {invite.asMentor ? ' · as a mentor' : ''}
                    {invite.email === null ? ' · by number' : ''}
                    {invite.note ? ` · ${invite.note}` : ''}
                  </span>
                  {canWithdraw(invite) && invite.email === null && invite.phone ? (
                    <TextAgain
                      invite={invite}
                      from={from}
                      onCopied={(copied, words) => {
                        setNotice(
                          copied
                            ? `Copied. Paste it into a text to ${displayPhone(invite.phone ?? '')}.`
                            : `This browser would not copy it. Copy it from here: ${words}`,
                        );
                      }}
                    />
                  ) : null}
                  {canWithdraw(invite) ? (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {invite.email ? (
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => {
                            act(invite.id, () => resendMyInvite(invite.id));
                          }}
                          className="min-h-[40px] flex-none rounded-full bg-tint px-3.5 font-bold font-head text-[0.8125rem] text-emphasis disabled:opacity-40"
                        >
                          Resend link
                        </button>
                      ) : null}
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => {
                          act(invite.id, () => withdrawMyInvite(invite.id));
                        }}
                        className="min-h-[40px] flex-none rounded-full bg-destructive/10 px-3.5 font-bold font-head text-[0.8125rem] text-destructive disabled:opacity-40"
                      >
                        {busyId === invite.id ? 'Withdrawing…' : 'Withdraw'}
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** An address already on the list, said plainly, with its link to send again. */
function AlreadyListed({
  email,
  invite,
  busy,
  onResend,
  onDismissRequest,
  onClose,
}: {
  email: string;
  invite: ListedInvite | null;
  busy: boolean;
  onResend: () => void;
  /** Set when it came from a request, which joining already answers. */
  onDismissRequest: (() => void) | null;
  onClose: () => void;
}) {
  const from = invite?.invitedBy ? ` from ${invite.invitedBy}` : '';
  const sentence =
    invite === null
      ? `${email} already has an invite from somebody else. Ask them, or a club administrator, to send the link again.`
      : invite.status === 'consumed'
        ? `${email} has already joined the club${invite.joinedAs ? ` as ${invite.joinedAs}` : ''}.`
        : `${email} already has an invite${from}, made ${shortDate(invite.createdAt)}${
            invite.sentAt ? ` and last emailed ${shortDate(invite.sentAt)}` : ''
          }. They have not used it yet.`;
  const canResend = invite?.status === 'pending';
  return (
    <div
      role="status"
      className="mb-3 rounded-[11px] border border-gold/40 bg-gold-lt px-3 py-2.5 text-[0.8125rem] text-gold-ink leading-[1.45]"
    >
      <p className="[overflow-wrap:anywhere]">{sentence}</p>
      {canResend ? <p className="mt-1">Send them a new link? The old one stops working.</p> : null}
      <div className="mt-2.5 flex flex-wrap gap-2">
        {canResend ? (
          <button
            type="button"
            disabled={busy}
            onClick={onResend}
            className="min-h-[40px] rounded-full bg-action px-3.5 font-bold font-head text-[0.8125rem] text-white disabled:opacity-40"
          >
            {busy ? 'Sending…' : 'Resend their link'}
          </button>
        ) : null}
        {!canResend && onDismissRequest ? (
          <button
            type="button"
            disabled={busy}
            onClick={onDismissRequest}
            className="min-h-[40px] rounded-full bg-paper px-3.5 font-bold font-head text-[0.8125rem] text-ink2 disabled:opacity-40"
          >
            Dismiss the request
          </button>
        ) : null}
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          className="min-h-[40px] rounded-full bg-paper px-3.5 font-bold font-head text-[0.8125rem] text-ink2 disabled:opacity-40"
        >
          {canResend ? 'Not now' : 'OK'}
        </button>
      </div>
    </div>
  );
}
