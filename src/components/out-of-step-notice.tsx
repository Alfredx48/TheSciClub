import { Capacitor } from '@capacitor/core';
import { useEffect, useRef } from 'react';
import { APP_STORE_URL } from '@/lib/app-update';
import { dismissOutOfStep, useOutOfStep } from '@/lib/out-of-step';
import { isNative } from '@/lib/standalone';

export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.thesciclub.app';
export const WEBSITE_URL = 'https://www.thesciclub.com';

/**
 * A pop-up over the whole app when the database no longer has a table,
 * column or function this copy asks for (lib/out-of-step.ts). In the store
 * apps: update, or use the website, whose code is always the newest. On the
 * website: reload, which fetches the newest code. Not now puts it away until
 * the app is next opened; the screen behind keeps its own error line.
 */
export function OutOfStepNotice() {
  const shown = useOutOfStep();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!shown) return;
    heading.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismissOutOfStep();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, [shown]);
  if (!shown) return null;

  const app = isNative();
  const android = Capacitor.getPlatform() === 'android';
  const button =
    'flex min-h-[44px] w-full items-center justify-center rounded-[12px] px-4 font-bold font-head text-[0.9375rem]';

  return (
    <div className="screen-above-keyboard fixed inset-0 z-[90] flex items-center justify-center bg-black/60 px-5 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="out-of-step-title"
        aria-describedby="out-of-step-words"
        className="w-full max-w-[400px] rounded-[18px] bg-paper p-5 text-center shadow-xl"
      >
        <h2
          id="out-of-step-title"
          ref={heading}
          tabIndex={-1}
          className="font-extrabold font-head text-[1.125rem] text-ink leading-[1.3] outline-none"
        >
          {app ? 'This app needs an update' : 'The club has been updated'}
        </h2>
        <p id="out-of-step-words" className="mt-2 text-[0.875rem] text-ink2 leading-[1.5]">
          {app
            ? 'Part of the club could not load because this version of the app is too old. Update the app, or use the club on the website until you can.'
            : 'Part of this page could not load because the club changed while it was open. Reload to get the newest version.'}
        </p>
        <div className="mt-4 flex flex-col gap-2">
          {app ? (
            <>
              {/* Other schemes and sites the app's link handling leaves to
                  the phone, so the store opens itself. */}
              <a
                href={android ? PLAY_STORE_URL : APP_STORE_URL}
                className={`${button} bg-action text-white hover:bg-action-hi`}
              >
                {android ? 'Update from the Play Store' : 'Update from the App Store'}
              </a>
              {/* A plain link would stay inside the app (native-shell.ts
                  keeps the club's own addresses), so the web view is sent
                  there, which the phone opens in its browser, as the failure
                  screen does (public/failure.js). */}
              <button
                type="button"
                onClick={() => {
                  window.location.href = WEBSITE_URL;
                }}
                className={`${button} border border-line bg-paper text-action hover:bg-tint`}
              >
                Open www.thesciclub.com
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                window.location.reload();
              }}
              className={`${button} bg-action text-white hover:bg-action-hi`}
            >
              Reload
            </button>
          )}
          <button
            type="button"
            onClick={dismissOutOfStep}
            className={`${button} text-ink2 hover:bg-tint`}
          >
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
