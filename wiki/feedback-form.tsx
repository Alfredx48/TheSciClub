import { X } from 'lucide-react';
import { type SyntheticEvent, useEffect, useRef, useState } from 'react';
import { PRIVACY } from './privacy';

/**
 * Where the update form's answers go too: scripts/update-form.gs in the ablebodied-site repository,
 * whose src/components/Feedback.astro is this for ablebodied.org. Change both.
 */
const SAVES =
  'https://script.google.com/macros/s/AKfycbyiY526OKk4za0hsRONaZoML7Q_Z_l6UYx2gKFhDHZQum0uHqg6S2P4N24TmOBKNqULpQ/exec';
const FIELD =
  'mt-1 block w-full rounded-xl font-normal border border-ink2 bg-paper px-3.5 py-2.5 text-ink text-[1rem]';

async function send(form: FormData): Promise<void> {
  const said = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value.trim() : '';
  };
  // Without what follows the address: it can say what somebody searched for, or where they are.
  const page = location.origin + location.pathname;
  const response = await fetch(SAVES, {
    method: 'POST',
    body: JSON.stringify({
      about: 'Organization',
      kind: 'Feedback',
      id: 'FEEDBACK',
      name: `Feedback: ${page}`,
      changes: [{ field: 'Feedback', from: '', to: said('feedback') }],
      email: said('email'),
      wiki: page,
      browser: `${navigator.userAgent}, ${innerWidth} × ${innerHeight}`,
      trap: said('website'),
    }),
  });
  const answer = (await response.json()) as { ok?: boolean };
  if (!answer.ok) throw new Error('Not saved');
}

export default function FeedbackForm({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const thanks = useRef<HTMLHeadingElement>(null);
  const [state, setState] = useState<'open' | 'sending' | 'sent' | 'failed'>('open');
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (state === 'sent') thanks.current?.focus();
  }, [state]);
  const submit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    setState('sending');
    send(new FormData(event.currentTarget)).then(
      () => {
        setState('sent');
      },
      () => {
        setState('failed');
      },
    );
  };
  return (
    <dialog
      ref={dialog}
      aria-labelledby="feedback-title"
      onClose={onClose}
      className="m-auto w-[min(34rem,calc(100%-2rem))] rounded-3xl bg-paper p-6 text-ink backdrop:bg-black/50"
    >
      <div className="flex items-start justify-between gap-4">
        <h2
          id="feedback-title"
          ref={thanks}
          tabIndex={-1}
          className="font-bold font-display text-[1.5rem] leading-tight outline-none"
        >
          {state === 'sent' ? 'Thank you!' : 'Give feedback'}
        </h2>
        <button
          type="button"
          aria-label="Close"
          onClick={() => {
            dialog.current?.close();
          }}
          className="-mt-2 -mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-full hover:bg-tint"
        >
          <X aria-hidden="true" className="h-6 w-6" />
        </button>
      </div>
      {state === 'sent' ? (
        <p className="mt-2">We got your feedback.</p>
      ) : (
        <form onSubmit={submit} className="mt-3 grid gap-4">
          <label className="font-bold">
            What’s wrong, or what could be better?
            <textarea name="feedback" required rows={5} maxLength={5000} className={FIELD} />
          </label>
          <label className="font-bold">
            Your email (optional), if we may write back
            <input
              name="email"
              type="email"
              autoComplete="email"
              maxLength={254}
              className={FIELD}
            />
          </label>
          <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" hidden />
          <p className="text-[0.875rem] text-ink2">
            We also get this page’s address and your browser’s name and size.{' '}
            <a href={PRIVACY} className="text-emphasis underline underline-offset-4">
              Privacy policy
            </a>
          </p>
          {state === 'failed' && (
            <p role="alert" className="font-bold">
              That didn’t go through. Please try again, or{' '}
              <a
                href="mailto:info@ablebodied.org"
                className="text-emphasis underline underline-offset-4"
              >
                email us
              </a>
              .
            </p>
          )}
          <button
            type="submit"
            disabled={state === 'sending'}
            className="min-h-12 justify-self-start rounded-full bg-navy px-7 font-bold text-white disabled:opacity-60"
          >
            {state === 'sending' ? 'Sending…' : 'Send feedback'}
          </button>
        </form>
      )}
    </dialog>
  );
}
