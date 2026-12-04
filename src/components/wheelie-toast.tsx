import { ChevronRight } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useAnnounce } from '@/lib/announce';
import { useSheetOpen } from '@/lib/dialog-focus';
import { cn } from '@/lib/utils';
import {
  dismissWheelies,
  type Earned,
  useEarnedWheelies,
  WHEELIE_TOAST_MS,
} from '@/lib/wheelie-toast';
import { pointsInWords } from '@/lib/wheelies';

/**
 * Wheelie points just earned, at the Me tab (lib/wheelie-toast.ts), in gold,
 * the club's accent, so they stand apart from the navy words and tabs (the
 * owner, 2026-12-03). On a phone the Me tab itself reads "+30 points" for a
 * moment and a tap opens History (app-nav.tsx); on a computer they sit in the
 * top bar beside Me where there is room, else under it (WheelieToast). Either
 * opens Me › History.
 */

/** A sheet or the keyboard over the bar: the points wait for it, up to this long. */
const HELD_MS = 60_000;

export interface ShownWheelies {
  earned: Earned;
  label: string;
  /** Put it away; the caller goes to History. */
  done: () => void;
  /** While a pointer or focus is on it, it stays. */
  pause: {
    onPointerEnter: () => void;
    onPointerLeave: () => void;
    onFocus: () => void;
    onBlur: () => void;
  };
}

/**
 * The points to show now, or null. `held`: the bar is out of the keyboard's
 * way on a phone; a sheet over it holds them too, rather than they go by
 * unseen. Kept WHEELIE_TOAST_MS once shown, and said once to a screen reader.
 */
export function useShownWheelies(keyboard: boolean): ShownWheelies | null {
  const earned = useEarnedWheelies();
  const sheet = useSheetOpen();
  const held = keyboard || sheet;
  const announce = useAnnounce();
  const [paused, setPaused] = useState(false);
  const told = useRef<number | null>(null);

  useEffect(() => {
    if (!earned || held || paused) return;
    if (Date.now() - earned.at > HELD_MS) {
      dismissWheelies(earned.id);
      return;
    }
    const timer = setTimeout(() => {
      dismissWheelies(earned.id);
    }, WHEELIE_TOAST_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [earned, held, paused]);

  useEffect(() => {
    if (!earned || held || told.current === earned.id) return;
    told.current = earned.id;
    announce(`${pointsInWords(earned.points)} Wheelie points ${earned.why}.`);
  }, [earned, held, announce]);

  if (!earned || held) return null;
  return {
    earned,
    label: `${pointsInWords(earned.points)} Wheelie points ${earned.why}. Open History`,
    done: () => {
      setPaused(false);
      dismissWheelies(earned.id);
    },
    pause: {
      onPointerEnter: () => {
        setPaused(true);
      },
      onPointerLeave: () => {
        setPaused(false);
      },
      onFocus: () => {
        setPaused(true);
      },
      onBlur: () => {
        setPaused(false);
      },
    },
  };
}

/** The phone's Me tab while points show: "+30" in gold where the icon was. */
export function PointsInTheTab({ points }: { points: number }) {
  return (
    <span className="wheelie-toast grid h-7 min-w-7 place-items-center rounded-full bg-gold px-1.5 font-display font-extrabold text-[0.8125rem] text-on-gold leading-none">
      +{pointsInWords(points)}
    </span>
  );
}

const TOAST =
  'wheelie-toast absolute flex items-center gap-2 whitespace-nowrap bg-gold text-left text-on-gold shadow-lg';
const POINT = 'wheelie-toast pointer-events-none absolute h-3 w-3 rotate-45 bg-gold';

/** A computer's: in the bar beside Me when it fits, else under it. */
export function WheelieToast({ shown }: { shown: ShownWheelies }) {
  const navigate = useNavigate();
  const { earned, label, done, pause } = shown;
  const points = pointsInWords(earned.points);
  const open = () => {
    done();
    void navigate('/me/journey');
  };
  return (
    <OverTheTab>
      {(beside) =>
        beside ? (
          <>
            {/* One line, inside the bar's height, to the right of Me. */}
            <button
              key={earned.id}
              type="button"
              aria-label={label}
              onClick={open}
              {...pause}
              className={cn(
                TOAST,
                'top-1/2 left-full ml-5 h-7 -translate-y-1/2 rounded-full pr-2 pl-3 text-[0.8125rem]',
              )}
            >
              <span className="font-display font-extrabold">+{points}</span>
              <span>
                <span className="font-bold">Wheelie points</span> {earned.why}
              </span>
              <ChevronRight aria-hidden="true" className="h-4 w-4" />
            </button>
          </>
        ) : (
          <>
            <button
              key={earned.id}
              type="button"
              aria-label={label}
              onClick={open}
              {...pause}
              className={cn(
                TOAST,
                'top-full left-0 mt-2.5 min-h-11 rounded-2xl py-2 pr-2.5 pl-3.5',
              )}
            >
              <span className="font-display font-extrabold text-[1.25rem] leading-none">
                +{points}
              </span>
              <span className="flex flex-col leading-tight">
                <span className="font-bold text-[0.8125rem]">Wheelie points</span>
                <span className="text-[0.75rem]">{earned.why}</span>
              </span>
              <ChevronRight aria-hidden="true" className="h-4 w-4" />
            </button>
            <span
              key={`point-${String(earned.id)}`}
              aria-hidden="true"
              className={cn(POINT, 'top-full left-1/2 mt-1 -ml-1.5')}
            />
          </>
        )
      }
    </OverTheTab>
  );
}

/**
 * Drawn on the page's top layer over the Me tab's own box: inside the bar it
 * went under a page's sticky header (the bar is a layer below the header's).
 * Beside Me when the bar has room before whatever comes next (the bell),
 * measured before it is painted.
 */
function OverTheTab({ children }: { children: (beside: boolean) => ReactNode }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const probe = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<DOMRect | null>(null);
  const [beside, setBeside] = useState(false);
  useLayoutEffect(() => {
    const measure = () => {
      setBox(anchor.current?.getBoundingClientRect() ?? null);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
    };
  }, []);
  useLayoutEffect(() => {
    if (!box) return;
    // The room to the right of Me: up to the next thing shown in the bar, or its end.
    const tab = anchor.current?.parentElement;
    let end = tab?.parentElement?.getBoundingClientRect().right ?? window.innerWidth;
    for (let next = tab?.nextElementSibling; next; next = next.nextElementSibling) {
      const r = next.getBoundingClientRect();
      if (r.width > 0) {
        end = r.left;
        break;
      }
    }
    const needs = probe.current?.firstElementChild?.getBoundingClientRect().width ?? 320;
    setBeside(end - box.right >= needs + 24);
  }, [box]);
  return (
    <>
      <span ref={anchor} aria-hidden="true" className="pointer-events-none absolute inset-0" />
      {box
        ? createPortal(
            <div
              className="pointer-events-none fixed z-[60] [&>button]:pointer-events-auto"
              style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
            >
              {/* The one-line kind, unseen, only to measure. */}
              <div ref={probe} aria-hidden="true" className="invisible absolute inset-0">
                {children(true)}
              </div>
              {children(beside)}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
