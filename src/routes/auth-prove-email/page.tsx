import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { declineEmailProof, proveEmailByLink } from '@/lib/email-proof';

const ACCOUNT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[0-9a-f]{32,128}$/i;

type State = 'ask' | 'busy' | 'proved' | 'declined' | 'gone' | 'failed';

/**
 * Where the email that confirms a new member's address leads (the owner,
 * 2026-12-08; prove-email, 20261208160000). "Tap to confirm" asks for one
 * more tap and confirms it; "This was not me" (`answer=not-me`) asks for one
 * and ends the link: nothing more is emailed there for that account, and the
 * admins see it in Admin › Errors.
 *
 * Neither needs a session: the link is the proof, so it works on any device.
 * The tap is needed on purpose: some mail services open every link in an
 * email to check it, and that must decide nothing.
 */
export default function AuthProveEmailPage() {
  const [query] = useState(() => new URLSearchParams(window.location.search));
  const account = query.get('account')?.trim() ?? '';
  const token = query.get('token')?.trim() ?? '';
  const notMe = query.get('answer') === 'not-me';
  const [state, setState] = useState<State>('ask');

  if (!ACCOUNT.test(account) || !TOKEN.test(token)) {
    return (
      <Frame title="This link is not complete">
        Part of it may have been lost on the way. Open it again from the email.
      </Frame>
    );
  }

  if (state === 'proved') {
    return (
      <Frame title="Your email is confirmed">
        Thank you. Go back to the app: it moves on by itself.
      </Frame>
    );
  }

  if (state === 'declined') {
    return (
      <Frame title="We will not use this address">
        Thank you. No more emails go to this address for that account, and the confirm button in the
        email no longer works. The club&apos;s team has been told. You can close this page.
      </Frame>
    );
  }

  if (state === 'gone') {
    return notMe ? (
      <Frame title="Nothing is waiting">
        This link has been used, or the address was already confirmed or changed. If you think
        somebody is using your email, write to the club.
      </Frame>
    ) : (
      <Frame title="This link no longer works">
        It was used already, a newer one was sent, or its hour is up. In the app, tap Resend email
        for a new one.
      </Frame>
    );
  }

  const go = () => {
    setState('busy');
    if (notMe) {
      void declineEmailProof(account, token).then((answer) => {
        setState(answer === 'declined' ? 'declined' : answer === 'nothing' ? 'gone' : 'failed');
      });
    } else {
      void proveEmailByLink(account, token).then((answer) => {
        setState(answer === 'failed' ? 'failed' : answer === 'gone' ? 'gone' : 'proved');
      });
    }
  };

  return (
    <Frame title={notMe ? 'Was this not you?' : 'Confirm your email'}>
      {notMe ? (
        <>
          Somebody joined The SCI Club with this email. If it was not you, tap below: we will not
          use this address, and no more emails go to it.
          <p className="mt-2.5">
            If it was you, close this page and use Tap to confirm in the email instead.
          </p>
        </>
      ) : (
        <>Tap below to confirm this email is yours and finish joining The SCI Club.</>
      )}
      <button
        type="button"
        disabled={state === 'busy'}
        onClick={go}
        className="mt-6 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[13px] bg-gold font-bold font-head text-[0.9375rem] text-on-gold disabled:opacity-60"
      >
        {state === 'busy' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
        {notMe ? 'This was not me' : 'Confirm my email'}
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
