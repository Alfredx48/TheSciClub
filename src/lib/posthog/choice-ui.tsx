import { Heart } from 'lucide-react';
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { useDialogFocus, useSheetOpen } from '@/lib/dialog-focus';
import {
  accountChoice,
  observeChoice,
  retryChoice,
  saveChoice,
  subscribeChoice,
} from './account-choice';
import { getTrialConsent, subscribeTrialConsent } from './consent';

export function useChoice() {
  useEffect(observeChoice, []);
  return useSyncExternalStore(subscribeChoice, accountChoice);
}

function LearnMore() {
  return (
    <a
      href="/privacy#analytics"
      target="_blank"
      rel="noopener noreferrer"
      className="font-bold text-emphasis underline underline-offset-2"
    >
      Learn more<span className="sr-only"> about analytics (opens in a new tab)</span>
    </a>
  );
}

function Details() {
  return (
    <>
      On this test site, PostHog helps us spot errors and see where you tap and scroll. A coded ID
      links visits across devices. We exclude message contents and health information.
    </>
  );
}

export function ChoiceError() {
  return (
    <p role="status" className="mt-2 text-sm text-ink2">
      Analytics is off here. We couldn’t confirm your account choice.{' '}
      <button type="button" onClick={retryChoice} className="font-bold text-emphasis underline">
        Check again
      </button>
    </p>
  );
}

export type SignupChoiceRef = RefObject<(() => void) | null>;

export function SignupChoice({ submit }: { submit: SignupChoiceRef }) {
  const pref = useChoice();
  const consent = useSyncExternalStore(subscribeTrialConsent, getTrialConsent);
  const input = useRef<HTMLInputElement>(null);
  const visible = !consent.privacySignal && pref.status === 'ready' && pref.choice === 'unset';
  useLayoutEffect(() => {
    if (!visible) return;
    submit.current = () => {
      saveChoice(input.current?.checked ? 'granted' : 'declined', pref);
    };
    return () => {
      submit.current = null;
    };
  }, [submit, visible, pref]);
  if (!visible) return null;
  return (
    <div data-trial-no-capture="" className="mt-4 rounded-[14px] border border-line bg-paper p-4">
      <label className="flex cursor-pointer items-start gap-3">
        <input ref={input} type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-action" />
        <span>
          <span className="font-head text-[0.9375rem] font-extrabold text-ink">
            Help improve The SCI Club{' '}
            <span className="text-[0.8125rem] font-medium text-ink2">(optional)</span>
          </span>
          <span className="mt-1 block text-[0.875rem] leading-[1.45] text-ink2">
            <Details />
          </span>
        </span>
      </label>
      <div className="mt-1 pl-8 text-sm">
        <LearnMore />
      </div>
    </div>
  );
}

function MemberDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const pref = useChoice();
  useDialogFocus(dialog, title, close);
  return (
    <div
      data-trial-sensitive=""
      className="screen-above-keyboard fixed inset-0 z-[100] grid place-items-center overflow-y-auto bg-black/45 px-5 py-8"
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="analytics-title"
        aria-describedby="analytics-description"
        className="w-full max-w-[390px] rounded-[24px] bg-paper p-6 text-center shadow-xl"
      >
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-full bg-gold-lt text-gold-dp">
          <Heart size={24} aria-hidden="true" />
        </div>
        <h2
          ref={title}
          tabIndex={-1}
          id="analytics-title"
          className="font-head text-[1.25rem] font-extrabold leading-tight text-ink outline-none"
        >
          Help improve The SCI Club
        </h2>
        <p id="analytics-description" className="mt-3 text-[0.9375rem] leading-[1.5] text-ink2">
          <Details />
        </p>
        <div className="mt-2 text-sm">
          <LearnMore />
        </div>
        <div className="mt-5 grid gap-2.5 font-head text-[0.96875rem] font-bold">
          <button
            type="button"
            className="min-h-12 rounded-[14px] bg-action px-4 py-3 text-white hover:bg-action-hi"
            onClick={() => {
              saveChoice('granted', pref);
            }}
          >
            Allow analytics
          </button>
          <button
            type="button"
            className="min-h-12 rounded-[14px] border border-line bg-canvas px-4 py-3 text-ink hover:bg-tint"
            onClick={() => {
              saveChoice('declined', pref);
            }}
          >
            No thanks
          </button>
        </div>
        <p className="mt-3 text-[0.8125rem] text-ink2">Change this anytime in Me → Settings.</p>
      </div>
    </div>
  );
}

export function MemberChoice({ pathname }: { pathname: string }) {
  const pref = useChoice();
  const consent = useSyncExternalStore(subscribeTrialConsent, getTrialConsent);
  const busy = useSheetOpen();
  const [open, setOpen] = useState(false);
  const [dismissed, dismiss] = useState<string | null>(null);
  const eligible =
    ['/home', '/events', '/peers'].includes(pathname) &&
    !!pref.owner &&
    pref.owner !== dismissed &&
    !consent.privacySignal &&
    pref.status === 'ready' &&
    pref.choice === 'unset';
  useEffect(() => {
    if (!eligible) setOpen(false);
    else if (!busy) setOpen(true);
  }, [busy, eligible]);
  if (!eligible || !open) return null;
  return (
    <MemberDialog
      close={() => {
        dismiss(pref.owner);
      }}
    />
  );
}
