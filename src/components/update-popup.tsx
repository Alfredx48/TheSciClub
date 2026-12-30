import { type ReactNode, useEffect, useId, useRef } from 'react';
import { usePauseTrialReplay } from '@/lib/posthog';

const BUTTON =
  'flex min-h-[44px] w-full items-center justify-center rounded-[12px] px-4 font-bold font-head text-[0.9375rem]';
export const POPUP_MAIN_BUTTON = `${BUTTON} bg-action text-white hover:bg-action-hi`;
export const POPUP_OTHER_BUTTON = `${BUTTON} border border-line bg-paper text-action hover:bg-tint`;

/**
 * The one pop-up for asking somebody to update, over the whole app: when the
 * App Store has a newer version (update-nudge.tsx), and when something breaks
 * because this copy is out of date (out-of-step-notice.tsx). The owner,
 * 2026-12-09: one pop-up, not two. `children` are its buttons, above Not now.
 */
export function UpdatePopup({
  title,
  text,
  onNotNow,
  children,
}: {
  title: string;
  text: string;
  onNotNow: () => void;
  children: ReactNode;
}) {
  usePauseTrialReplay(true);
  const titleId = useId();
  const textId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const notNow = useRef(onNotNow);
  notNow.current = onNotNow;
  useEffect(() => {
    heading.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') notNow.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <div className="screen-above-keyboard fixed inset-0 z-[90] flex items-center justify-center bg-black/60 px-5 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
        className="w-full max-w-[400px] rounded-[18px] bg-paper p-5 text-center shadow-xl"
      >
        <h2
          id={titleId}
          ref={heading}
          tabIndex={-1}
          className="font-extrabold font-head text-[1.125rem] text-ink leading-[1.3] outline-none"
        >
          {title}
        </h2>
        <p id={textId} className="mt-2 text-[0.875rem] text-ink2 leading-[1.5]">
          {text}
        </p>
        <div className="mt-4 flex flex-col gap-2">
          {children}
          <button type="button" onClick={onNotNow} className={`${BUTTON} text-ink2 hover:bg-tint`}>
            Not now
          </button>
        </div>
      </div>
    </div>
  );
}
