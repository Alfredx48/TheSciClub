import { RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { APP_STORE_URL, useNewerVersion } from '@/lib/app-update';

/**
 * A card above the tab bar when the App Store has a newer version of the app
 * (the owner, 2026-11-28: "a gentle pop up"). It covers nothing, and Not now
 * hides it until a still newer one. Only in the store app; src/lib/app-update.ts.
 */
export function UpdateNudge() {
  const [newer, notNow] = useNewerVersion();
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
  if (newer === null || !ready) return null;

  return (
    <aside
      aria-label="A new version of the app"
      className="z-30 flex-none border-line border-t bg-paper px-4 py-3"
    >
      <div className="mx-auto flex w-full max-w-[480px] items-start gap-3">
        <span
          aria-hidden="true"
          className="grid h-[2.6em] w-[2.6em] flex-none place-items-center rounded-[12px] bg-tint text-emphasis"
        >
          <RefreshCw className="h-[1.3em] w-[1.3em]" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-extrabold font-head text-[0.9375rem] text-ink leading-[1.3]">
            A new version is ready
          </p>
          <p className="mt-0.5 text-[0.8125rem] text-ink2 leading-[1.45]">
            Version {newer} of The SCI Club is in the App Store, with what’s new.
          </p>
          {/* Not caught by the app's link handling, so iOS opens the App Store. */}
          <a
            href={APP_STORE_URL}
            onClick={notNow}
            className="mt-2.5 flex min-h-[44px] w-full items-center justify-center rounded-[12px] bg-action px-4 font-bold font-head text-[0.9375rem] text-white transition-colors hover:bg-action-hi"
          >
            Update
          </a>
        </div>
        <button
          type="button"
          onClick={notNow}
          aria-label="Not now"
          className="-mt-1 -mr-1 grid h-11 w-11 flex-none place-items-center rounded-full text-grey hover:bg-tint"
        >
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>
    </aside>
  );
}
