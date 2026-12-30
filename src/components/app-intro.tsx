import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAccount } from '@/lib/account';
import { markIntroPending, markTabSeen, tabTipsDue, tipsFor } from '@/lib/app-intro';
import { usePauseTrialReplay } from '@/lib/posthog';

/** How long a step waits for what it circles before showing its words alone. */
const WAIT_MS = 6000;
/** Room between what is circled and the ring: less round a button, which has neighbours close by. */
const PAD = 8;
const SMALL_PAD = 3;
const CARD_WIDTH = 340;

interface Box {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface Hole extends Box {
  radius: number;
}

/** A rounded rectangle as a path, for the hole in the dimmed screen. */
function roundedRect({ top, left, width, height, radius }: Hole): string {
  const r = Math.min(radius, width / 2, height / 2);
  const right = left + width;
  const bottom = top + height;
  return (
    `M${left + r} ${top}H${right - r}A${r} ${r} 0 0 1 ${right} ${top + r}` +
    `V${bottom - r}A${r} ${r} 0 0 1 ${right - r} ${bottom}` +
    `H${left + r}A${r} ${r} 0 0 1 ${left} ${bottom - r}` +
    `V${top + r}A${r} ${r} 0 0 1 ${left + r} ${top}Z`
  );
}

/** The one on screen: the five tabs stay mounted, hidden ones too. */
function shownTarget(target: string): HTMLElement | null {
  for (const element of document.querySelectorAll<HTMLElement>(`[data-intro="${target}"]`)) {
    if (element.getClientRects().length > 0) return element;
  }
  return null;
}

/**
 * A new member's tips (src/lib/app-intro.ts): the first time they open a tab,
 * the rest of the screen dimmed and one thing on it ringed, with a line on what
 * it is for and Got it (Next between Chats' two). `?intro=1` on any tab shows
 * them all again.
 */
export function AppIntro() {
  const account = useAccount();
  const memberId = account.status === 'member' ? account.userId : null;
  const { pathname } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  // The tab whose tips are up, and which of them.
  const [showing, setShowing] = useState<{ path: string; index: number } | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  const next = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const textId = useId();

  const again = searchParams.get('intro') === '1';

  // Asked for again: every tab's tips wait once more.
  useEffect(() => {
    if (!memberId || !again) return;
    markIntroPending(memberId);
    setSearchParams(
      (current) => {
        current.delete('intro');
        return current;
      },
      { replace: true },
    );
  }, [memberId, again, setSearchParams]);

  // A tab opened whose tips have not shown yet. Left by the back button
  // meanwhile: put away, to show the next time it opens.
  useEffect(() => {
    if (!memberId || again) return;
    if (showing && showing.path !== pathname) setShowing(null);
    else if (!showing && tabTipsDue(memberId, pathname)) setShowing({ path: pathname, index: 0 });
  }, [memberId, again, pathname, showing]);

  const tips = showing ? tipsFor(showing.path) : [];
  const current = showing ? (tips[showing.index] ?? null) : null;

  // Finds what it circles once it is drawn, then follows it as the page moves.
  useLayoutEffect(() => {
    if (!current) return;
    setBox(null);
    setGaveUp(false);
    let frame = 0;
    let scrolled = false;
    const started = performance.now();
    const follow = () => {
      const element = shownTarget(current.target);
      if (element) {
        if (!scrolled) {
          element.scrollIntoView({ block: 'center', inline: 'nearest' });
          scrolled = true;
        }
        const rect = element.getBoundingClientRect();
        setBox((was) =>
          was?.top === rect.top &&
          was.left === rect.left &&
          was.width === rect.width &&
          was.height === rect.height
            ? was
            : { top: rect.top, left: rect.left, width: rect.width, height: rect.height },
        );
      } else if (performance.now() - started > WAIT_MS) {
        setGaveUp(true);
      }
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [current]);

  const ready = current !== null && (box !== null || gaveUp);
  // The card takes the focus: Next after a keypress, so Enter goes on; else
  // the card itself, with no ring drawn for a tap.
  const dialog = useRef<HTMLDivElement>(null);
  const byKeyboard = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: each tip takes the focus anew.
  useEffect(() => {
    if (!ready) return;
    (byKeyboard.current ? next.current : dialog.current)?.focus({ preventScroll: true });
  }, [ready, showing?.index]);

  // The Home Screen banner steps aside meanwhile (install-nudge.tsx).
  const running = current !== null;
  useEffect(() => {
    if (!running) return;
    document.documentElement.dataset.intro = '';
    return () => {
      delete document.documentElement.dataset.intro;
    };
  }, [running]);

  usePauseTrialReplay(running);

  if (!current || !showing || !memberId) return null;

  const close = () => {
    markTabSeen(memberId, showing.path);
    byKeyboard.current = false;
    setShowing(null);
    setBox(null);
  };
  const last = showing.index === tips.length - 1;

  const pad = box && box.height < 80 ? SMALL_PAD : PAD;
  // The card below what is ringed when there is room, else above it.
  const viewWidth = window.innerWidth;
  const viewHeight = window.innerHeight;
  const cardWidth = Math.min(CARD_WIDTH, viewWidth - 24);
  let cardStyle: React.CSSProperties;
  if (box) {
    const middle = box.left + box.width / 2;
    const left = Math.max(12, Math.min(middle - cardWidth / 2, viewWidth - cardWidth - 12));
    const below = box.top + box.height + pad + 14;
    cardStyle =
      viewHeight - below > 190
        ? { top: below, left, width: cardWidth }
        : { bottom: viewHeight - (box.top - pad - 14), left, width: cardWidth };
  } else {
    cardStyle = {
      top: '50%',
      left: (viewWidth - cardWidth) / 2,
      width: cardWidth,
      transform: 'translateY(-50%)',
    };
  }
  // A pill round a button, rounded corners round a card.
  const hole: Hole | null = box
    ? {
        top: box.top - pad,
        left: box.left - pad,
        width: box.width + pad * 2,
        height: box.height + pad * 2,
        radius: box.height < 80 ? (box.height + pad * 2) / 2 : 20,
      }
    : null;

  return (
    <div
      ref={dialog}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={textId}
      onKeyDown={(event) => {
        if (event.key === 'Escape') close();
      }}
      className="fixed inset-0 z-[80] outline-none"
    >
      {/* The screen dimmed with a hole cut where the ring is: a path drawn
          the same in every browser, where a vast box-shadow was not. */}
      <svg aria-hidden="true" className="absolute inset-0 h-full w-full">
        <path
          fillRule="evenodd"
          fill="rgba(10,20,35,0.74)"
          d={`M0 0H${viewWidth}V${viewHeight}H0Z${hole ? roundedRect(hole) : ''}`}
        />
      </svg>
      {hole ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute border-[3px] border-gold"
          style={{
            top: hole.top,
            left: hole.left,
            width: hole.width,
            height: hole.height,
            borderRadius: hole.radius,
          }}
        />
      ) : null}
      {/* See-through while a tip's target is found, not hidden: it stays
          focusable, so Next keeps the focus. */}
      <div
        className={`absolute rounded-[16px] border border-line bg-paper p-4 shadow-2xl ${ready ? '' : 'opacity-0'}`}
        style={cardStyle}
      >
        <p id={titleId} className="font-semibold text-[0.78125rem] text-grey">
          {tips.length > 1 ? `Tip ${showing.index + 1} of ${tips.length}` : 'Tip'}
        </p>
        <p id={textId} className="mt-1 font-head text-[1rem] text-ink leading-[1.45]">
          {current.text}
        </p>
        <div className="mt-3 flex justify-end">
          <button
            ref={next}
            type="button"
            onClick={(event) => {
              // A click by Enter or Space has no pointer, so detail is 0.
              byKeyboard.current = event.detail === 0;
              if (last) close();
              else setShowing({ path: showing.path, index: showing.index + 1 });
            }}
            className="min-h-[44px] rounded-full bg-action px-5 font-bold text-[0.9375rem] text-white hover:bg-action-hi"
          >
            {last ? 'Got it' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}
