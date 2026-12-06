import { type ReactNode, useState } from 'react';
import { pendingRegistration } from '@/lib/event-audience';
import { requestClubInvite } from '@/lib/invite-requests';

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
 */

const FIELD =
  'mt-1.5 w-full rounded-[12px] border-[1.6px] border-line bg-paper px-3.5 py-3 text-[1rem] text-ink outline-none focus:border-emphasis';
const LABEL = 'mt-4 block font-bold text-[0.8125rem] text-ink';

export function InviteRequestPanel({
  initialName = '',
  initialEmail = '',
  phone = null,
  done = null,
}: {
  /** The name Google or Apple gave, or one typed already. */
  initialName?: string;
  /** The address they tried, on the blocked screen. */
  initialEmail?: string;
  /** The number they tried to join by, as it is shown: the request goes with it. */
  phone?: string | null;
  /** Under "Request sent": a way on, where there is one. */
  done?: ReactNode;
}) {
  const [name, setName] = useState(() => initialName || (pendingRegistration()?.name ?? ''));
  const [email, setEmail] = useState(() => initialEmail || (pendingRegistration()?.email ?? ''));
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim());
  const ready =
    name.trim() !== '' &&
    (emailOk || (phone !== null && email.trim() === '')) &&
    note.trim() !== '';

  async function submit() {
    if (!ready || sending) return;
    setSending(true);
    setError(null);
    const result = await requestClubInvite({ name, email, note, ...(phone ? { phone } : {}) });
    setSending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setSent(true);
  }

  if (sent) {
    return (
      <div role="status" className="mt-4 rounded-[14px] border border-line bg-paper p-4">
        <p className="font-extrabold font-head text-[0.9375rem] text-ink">Request sent</p>
        <p className="mt-1.5 text-[0.875rem] text-ink2 leading-[1.5]">
          {phone ? (
            <>
              We don’t text you when you’re invited, so check back in a few days: sign in with a
              text code to <b className="text-ink">{phone}</b>. If it’s on the list, you’re in.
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
      <label htmlFor="request-email" className={LABEL}>
        {phone ? (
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
        maxLength={254}
        value={email}
        onChange={(e) => {
          setEmail(e.target.value);
        }}
        className={FIELD}
      />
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
        The SCI Club sees your name, {phone ? 'number, email' : 'email'} and answer, only to decide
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
