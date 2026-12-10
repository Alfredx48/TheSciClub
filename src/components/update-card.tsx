import { RefreshCw, X } from 'lucide-react';
import type { ReactNode, Ref } from 'react';

const ACTION =
  'flex min-h-[44px] w-full items-center justify-center rounded-[12px] px-4 font-bold font-head text-[0.9375rem] transition-colors';
export const CARD_MAIN_ACTION = `${ACTION} bg-action text-white hover:bg-action-hi`;
export const CARD_OTHER_ACTION = `${ACTION} border border-line bg-paper text-action hover:bg-tint`;

/**
 * The one look for asking somebody to update (the owner, 2026-12-09: one
 * pop-up, not two): when the App Store has a newer version (update-nudge.tsx),
 * and when something breaks because this copy is out of date
 * (out-of-step-notice.tsx). `children` are its buttons.
 */
export function UpdateCard({
  title,
  text,
  titleId,
  textId,
  titleRef,
  onNotNow,
  children,
}: {
  title: string;
  text: string;
  titleId: string;
  textId: string;
  titleRef?: Ref<HTMLHeadingElement>;
  onNotNow: () => void;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex w-full max-w-[480px] items-start gap-3">
      <span
        aria-hidden="true"
        className="grid h-[2.6em] w-[2.6em] flex-none place-items-center rounded-[12px] bg-tint text-emphasis"
      >
        <RefreshCw className="h-[1.3em] w-[1.3em]" />
      </span>
      <div className="min-w-0 flex-1">
        <h2
          id={titleId}
          ref={titleRef}
          tabIndex={-1}
          className="font-extrabold font-head text-[0.9375rem] text-ink leading-[1.3] outline-none"
        >
          {title}
        </h2>
        <p id={textId} className="mt-0.5 text-[0.8125rem] text-ink2 leading-[1.45]">
          {text}
        </p>
        <div className="mt-2.5 flex flex-col gap-2">{children}</div>
      </div>
      <button
        type="button"
        onClick={onNotNow}
        aria-label="Not now"
        className="-mt-1 -mr-1 grid h-11 w-11 flex-none place-items-center rounded-full text-grey hover:bg-tint"
      >
        <X aria-hidden="true" className="h-5 w-5" />
      </button>
    </div>
  );
}
