import { useEffect, useState } from 'react';
import { AddressCode } from '@/components/email-verification';
import { resendEmailChange, type SignInState } from '@/lib/account-email';
import { useAnnounce } from '@/lib/announce';
import { describeThrown } from '@/lib/describe-error';
import { waitLabel } from '@/lib/email-wait';
import { AddEmailForm } from '@/routes/me/add-email-form';

function remaining(sentAt: number) {
  return Math.max(0, Math.min(60, Math.ceil((sentAt + 60_000 - Date.now()) / 1000)));
}

function ResendButton({
  sentAt,
  busy,
  onClick,
}: {
  sentAt: number;
  busy: boolean;
  onClick: () => void;
}) {
  const [seconds, setSeconds] = useState(() => remaining(sentAt));
  const counting = seconds > 0;
  useEffect(() => {
    if (!counting) return;
    const tick = () => {
      setSeconds(remaining(sentAt));
    };
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [sentAt, counting]);

  return (
    <button
      type="button"
      disabled={busy || counting}
      onClick={onClick}
      className="min-h-[44px] rounded-[11px] border-[1.6px] border-emphasis px-4 font-bold font-head text-[0.875rem] text-emphasis hover:bg-tint disabled:border-line disabled:bg-transparent disabled:text-ink2 tabular-nums"
    >
      {busy ? 'One moment…' : seconds ? waitLabel(seconds) : 'Send the link again'}
    </button>
  );
}

/**
 * Adding an email, for accounts that began with a phone number and have no
 * confirmed address: inside the Email card under Me -> Account, not a banner
 * over Me (the owner, 2026-12-08: "Let's only provide an option to add or
 * change. Password, under me->account, but no pop up like we have"). No
 * password with it: the address signs in by a code sent to it.
 *
 * A waiting address shows with the link offered again until it is confirmed.
 * An existing address only shows the two-inbox verification for a change
 * already in progress. It has no address editor.
 */
export function AddEmail({ state, reload }: { state: SignInState; reload: () => void }) {
  const announce = useAnnounce();
  const [again, setAgain] = useState(false);
  const [resent, setResent] = useState<{ address: string; at: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (state.status !== 'ready') return null;
  const both = !!state.details.email;
  if (both && !state.details.pendingEmail) return null;
  const { pendingEmail, googleAddress } = state.details;

  const sentAt = Math.max(
    state.details.pendingEmailSentAt ?? 0,
    resent?.address === pendingEmail ? resent.at : 0,
  );

  async function resend(address: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await resendEmailChange(address);
      if (result.ok) {
        setResent({ address, at: Date.now() });
        announce(
          both
            ? 'We sent fresh codes to both addresses.'
            : `We sent a fresh code and link to ${address}.`,
        );
        reload();
      } else setError(result.error);
    } catch (e: unknown) {
      setError(describeThrown(e, 'The email was not sent. Try again in a minute.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="text-ink2">
      {pendingEmail && !again ? (
        <>
          {both ? null : (
            <p role="status" className="text-[0.875rem] leading-[1.45]">
              We sent an email to {pendingEmail}. Enter the six-digit code below or tap the confirm
              button in the email. Check your spam folder if it is not there in a minute.
            </p>
          )}
          <AddressCode
            both={both}
            key={`${pendingEmail}:${sentAt}`}
            pending={pendingEmail}
            reload={reload}
          />
          <div className="mt-3 flex flex-wrap gap-2.5">
            <ResendButton
              key={sentAt}
              sentAt={sentAt}
              busy={busy}
              onClick={() => {
                void resend(pendingEmail);
              }}
            />
            {both ? (
              <p className="text-sm">Resending resets both approvals.</p>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAgain(true);
                }}
                className="min-h-[44px] px-2 font-bold font-head text-[0.875rem] text-emphasis underline"
              >
                Use a different address
              </button>
            )}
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
            This account has no email yet. Add one, and you can also sign in with a link sent to it.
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
