import { useId, useState } from 'react';
import { changeEmail } from '@/lib/account-email';
import { useAnnounce } from '@/lib/announce';
import { looksLikeEmail } from '@/lib/auth-email';
import { describeThrown } from '@/lib/describe-error';
import {
  CARD_BUTTON,
  CardError,
  FIELD,
  FIELD_LABEL,
  PRIMARY_BUTTON,
} from '@/routes/me/sign-in-card';

/**
 * An address for an account that has none confirmed. No password with it
 * (the owner, 2026-12-07: "We should use codes for both e-mail and phone, so
 * no need for passwords"): it signs in by a code emailed there.
 *
 * Used by the banner at the top of Me and by the email card, so there is one
 * form. `googleAddress` adds the one-tap choice for an account that already
 * has Google linked: linking Google does not fill in the account's email, and
 * typing an address that is already in front of them is a chance to mistype it.
 * Either way the address is not theirs until the emailed code is typed
 * (or its link opened).
 */
export function AddEmailForm({
  googleAddress,
  onSent,
}: {
  googleAddress: string | null;
  /** The code has gone; the caller reads the account again. */
  onSent: () => void;
}) {
  const announce = useAnnounce();
  const emailId = useId();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const emailOk = looksLikeEmail(email);
  const ready = emailOk;

  async function run(work: () => ReturnType<typeof changeEmail>, sentence: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await work();
      if (result.ok) {
        announce(sentence);
        onSent();
      } else setError(result.error);
    } catch (e: unknown) {
      setError(describeThrown(e, 'The address was not added. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      {googleAddress ? (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void run(() => changeEmail(googleAddress), `We emailed a code to ${googleAddress}.`);
            }}
            className={PRIMARY_BUTTON}
          >
            {busy ? 'One moment…' : `Use my Google address (${googleAddress})`}
          </button>
          <p className="mt-3 text-[0.8125rem] text-ink2 leading-[1.45]">
            Or use a different address:
          </p>
        </>
      ) : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (busy || !ready) return;
          void run(() => changeEmail(email), `We emailed a code to ${email.trim()}.`);
        }}
      >
        <label htmlFor={emailId} className={FIELD_LABEL}>
          Email
        </label>
        <input
          id={emailId}
          type="email"
          inputMode="email"
          autoComplete="email"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
          className={FIELD}
        />
        <p className="mt-1 text-[0.78125rem] text-grey">We email you a code to confirm it.</p>
        <button
          type="submit"
          disabled={busy || !ready}
          className={googleAddress ? CARD_BUTTON : PRIMARY_BUTTON}
        >
          {busy ? 'One moment…' : 'Add email'}
        </button>
      </form>
      {error ? <CardError>{error}</CardError> : null}
    </div>
  );
}
