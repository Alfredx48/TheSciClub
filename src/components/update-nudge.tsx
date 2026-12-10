import { useEffect, useState } from 'react';
import { CARD_MAIN_ACTION, UpdateCard } from '@/components/update-card';
import { APP_STORE_URL, useNewerVersion } from '@/lib/app-update';
import { useOutOfStepRaised } from '@/lib/out-of-step';

/**
 * A card above the tab bar when the App Store has a newer version of the app
 * (the owner, 2026-11-28: "a gentle pop up"). It covers nothing, and Not now
 * hides it until a still newer one. Only in the store app; src/lib/app-update.ts.
 */
export function UpdateNudge() {
  const [newer, notNow] = useNewerVersion();
  // The safety net has asked already (out-of-step-notice.tsx): never both.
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

  return (
    <aside
      aria-label="A new version of the app"
      className="z-30 flex-none border-line border-t bg-paper px-4 py-3"
    >
      <UpdateCard
        titleId="update-nudge-title"
        textId="update-nudge-words"
        title="A new version is ready"
        text={`Version ${newer} of The SCI Club is in the App Store, with what’s new.`}
        onNotNow={notNow}
      >
        {/* Not caught by the app's link handling, so iOS opens the App Store. */}
        <a href={APP_STORE_URL} onClick={notNow} className={CARD_MAIN_ACTION}>
          Update
        </a>
      </UpdateCard>
    </aside>
  );
}
