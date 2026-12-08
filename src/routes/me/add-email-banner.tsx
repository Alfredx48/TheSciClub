import { useId, useState } from 'react';
import {
  EMAIL_CODE_LENGTH,
  resendEmailChange,
  type SignInState,
  verifyEmailChangeCode,
} from '@/lib/account-email';
import { useAnnounce } from '@/lib/announce';
import { describeThrown } from '@/lib/describe-error';
import { AddEmailForm } from '@/routes/me/add-email-form';
import { FIELD, FIELD_LABEL, PRIMARY_BUTTON } from '@/routes/me/sign-in-card';

/**
 * Adding an email, for accounts that began with a phone number and have no
 * confirmed address: inside the Email card under Me -> Account, not a banner
 * over Me (the owner, 2026-12-08: "Let's only provide an option to add or
 * change. Password, under me->account, but no pop up like we have"). No
 * password with it: the address signs in by a code sent to it.
 *
 * A waiting address asks for the code emailed to it (the owner, 2026-12-08),
 * with the email offered again, until it is confirmed.
 * It shows nothing while the account is being read, and nothing for an
 * account that has an email.
 */
export function AddEmail({ state, reload }: { state: SignInState; reload: () => void }) {
  const announce = useAnnounce();
  const codeId = useId();
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (state.status !== 'ready' || state.details.email) return null;
  const { pendingEmail, googleAddress } = state.details;

  async function resend(address: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await resendEmailChange(address);
      if (result.ok) announce(`We emailed a new code to ${address}.`);
      else setError(result.error);
    } catch (e: unknown) {
      setError(describeThrown(e, 'The email was not sent. Try again in a minute.'));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(address: string, typed: string) {
    setChecking(true);
    setError(null);
    try {
      const result = await verifyEmailChangeCode(address, typed);
      if (result.ok) {
        announce(`${address} is added.`);
        setCode('');
        reload();
      } else setError(result.error);
    } catch (e: unknown) {
      setError(describeThrown(e, 'That code did not work. Try again.'));
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="text-ink2">
      {pendingEmail && !again ? (
        <>
          <p role="status" className="text-[0.875rem] leading-[1.45]">
            We emailed a {EMAIL_CODE_LENGTH}-digit code to {pendingEmail}. Type it below. Check your
            spam folder if it is not there in a minute.
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!checking && code.length === EMAIL_CODE_LENGTH) void confirm(pendingEmail, code);
            }}
          >
            <label htmlFor={codeId} className={FIELD_LABEL}>
              Code
            </label>
            <input
              id={codeId}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={EMAIL_CODE_LENGTH}
              placeholder="123456"
              value={code}
              onChange={(event) => {
                const next = event.target.value.replace(/\D/g, '').slice(0, EMAIL_CODE_LENGTH);
                setCode(next);
                if (next.length === EMAIL_CODE_LENGTH && !checking)
                  void confirm(pendingEmail, next);
              }}
              className={FIELD}
            />
            <button
              type="submit"
              disabled={checking || code.length !== EMAIL_CODE_LENGTH}
              className={PRIMARY_BUTTON}
            >
              {checking ? 'Checking…' : 'Confirm email'}
            </button>
          </form>
          <div className="mt-3 flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void resend(pendingEmail);
              }}
              className="min-h-[44px] rounded-[11px] border-[1.6px] border-emphasis px-4 font-bold font-head text-[0.875rem] text-emphasis hover:bg-tint disabled:opacity-50"
            >
              {busy ? 'One moment…' : 'Send a new code'}
            </button>
            <button
              type="button"
              onClick={() => {
                setAgain(true);
                setCode('');
                setError(null);
              }}
              className="min-h-[44px] px-2 font-bold font-head text-[0.875rem] text-emphasis underline"
            >
              Use a different address
            </button>
          </div>
          {error ? (
            <p role="alert" className="mt-2.5 text-[0.8125rem] text-destructive">
              {error}
            </p>
          ) : null}
        </>
      ) : (
        <>
          <p className="mb-3 text-[0.875rem] leading-[1.45]">
            This account has no email yet. Add one, and you can also sign in with a code sent to it.
          </p>
          <AddEmailForm
            googleAddress={googleAddress}
            onSent={() => {
              setAgain(false);
              reload();
            }}
          />
        </>
      )}
    </div>
  );
}
