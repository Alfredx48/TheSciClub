import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { displayPhone, useOwnPhone } from '@/lib/event-phone';
import { formatPhoneInput } from '@/lib/phone';
import { SMS_CONSENT, smsNumber, useSmsConsent } from '@/lib/sms-consent';

/**
 * The form a member says yes to texts with: a mobile number and a box they
 * tick themselves. `preview` draws it on /text-messages for Twilio's
 * reviewers, who cannot sign in, exactly as members see it, doing nothing.
 */
export function SmsOptInForm({
  preview = false,
  busy = false,
  onSubmit,
  suggested = null,
}: {
  preview?: boolean;
  busy?: boolean;
  onSubmit?: (phone: string) => void;
  /** A number the account already has, to start the box; the box to tick stays empty. */
  suggested?: string | null;
}) {
  const id = useId();
  const [phone, setPhone] = useState(() => (suggested ? formatPhoneInput(suggested) : ''));
  const [agreed, setAgreed] = useState(false);
  const number = smsNumber(phone);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (!preview && number && agreed) onSubmit?.(number);
      }}
    >
      <label htmlFor={`${id}-phone`} className="block font-semibold text-[0.875rem] text-ink">
        Mobile number
      </label>
      <div className="mt-1 flex items-center gap-2">
        <span className="text-[0.9375rem] text-ink2">+1</span>
        <input
          id={`${id}-phone`}
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          placeholder="(408) 555-0112"
          value={phone}
          onChange={(e) => {
            setPhone(formatPhoneInput(e.target.value));
          }}
          className="min-h-[44px] w-full min-w-0 rounded-[11px] border border-line bg-canvas px-3 text-[1em] text-ink"
        />
      </div>
      <label className="mt-3 flex items-start gap-2.5">
        <input
          type="checkbox"
          checked={agreed}
          onChange={(e) => {
            setAgreed(e.target.checked);
          }}
          className="mt-1 h-5 w-5 flex-none accent-[var(--color-action)]"
        />
        <span className="text-[0.8125rem] text-ink2 leading-[1.5]">
          {SMS_CONSENT} See the{' '}
          <Link to="/terms#text-messages" className="font-semibold text-emphasis underline">
            Terms
          </Link>{' '}
          and{' '}
          <Link to="/privacy#text-messages" className="font-semibold text-emphasis underline">
            Privacy Policy
          </Link>
          .
        </span>
      </label>
      <button
        type="submit"
        disabled={!number || !agreed || busy}
        className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-[11px] border-[1.6px] border-emphasis font-bold font-head text-[0.875rem] text-emphasis transition-colors hover:bg-tint disabled:opacity-50"
      >
        {busy ? 'One moment…' : 'Text me'}
      </button>
    </form>
  );
}

/** On Me → Settings, its own card: off until the member asks. */
export function TextMessages({
  userId,
  signInPhone = null,
}: {
  userId: string;
  /** The number the account signs in with, if any. */
  signInPhone?: string | null;
}) {
  const { consent, busy, error, optIn, optOut } = useSmsConsent(userId);
  // The form starts with a number the account already has, the one it signs
  // in with or else the one for event hosts (the owner, 2026-11-30). Saying
  // yes is still the member's own tick.
  const { phone: forEvents } = useOwnPhone(userId);
  const suggested = signInPhone ?? forEvents ?? null;
  const [asking, setAsking] = useState(false);
  if (consent === undefined) return null;

  return (
    <section aria-labelledby="text-messages-heading" className="mt-6">
      <h2
        id="text-messages-heading"
        className="mb-2.5 font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]"
      >
        Text messages
      </h2>
      <div className="rounded-[17px] border border-line bg-paper p-3.5">
        <p aria-live="polite" className="text-[0.875rem] text-ink2 leading-[1.45]">
          {consent
            ? `On: texts go to ${displayPhone(consent.phone)}. Reply STOP to any text to stop them.`
            : 'Off. The club texts you only if you say yes here.'}
        </p>
        {consent ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void optOut();
            }}
            className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-[11px] border-[1.6px] border-emphasis font-bold font-head text-[0.875rem] text-emphasis transition-colors hover:bg-tint disabled:opacity-50"
          >
            {busy ? 'One moment…' : 'Stop texts'}
          </button>
        ) : asking ? (
          <div className="mt-3">
            <SmsOptInForm
              suggested={suggested}
              busy={busy}
              onSubmit={(phone) => {
                void optIn(phone).then((ok) => {
                  if (ok) setAsking(false);
                });
              }}
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setAsking(true);
            }}
            className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-[11px] border-[1.6px] border-emphasis font-bold font-head text-[0.875rem] text-emphasis transition-colors hover:bg-tint"
          >
            Get texts
          </button>
        )}
        {error ? (
          <p role="alert" className="mt-2 text-[0.8125rem] text-destructive leading-[1.45]">
            {error}
          </p>
        ) : null}
      </div>
    </section>
  );
}
