import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useDialogFocus } from '@/lib/dialog-focus';

/**
 * A change's screenshots over the change log, one at a time (the owner, 2026-12-01: a new tab
 * left a phone with no way back). Its own, not the app's photograph viewer, so a change here is
 * the admin site's alone and does not reload the members' app.
 *
 * The name and count sit above the picture and the arrows beside it, never over it. Arrows,
 * arrow keys and a sideways swipe step; the ×, Escape or a tap beside the picture closes. Ends
 * don't wrap. Focus goes to the picture, stays inside, and goes back to the tile on closing.
 */

const SWIPE_PX = 48;

const ROUND =
  'grid h-11 w-11 flex-none place-items-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/30 disabled:opacity-30 disabled:hover:bg-white/15';

export function ShotViewer({
  url,
  label,
  caption,
  title,
  index,
  count,
  onStep,
  onClose,
}: {
  url: string;
  /** The picture's alt text. */
  label: string;
  /** Shown above it: its name and "1 of 2". */
  caption: string;
  /** The dialog's name. */
  title: string;
  index: number;
  count: number;
  onStep: (to: number) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDivElement | null>(null);
  const picture = useRef<HTMLImageElement | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const hasPrevious = index > 0;
  const hasNext = index < count - 1;

  useDialogFocus(dialog, picture, onClose);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'ArrowLeft' && hasPrevious) onStep(index - 1);
      else if (event.key === 'ArrowRight' && hasNext) onStep(index + 1);
    }
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [onStep, index, hasPrevious, hasNext]);

  // The page behind does not scroll while it is open.
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = before;
    };
  }, []);

  const step = (to: number) => (
    <button
      type="button"
      aria-label={to < index ? 'Previous screenshot' : 'Next screenshot'}
      disabled={to < 0 || to >= count}
      onClick={() => {
        onStep(to);
      }}
      className={ROUND}
    >
      {to < index ? (
        <ChevronLeft className="h-6 w-6" aria-hidden="true" />
      ) : (
        <ChevronRight className="h-6 w-6" aria-hidden="true" />
      )}
    </button>
  );

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 flex flex-col bg-[#0A1D36]/92 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      onTouchStart={(event) => {
        const t = event.touches[0];
        touch.current = event.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null;
      }}
      onTouchEnd={(event) => {
        const start = touch.current;
        const t = event.changedTouches[0];
        touch.current = null;
        if (!start || !t) return;
        const dx = t.clientX - start.x;
        if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < Math.abs(t.clientY - start.y)) return;
        if (dx < 0 && hasNext) onStep(index + 1);
        if (dx > 0 && hasPrevious) onStep(index - 1);
      }}
    >
      <div className="flex items-center gap-3 px-3 py-3">
        <p className="min-w-0 flex-1 truncate font-semibold text-[0.875rem] text-white">
          {caption}
        </p>
        <button type="button" aria-label="Close" onClick={onClose} className={ROUND}>
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      {/* A tap beside the picture closes: the area is a button for a pointer, not a Tab stop. */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center gap-2 px-2 pb-3">
        <button
          type="button"
          aria-label="Close"
          tabIndex={-1}
          onClick={onClose}
          className="absolute inset-0 h-full w-full cursor-default"
        />
        {count > 1 ? <div className="relative z-10">{step(index - 1)}</div> : null}
        <img
          key={url}
          ref={picture}
          src={url}
          alt={label}
          tabIndex={-1}
          draggable={false}
          className="relative z-10 max-h-full min-w-0 max-w-full select-none rounded-[8px] object-contain shadow-[0_18px_48px_rgba(0,0,0,.5)] outline-none"
        />
        {count > 1 ? <div className="relative z-10">{step(index + 1)}</div> : null}
      </div>
    </div>
  );
}
