import { Capacitor } from '@capacitor/core';
import { useEffect, useState } from 'react';
import { POPUP_MAIN_BUTTON, POPUP_OTHER_BUTTON, UpdatePopup } from '@/components/update-popup';
import { APP_STORE_URL, nothingNewerInStore } from '@/lib/app-update';
import { dismissOutOfStep, useOutOfStep } from '@/lib/out-of-step';
import { isNative } from '@/lib/standalone';

export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.thesciclub.app';
export const WEBSITE_URL = 'https://www.thesciclub.com';

/**
 * A pop-up over the whole app (update-popup.tsx) when the database no longer
 * has a table, column or function this copy asks for (lib/out-of-step.ts). In
 * the store apps: update, or use the website, whose code is always the newest.
 * An iPhone app the App Store has nothing newer for is not told to update. On
 * the website: reload, which fetches the newest code. Not now puts it away
 * until the app is next opened; the screen behind keeps its own error line.
 */
export function OutOfStepNotice() {
  const shown = useOutOfStep();
  const [newest, setNewest] = useState(false);
  useEffect(() => {
    if (!shown || Capacitor.getPlatform() !== 'ios') return;
    let live = true;
    void nothingNewerInStore().then((answer) => {
      if (live) setNewest(answer);
    });
    return () => {
      live = false;
    };
  }, [shown]);
  if (!shown) return null;

  const app = isNative();
  const android = Capacitor.getPlatform() === 'android';
  let title = 'The club has been updated';
  let text =
    'Part of this page could not load because the club changed while it was open. Reload to get the newest version.';
  if (app && newest) {
    title = 'Something didn’t load';
    text =
      'You already have the newest app. Try again in a few minutes, or use the club on the website.';
  } else if (app) {
    title = 'This app needs an update';
    text =
      'Part of the club could not load because this version of the app is too old. Update the app, or use the club on the website until you can.';
  }

  return (
    <UpdatePopup title={title} text={text} onNotNow={dismissOutOfStep}>
      {app ? (
        <>
          {/* Other schemes and sites the app's link handling leaves to the
              phone, so the store opens itself. */}
          {newest ? null : (
            <a href={android ? PLAY_STORE_URL : APP_STORE_URL} className={POPUP_MAIN_BUTTON}>
              {android ? 'Update from the Play Store' : 'Update from the App Store'}
            </a>
          )}
          {/* A plain link would stay inside the app (native-shell.ts keeps
              the club's own addresses), so the web view is sent there, which
              the phone opens in its browser, as the failure screen does
              (public/failure.js). */}
          <button
            type="button"
            onClick={() => {
              window.location.href = WEBSITE_URL;
            }}
            className={newest ? POPUP_MAIN_BUTTON : POPUP_OTHER_BUTTON}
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
          className={POPUP_MAIN_BUTTON}
        >
          Reload
        </button>
      )}
    </UpdatePopup>
  );
}
