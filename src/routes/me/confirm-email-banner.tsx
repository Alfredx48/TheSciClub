import { useEffect, useId, useState } from 'react';
import { ProofCode } from '@/components/email-verification';
import { useAnnounce } from '@/lib/announce';
import { recheckUnprovenEmail, sendEmailLink, useUnprovenEmail } from '@/lib/email-proof';
import { useEmailWait, waitLabel } from '@/lib/email-wait';

/**
 * "Confirm your email", above Me's tabs (the owner, 2026-11-04), for somebody
 * who joined with an address nothing proved yet. A link since 2026-12-08
 * (the owner: "With e-mails let's use links"), with This was not me in the
 * email for the address's owner (20261208160000). Gone once it is confirmed:
 * asked again when the app comes back from the email.
 */
export function ConfirmEmailBanner() {
  const address = useUnprovenEmail();
  const announce = useAnnounce();
  const id = useId();
  const wait = useEmailWait('proof', address ?? '');
  const sent = !!wait.at;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!sent) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') recheckUnprovenEmail();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [sent]);

  if (!address) return null;

  async function send() {
    setBusy(true);
    setMessage(null);
    const result = await sendEmailLink();
    setBusy(false);
    if (result === 'sent') {
      wait.sent();
      announce(`We emailed a code and a link to ${address ?? 'your address'}.`);
    } else if (result === 'wait') {
      wait.sent();
      setMessage(
        'An email went in the last minute, or this address said no to more. Wait a minute, or ask the club for help.',
      );
    } else {
      setMessage('The email was not sent. Try again in a minute.');
    }
  }

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="border-line border-b bg-gold-lt px-4 py-4 text-gold-ink"
    >
      <div className="mx-auto w-full max-w-[var(--events-measure)]">
        <h2 id={`${id}-heading`} className="font-extrabold font-head text-[1rem]">
          Confirm your email
        </h2>
        <p className="mt-1.5 text-[0.875rem] leading-[1.5]">
          {sent
            ? `We emailed a code and a link to ${address}. Enter the six-digit code below or tap the confirm button in the email. Look in spam if it does not arrive in a minute.`
            : `So the club knows ${address} is yours, we will send a code and a link.`}
        </p>
        {sent ? <ProofCode key={address} onDone={recheckUnprovenEmail} /> : null}
        <button
          type="button"
          disabled={busy || wait.seconds > 0}
          onClick={() => {
            void send();
          }}
          className={
            sent
              ? 'mt-3 min-h-[44px] rounded-[11px] border-[1.6px] border-emphasis px-4 font-bold font-head text-[0.875rem] text-emphasis disabled:opacity-50'
              : 'mt-3 min-h-[44px] rounded-[11px] bg-action px-4 font-bold font-head text-[0.875rem] text-white hover:bg-action-hi disabled:opacity-50'
          }
        >
          {busy
            ? 'One moment…'
            : wait.seconds
              ? waitLabel(wait.seconds)
              : sent
                ? 'Resend email'
                : 'Email me a link'}
        </button>
        {message ? (
          <p role="alert" className="mt-2.5 text-[0.8125rem] text-destructive leading-[1.45]">
            {message}
          </p>
        ) : null}
      </div>
    </section>
  );
}
