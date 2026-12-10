import { Capacitor } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import { CARD_MAIN_ACTION, CARD_OTHER_ACTION, UpdateCard } from '@/components/update-card';
import { APP_STORE_URL, type StoreAnswer, storeHas } from '@/lib/app-update';
import { dismissOutOfStep, useOutOfStep } from '@/lib/out-of-step';
import { isNative } from '@/lib/standalone';

export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.thesciclub.app';
export const WEBSITE_URL = 'https://www.thesciclub.com';

/**
 * The safety net: when the database no longer has a table, column or function
 * this copy asks for (lib/out-of-step.ts), the update card (update-card.tsx)
 * comes up over the whole app. In the store apps: update, or use the website,
 * whose code is always the newest. An iPhone app the App Store has nothing
 * newer for is not told to update. On the website: reload. Not now puts it
 * away until the app is next opened; the screen behind keeps its error line.
 */
export function OutOfStepNotice() {
  const shown = useOutOfStep();
  const heading = useRef<HTMLHeadingElement>(null);
  const [store, setStore] = useState<StoreAnswer>('unknown');
  useEffect(() => {
    if (!shown || Capacitor.getPlatform() !== 'ios') return;
    let live = true;
    void storeHas().then((answer) => {
      if (live) setStore(answer);
    });
    return () => {
      live = false;
    };
  }, [shown]);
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
  const newest = app && store === 'nothing newer';
  let title = 'This app needs an update';
  let text = 'Part of the club couldn’t load because this version of the app is too old.';
  if (!app) {
    title = 'The club has been updated';
    text = 'Part of this page couldn’t load. Reload to get the newest version.';
  } else if (newest) {
    title = 'Something didn’t load';
    text = 'You already have the newest app. Try again in a few minutes, or use the website.';
  } else if (typeof store === 'object') {
    text = `Part of the club couldn’t load. Version ${store.newer} in the App Store should fix it.`;
  }

  return (
    <div className="screen-above-keyboard fixed inset-0 z-[90] flex items-end justify-center bg-black/60 px-3 pt-[env(safe-area-inset-top)] pb-[calc(env(safe-area-inset-bottom)+0.75rem)]">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="out-of-step-title"
        aria-describedby="out-of-step-words"
        className="w-full max-w-[480px] rounded-[18px] bg-paper p-4 shadow-xl"
      >
        <UpdateCard
          titleId="out-of-step-title"
          textId="out-of-step-words"
          titleRef={heading}
          title={title}
          text={text}
          onNotNow={dismissOutOfStep}
        >
          {app ? (
            <>
              {/* Other schemes and sites the app's link handling leaves to
                  the phone, so the store opens itself. */}
              {newest ? null : (
                <a href={android ? PLAY_STORE_URL : APP_STORE_URL} className={CARD_MAIN_ACTION}>
                  {android ? 'Update from the Play Store' : 'Update from the App Store'}
                </a>
              )}
              {/* A plain link would stay inside the app (native-shell.ts
                  keeps the club's own addresses), so the web view is sent
                  there, which the phone opens in its browser, as the failure
                  screen does (public/failure.js). */}
              <button
                type="button"
                onClick={() => {
                  window.location.href = WEBSITE_URL;
                }}
                className={newest ? CARD_MAIN_ACTION : CARD_OTHER_ACTION}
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
              className={CARD_MAIN_ACTION}
            >
              Reload
            </button>
          )}
        </UpdateCard>
      </div>
    </div>
  );
}
