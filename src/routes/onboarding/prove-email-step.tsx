import { useEffect, useRef, useState } from 'react';
import {
  changeUnprovenEmail,
  type EmailChange,
  type EmailProof,
  emailProofNow,
  sendEmailLink,
} from '@/lib/email-proof';
import { Field, PrimaryButton, Question, Sub } from '@/routes/onboarding/chrome';

/** How often the screen asks whether the link was opened. */
export const PROOF_POLL_MS = 4000;
const RESEND_WAIT = 60;

const CHANGE_REFUSED: Record<Exclude<EmailChange, 'sent' | 'unsent'>, string> = {
  bad: 'That does not look like an email address. Check it and try again.',
  same: 'That is the address the link went to. Type a different one.',
  blocked: 'That address cannot be used here.',
  taken: 'Another account already has that address. Type a different one.',
  failed: 'That did not go through. Try again in a minute.',
};

/**
 * The last screen of joining for somebody let in by an invite link at
 * another address or by an event's code (the owner, 2026-12-08: "instead of
 * the last screen being a code, have it be a blocking message in the app,
 * verify e-mail by clicking link in e-mail. With a resend e-mail button or
 * change e-mail button"). It goes on by itself once the link is tapped, on
 * any device: the link proves the address without a session
 * (20261208160000).
 *
 * Change email is offered here because these accounts were never let in by
 * their address (the owner chose that: an address that was itself the
 * invite is confirmed before the account is made). The new address must not
 * be blocked or another account's, and gets its own link.
 *
 * When the address's owner taps This was not me, the joiner is told so, and
 * only another address moves them on.
 */
export function ProveEmailStep({
  initial,
  onProved,
}: {
  initial: EmailProof;
  onProved: () => void;
}) {
  const [proof, setProof] = useState<EmailProof>(initial);
  const [secondsLeft, setSecondsLeft] = useState(RESEND_WAIT);
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(initial.declined);
  const [typed, setTyped] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const proved = useRef(onProved);
  proved.current = onProved;

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = window.setTimeout(() => {
      setSecondsLeft((left) => left - 1);
    }, 1000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [secondsLeft]);

  // Asks now and then, and on coming back to the app from the email.
  useEffect(() => {
    let live = true;
    const check = () => {
      void emailProofNow().then((now) => {
        if (!live || now === 'failed') return;
        if (now === null) {
          live = false;
          proved.current();
          return;
        }
        setProof((was) => {
          if (now.declined && !was.declined) setChanging(true);
          return now;
        });
      });
    };
    const timer = window.setInterval(check, PROOF_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', check);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', check);
    };
  }, []);

  async function resend() {
    setBusy(true);
    setError(null);
    setNotice(null);
    const sent = await sendEmailLink();
    setBusy(false);
    if (sent === 'sent') {
      setSecondsLeft(RESEND_WAIT);
      setNotice('Sent again.');
    } else {
      setError(
        sent === 'wait'
          ? 'An email went in the last minute. Wait, then try again.'
          : 'The email was not sent. Try again in a minute.',
      );
    }
  }

  async function change() {
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await changeUnprovenEmail(typed);
    setBusy(false);
    if (result === 'sent' || result === 'unsent') {
      setProof({ address: typed.trim().toLowerCase(), declined: false });
      setChanging(false);
      setTyped('');
      setSecondsLeft(RESEND_WAIT);
      if (result === 'unsent') setError('The email was not sent. Try Resend email in a minute.');
      return;
    }
    setError(CHANGE_REFUSED[result]);
  }

  return (
    <>
      <Question>Confirm your email</Question>
      {proof.declined ? (
        <p role="alert" className="mt-2.5 text-[0.8875rem] text-destructive leading-[1.52]">
          Whoever reads <b>{proof.address}</b> said this was not them. Check it for a typo, and type
          your own email.
        </p>
      ) : changing ? (
        <Sub>
          Wrong address? Type the right one. We email a new link, and the old one stops working.
        </Sub>
      ) : (
        <Sub>
          We emailed a link to <b className="text-ink">{proof.address}</b>. Tap its confirm button,
          on any device, to finish joining. This screen moves on once you confirm. Look in spam if
          it does not arrive in a minute.
        </Sub>
      )}
      {changing ? (
        <form
          className="mt-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy && typed.trim()) void change();
          }}
        >
          <label htmlFor="prove-new-email" className="block font-bold text-[0.8125rem] text-ink">
            Your email
          </label>
          <Field
            id="prove-new-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            placeholder="you@example.com"
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
            }}
          />
          <div className="mt-4">
            <PrimaryButton disabled={busy || !typed.trim()}>
              {busy ? 'Sending…' : 'Email me a link'}
            </PrimaryButton>
          </div>
          {proof.declined ? null : (
            <button
              type="button"
              onClick={() => {
                setChanging(false);
                setError(null);
              }}
              className="mt-1 flex min-h-[44px] w-full items-center justify-center font-bold text-[0.875rem] text-emphasis"
            >
              Keep {proof.address}
            </button>
          )}
        </form>
      ) : (
        <>
          <button
            type="button"
            disabled={busy || secondsLeft > 0}
            onClick={() => {
              void resend();
            }}
            className="mt-6 flex min-h-[48px] w-full items-center justify-center rounded-[13px] border-[1.6px] border-emphasis font-bold font-head text-[0.9375rem] text-emphasis disabled:opacity-50"
          >
            {busy
              ? 'Sending…'
              : secondsLeft > 0
                ? `Resend email in ${secondsLeft}s`
                : 'Resend email'}
          </button>
          <button
            type="button"
            onClick={() => {
              setChanging(true);
              setError(null);
              setNotice(null);
            }}
            className="mt-1 flex min-h-[44px] w-full items-center justify-center font-bold text-[0.875rem] text-emphasis"
          >
            Change email
          </button>
        </>
      )}
      {notice ? (
        <p role="status" className="mt-3 text-[0.84375rem] text-ink2">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-3 text-[0.8125rem] text-destructive">
          {error}
        </p>
      ) : null}
    </>
  );
}
