import { Capacitor } from '@capacitor/core';
import { useEffect, useState } from 'react';
import { POPUP_MAIN_BUTTON, UpdatePopup } from '@/components/update-popup';
import { APP_STORE_URL, PLAY_STORE_URL, useNewerVersion } from '@/lib/app-update';
import { useOutOfStepRaised } from '@/lib/out-of-step';

/**
 * A pop-up when the App Store or Play Store has a newer version of the app (the owner,
 * 2026-11-28; since 2026-12-09 the same pop-up as when something breaks).
 * Not now hides it until a still newer one. Only in the store apps;
 * src/lib/app-update.ts.
 */
export function UpdateNudge() {
  const [newer, notNow] = useNewerVersion();
  // The pop-up for something broken has asked already: never both.
  const broke = useOutOfStepRaised();
  // Not in the first moments of opening, so the screen comes first.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setReady(true);
    }, 3000);
    return () => {
      clearTimeout(timer);
    };
  }, []);
  if (newer === null || !ready || broke) return null;
  const android = Capacitor.getPlatform() === 'android';

  return (
    <UpdatePopup
      title="A new version is ready"
      text={
        android
          ? 'A newer version of The SCI Club is in the Play Store, with what’s new.'
          : `Version ${newer} of The SCI Club is in the App Store, with what’s new.`
      }
      onNotNow={notNow}
    >
      {/* Not caught by the app's link handling, so the phone opens the store. */}
      <a
        href={android ? PLAY_STORE_URL : APP_STORE_URL}
        onClick={notNow}
        className={POPUP_MAIN_BUTTON}
      >
        {android ? 'Update from the Play Store' : 'Update from the App Store'}
      </a>
    </UpdatePopup>
  );
}
