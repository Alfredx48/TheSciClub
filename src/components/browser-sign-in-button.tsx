import { Globe } from 'lucide-react';
import type { BrowserSignIn } from '@/lib/browser-sign-in';

/**
 * Let the iPhone app use an existing website sign-in. The browser may
 * ask the member to sign in first.
 */
export function BrowserSignInButton({
  signIn,
  disabled = false,
}: {
  signIn: BrowserSignIn;
  disabled?: boolean;
}) {
  if (signIn.waiting) {
    return (
      <div role="status" className="mt-4 rounded-[13px] border-[1.6px] border-line px-4 py-3.5">
        <p className="font-bold font-head text-[0.9375rem] text-ink">Finish in your browser</p>
        <p className="mt-1 text-[0.84375rem] text-ink2 leading-[1.5]">
          Sign in there if it asks. When your iPhone asks to open The SCI Club, tap Open, and you
          will be signed in here.
        </p>
        <button
          type="button"
          onClick={signIn.reopen}
          className="mt-3 flex min-h-[44px] w-full items-center justify-center rounded-[13px] border-[1.6px] border-emphasis font-bold font-head text-[0.9375rem] text-emphasis"
        >
          Open the browser again
        </button>
        <button
          type="button"
          onClick={signIn.cancel}
          className="mt-1 flex min-h-[44px] w-full items-center justify-center font-semibold text-[0.8125rem] text-grey underline-offset-2 hover:underline"
        >
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="mt-4">
      <button
        type="button"
        disabled={disabled}
        aria-describedby="browser-sign-in-help"
        onClick={signIn.start}
        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[13px] bg-gold px-3 text-center font-bold font-head text-[0.9375rem] text-on-gold leading-tight hover:bg-gold-hi disabled:opacity-50"
      >
        <Globe className="h-4 w-4 flex-none" aria-hidden="true" />
        Continue with browser
      </button>
      <p id="browser-sign-in-help" className="mt-3 text-[0.78125rem] text-grey leading-[1.5]">
        Already signed in on the website? Use that account to sign in here.
      </p>
      {signIn.problem ? (
        <p role="alert" className="mt-2 text-[0.8125rem] text-destructive leading-[1.45]">
          {signIn.problem}
        </p>
      ) : null}
    </div>
  );
}
