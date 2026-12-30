import { type ReactNode, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CODE_LENGTH, sendEmailSignInCode, verifySignUpCode } from '@/lib/auth-email';
import { pendingRegistration } from '@/lib/event-audience';
import { requestClubInvite } from '@/lib/invite-requests';
import { formatPhoneInput, toE164 } from '@/lib/phone';
import { sendCodeIfMember, verifySignInCode } from '@/lib/phone-sign-in';
import { RESEND_WAIT, resendWaitLeft } from '@/routes/onboarding/sign-in-code-sent';
import { forgetMemberCode, keepMemberCode, keptMemberCode, type MemberCode } from './member-code';

/**
 * Asking for an invite: name, email, and how they heard about the club (the
 * owner, 2026-11-03: required), sent to one person at
 * The SCI Club (the owner, 2026-11-02: "get rid of all the different options
 * for now, just have the request sent to me"; 20261102050000). The list of
 * organizations and their org admins (20261029030000, InviteChoiceList) is
 * set aside, not gone.
 *
 * On /request-invite, and on the blocked screen with the refused address
 * filled in. Otherwise the name and email start from an event registration on
 * this device, if there is one (the owner, 2026-11-02).
 *
 * "Sent" is said the same whatever happens to the address afterwards, so it
 * never tells anybody whether an email is a member's, invited or blocked.
 *
 * Refused joining by a texted code, the request goes with that number and
 * the email is optional (the owner, 2026-12-06; 20261206100000). An invite
 * puts the number on the list; nothing is texted, so "Sent" says to sign in
 * by text again.
 *
 * On /request-invite a number can be given in place of the email, or with it
 * (the owner, 2026-12-07). An email or number that already belongs to a
 * member sends no request: a code goes to it, and typed here it logs them in
 * ("Just let them log in with the code sent to them"). Whether an address is
 * a member's is not kept secret (the owner, 2026-11-02 and 2026-12-07).
 * That code's screen stays through a reload, says when the code went, and
 * asking again opens it with nothing sent; Resend, after a minute, sends
 * another (2026-12-22, as Welcome back: member-code.ts).
 */

const FIELD =
  'mt-1.5 w-full rounded-[12px] border-[1.6px] border-line bg-paper px-3.5 py-3 text-[1rem] text-ink outline-none focus:border-emphasis';
const LABEL = 'mt-4 block font-bold text-[0.8125rem] text-ink';

export function InviteRequestPanel({
  initialName = '',
  initialEmail = '',
  initialPhone = '',
  initialNote = '',
  phone = null,
  askPhone = false,
  done = null,
}: {
  /** The name Google or Apple gave, or one typed already. */
  initialName?: string;
  /** The address they tried, on the blocked screen or at Welcome back. */
  initialEmail?: string;
  /** The number they tried at Welcome back, in the number box (askPhone). */
  initialPhone?: string;
  /** How they heard about the club, where the page they came from says it. */
  initialNote?: string;
  /** The number they tried to join by, as it is shown: the request goes with it. */
  phone?: string | null;
  /** A number box of their own, with the email or in its place: /request-invite. */
  askPhone?: boolean;
  /** Under "Request sent": a way on, where there is one. */
  done?: ReactNode;
}) {
  const [name, setName] = useState(() => initialName || (pendingRegistration()?.name ?? ''));
  const [email, setEmail] = useState(() => initialEmail || (pendingRegistration()?.email ?? ''));
  const [note, setNote] = useState(() => initialNote.slice(0, 500));
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [typedPhone, setTypedPhone] = useState(() => formatPhoneInput(initialPhone));
  // A member's email or number: the code went there. Back after a reload.
  const [member, setMemberState] = useState<MemberCode | null>(() => {
    const kept = keptMemberCode();
    return kept?.open ? kept : null;
  });
  const [resendLeft, setResendLeft] = useState(() => (member ? resendWaitLeft(member.at) : 0));
  const [code, setCode] = useState('');
  function setMember(code: MemberCode) {
    const next = { ...code, open: true };
    keepMemberCode(next);
    setMemberState(next);
    setResendLeft(resendWaitLeft(next.at));
  }
  useEffect(() => {
    if (!member || resendLeft <= 0) return;
    const tick = window.setTimeout(() => {
      setResendLeft(resendWaitLeft(member.at));
    }, 1000);
    return () => {
      window.clearTimeout(tick);
    };
  }, [member, resendLeft]);
  const navigate = useNavigate();

  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  const emailEmpty = email.trim() === '';
  const typedPhoneOk = askPhone && toE164(typedPhone) !== null;
  const typedPhoneEmpty = typedPhone.trim() === '';
  // The number the request goes with: the one refused, or the one typed.
  const number = phone ?? (typedPhoneOk ? typedPhone : null);
  const ready =
    name.trim() !== '' &&
    (askPhone
      ? (emailOk || emailEmpty) &&
        (typedPhoneOk || typedPhoneEmpty) &&
        !(emailEmpty && typedPhoneEmpty)
      : emailOk || (phone !== null && emailEmpty)) &&
    note.trim() !== '';

  /** A member's email or number gets a code, and no request goes. */
  async function codeIfMember(): Promise<boolean> {
    // Asked again for the code already sent: its screen, and nothing sent.
    const kept = keptMemberCode();
    if (kept?.by === 'email' && emailOk && sameEmail(kept.to, email)) {
      setMember(kept);
      return true;
    }
    if (kept?.by === 'phone' && typedPhoneOk && toE164(kept.to) === toE164(typedPhone)) {
      setMember(kept);
      return true;
    }
    if (emailOk) {
      const byEmail = await sendEmailSignInCode(email);
      if (byEmail.ok) {
        setMember({ by: 'email', to: email.trim(), at: Date.now(), open: true });
        return true;
      }
      // Auth sent this member's address one under a minute ago, from another
      // tab or Welcome back: that code is good. (A non-member's address is
      // refused before Auth is asked, so this is a member's.)
      if (byEmail.sentAlready !== undefined) {
        setMember({
          by: 'email',
          to: email.trim(),
          at: sentAgo(byEmail.sentAlready),
          open: true,
        });
        return true;
      }
    }
    if (typedPhoneOk) {
      const byNumber = await sendCodeIfMember(typedPhone);
      if (byNumber.ok && byNumber.member) {
        setMember({ by: 'phone', to: typedPhone, at: Date.now(), open: true });
        return true;
      }
    }
    return false;
  }

  /** Another code, once a minute has passed. */
  async function resend() {
    if (!member || sending || resendLeft > 0) return;
    setSending(true);
    setError(null);
    if (member.by === 'email') {
      const result = await sendEmailSignInCode(member.to);
      setSending(false);
      if (result.ok) setMember({ ...member, at: Date.now() });
      else if (result.sentAlready !== undefined)
        setMember({ ...member, at: sentAgo(result.sentAlready) });
      else setError(result.error);
      return;
    }
    const result = await sendCodeIfMember(member.to);
    setSending(false);
    if (result.ok && result.member) setMember({ ...member, at: Date.now() });
    else setError(result.ok ? 'The code was not sent. Try again in a minute.' : result.error);
  }

  /** Back to the form: another address, or a request after all. */
  function startOver() {
    // Kept, so the same address asked again opens this code rather than sending one.
    if (member) keepMemberCode({ ...member, open: false });
    setMemberState(null);
    setCode('');
    setError(null);
  }

  async function logIn(typed: string) {
    if (!member || sending) return;
    setSending(true);
    setError(null);
    const result =
      member.by === 'email'
        ? await verifySignUpCode(member.to, typed)
        : await verifySignInCode(member.to, typed);
    setSending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    forgetMemberCode();
    void navigate('/join', { replace: true });
  }

  async function submit() {
    if (!ready || sending) return;
    setSending(true);
    setError(null);
    if (await codeIfMember()) {
      setSending(false);
      return;
    }
    const result = await requestClubInvite({
      name,
      email,
      note,
      ...(number ? { phone: number } : {}),
    });
    setSending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSent(true);
  }

  if (member) {
    return (
      <div role="status" className="mt-4 rounded-[14px] border border-line bg-paper p-4">
        <p className="font-extrabold font-head text-[0.9375rem] text-ink">You’re already in</p>
        <p className="mt-1.5 text-[0.875rem] text-ink2 leading-[1.5]">
          <b className="break-all text-ink">{member.to}</b> belongs to a member of the club, so we{' '}
          {member.by === 'email' ? 'emailed' : 'texted'} it a code instead. Type it here to log in.
        </p>
        <p className="mt-3 text-[0.875rem] text-ink leading-[1.5]">
          {member.by === 'email' ? 'Email' : 'Text'} sent at{' '}
          <b>
            {new Date(member.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </b>
        </p>
        <label htmlFor="member-code" className={LABEL}>
          Code from the {member.by === 'email' ? 'email' : 'text'}
        </label>
        <input
          id="member-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={CODE_LENGTH}
          value={code}
          disabled={sending}
          onChange={(e) => {
            const next = e.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH);
            setCode(next);
            if (next.length === CODE_LENGTH) void logIn(next);
          }}
          className={`${FIELD} text-center font-bold text-[1.375rem] tracking-[0.4em]`}
        />
        {error ? (
          <p role="alert" className="mt-3 text-[0.8125rem] text-destructive">
            {error}
          </p>
        ) : null}
        <button
          type="button"
          disabled={sending || resendLeft > 0}
          onClick={() => {
            void resend();
          }}
          className="mt-4 flex min-h-[48px] w-full items-center justify-center rounded-[13px] border-[1.6px] border-emphasis font-bold font-head text-[0.9375rem] text-emphasis disabled:opacity-50"
        >
          {resendLabel(member.by, sending, resendLeft)}
        </button>
        <button
          type="button"
          onClick={startOver}
          className="mt-1 flex min-h-[44px] w-full items-center justify-center font-bold text-[0.875rem] text-emphasis"
        >
          {member.by === 'email' ? 'Use a different email' : 'Use a different number'}
        </button>
      </div>
    );
  }

  if (sent) {
    return (
      <div role="status" className="mt-4 rounded-[14px] border border-line bg-paper p-4">
        <p className="font-extrabold font-head text-[0.9375rem] text-ink">Request sent</p>
        <p className="mt-1.5 text-[0.875rem] text-ink2 leading-[1.5]">
          {number ? (
            <>
              We don’t text you when you’re invited, so check back in a few days: sign in with a
              text code to <b className="text-ink">{number}</b>. If it’s on the list, you’re in.
              {email.trim() ? (
                <>
                  {' '}
                  If you’re invited, we also email you at <b className="text-ink">{email.trim()}</b>
                  .
                </>
              ) : null}
            </>
          ) : (
            <>
              If you are invited, the invitation comes to <b className="text-ink">{email.trim()}</b>
              .
            </>
          )}
        </p>
        {done}
      </div>
    );
  }

  return (
    <form
      className="mt-2"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="text-[0.9375rem] text-ink2 leading-[1.5]">
        <b className="text-ink">Joining The SCI Club is by invitation only.</b>
      </p>
      <label htmlFor="request-name" className={LABEL}>
        Your name
      </label>
      <input
        id="request-name"
        autoComplete="name"
        maxLength={100}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
        className={FIELD}
      />
      {phone ? (
        <>
          <p className={LABEL}>Mobile number</p>
          <p className="mt-1.5 text-[1rem] text-ink">{phone}</p>
        </>
      ) : null}
      {/* The email above the number (the owner, 2026-12-16: "For requesting an
          invite, can we put email up top?"), as on Welcome back. */}
      <label htmlFor="request-email" className={LABEL}>
        {phone || typedPhoneOk ? (
          <>
            Email <span className="font-normal text-grey">(optional)</span>
          </>
        ) : (
          'Email'
        )}
      </label>
      <input
        id="request-email"
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        placeholder="you@example.com"
        maxLength={254}
        value={email}
        onChange={(e) => {
          setEmail(e.target.value);
        }}
        className={FIELD}
      />
      {askPhone && !phone ? (
        <>
          <label htmlFor="request-phone" className={LABEL}>
            Mobile number
            {emailOk ? <span className="font-normal text-grey"> (optional)</span> : null}
          </label>
          <input
            id="request-phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            placeholder="(408) 555-0112"
            value={typedPhone}
            onChange={(e) => {
              setTypedPhone(formatPhoneInput(e.target.value));
            }}
            className={FIELD}
          />
          {/* Either is enough (the owner, 2026-12-08: "when requesting an invite with a
              phone number the email is not required same visa bersa"). */}
          <p className="mt-1.5 text-[0.78125rem] text-grey">
            An email or a number is enough. Both is fine too.
          </p>
        </>
      ) : null}
      <label htmlFor="request-note" className={LABEL}>
        How did you hear about the club?
      </label>
      <textarea
        id="request-note"
        rows={3}
        maxLength={500}
        required
        value={note}
        onChange={(e) => {
          setNote(e.target.value);
        }}
        className={FIELD}
      />
      <p className="mt-2 text-[0.78125rem] text-grey leading-[1.45]">
        The SCI Club sees your name,{' '}
        {phone ? 'number, email' : askPhone ? 'email, number' : 'email'} and answer, only to decide
        whether to invite you.
      </p>
      {error ? (
        <p role="alert" className="mt-3 text-[0.8125rem] text-destructive">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={!ready || sending}
        className="mt-5 flex min-h-[48px] w-full items-center justify-center rounded-[13px] bg-gold font-bold font-head text-[0.9375rem] text-on-gold disabled:opacity-50"
      >
        {sending ? 'Sending…' : 'Send request'}
      </button>
    </form>
  );
}

function sameEmail(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** When the last code went, from Auth's "only request this after N seconds". */
function sentAgo(secondsLeft: number): number {
  return Date.now() - Math.max(0, RESEND_WAIT - secondsLeft) * 1000;
}

function resendLabel(by: 'email' | 'phone', sending: boolean, secondsLeft: number): string {
  const what = by === 'email' ? 'email' : 'code';
  if (sending) return 'Sending…';
  return secondsLeft > 0 ? `Resend ${what} in ${secondsLeft}s` : `Resend ${what}`;
}
