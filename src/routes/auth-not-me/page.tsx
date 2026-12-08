import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { declineEmailChange } from '@/lib/account-email';

/**
 * "This was not me", from the email that adds an address to an account or
 * changes it (the owner, 2026-12-08: "we need an option in case somebody is
 * trying to use someone elses e-mail"). One tap cancels the waiting address
 * (decline_email_change, 20261208140000): the account keeps the email it had,
 * or none, and the email's confirm button stops working.
 *
 * The tap is needed on purpose: some mail services open every link in an email
 * to check it, and that must not cancel anything.
 */
export default function AuthNotMePage() {
  const [hash] = useState(
    () => new URLSearchParams(window.location.search).get('token_hash')?.trim() ?? '',
  );
  const [state, setState] = useState<'ask' | 'busy' | 'done' | 'gone' | 'failed'>('ask');

  if (!/^[0-9a-f]{20,}$/i.test(hash)) {
    return (
      <Frame title="This link is not complete">
        Part of it may have been lost on the way. Open it again from the email.
      </Frame>
    );
  }

  if (state === 'done') {
    return (
      <Frame title="The address was not added">
        Thank you. This email stays off that account, and the confirm button in the email no longer
        works. You can close this page. If it was you after all, add the address again on Me.
      </Frame>
    );
  }

  if (state === 'gone') {
    return (
      <Frame title="Nothing is waiting">
        This link has been used, or the address was already confirmed or cancelled. If you think
        somebody is using your email, write to the club.
      </Frame>
    );
  }

  return (
    <Frame title="Was this not you?">
      Someone asked to add this email to a SCI Club account. If it was not you, tap below and it is
      not added.
      <p className="mt-2.5">
        If it was you, close this page and use Tap to confirm in the email instead.
      </p>
      <button
        type="button"
        disabled={state === 'busy'}
        onClick={() => {
          setState('busy');
          void declineEmailChange(hash).then((answer) => {
            setState(answer === 'declined' ? 'done' : answer === 'nothing' ? 'gone' : 'failed');
          });
        }}
        className="mt-6 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[13px] bg-gold font-bold font-head text-[0.9375rem] text-on-gold disabled:opacity-60"
      >
        {state === 'busy' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
        This was not me
      </button>
      {state === 'failed' ? (
        <p role="alert" className="mt-3 text-[0.8125rem] text-destructive">
          The connection dropped. Nothing was changed, so it can be tried again.
        </p>
      ) : null}
    </Frame>
  );
}

function Frame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex h-dvh w-full max-w-[480px] flex-col bg-canvas px-[18px] pt-12">
      <h1 className="font-extrabold font-display text-[1.5625rem] text-ink leading-tight tracking-[-0.01em]">
        {title}
      </h1>
      <div className="mt-2.5 text-[0.8875rem] text-ink2 leading-[1.52]">{children}</div>
    </main>
  );
}
