import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useDialogFocus } from '@/lib/dialog-focus';

/**
 * A change's screenshots over the change log, one at a time (the owner, 2026-12-01: a new tab
 * left a phone with no way back). Its own, not the app's photograph viewer, so a change here is
 * the admin site's alone and does not reload the members' app.
 *
 * The name and count sit above the picture and the arrows beside it, never over it. Arrows,
 * arrow keys and a sideways swipe step; the ×, Escape or a tap beside the picture closes. Ends
 * don't wrap. Focus goes to the picture, stays inside, and goes back to the tile on closing.
 *
 * Given a `gallery` (the owner, 2026-12-07: "scroll the before and after in one scrollable
 * gallery"), every picture is in one row that scrolls sideways, each with its name under it, so
 * a before and its after are looked at side by side where the screen is wide enough and one
 * swipe apart where it is not. Where the row has been scrolled to is all there is to know: the
 * arrows and arrow keys bring the next picture that is not wholly in view to the middle, and
 * stop at the ends. On a phone the row has the whole width and no arrows: a finger scrolls it.
 */

const SWIPE_PX = 48;

const ROUND =
  'grid h-11 w-11 flex-none place-items-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/30 disabled:opacity-30 disabled:hover:bg-white/15';

/** One picture of a gallery: `starts` when it is the first of another screen's pictures. */
export interface GalleryShot {
  url: string;
  label: string;
  caption: string;
  starts?: boolean;
}

interface Ends {
  start: boolean;
  end: boolean;
}

/** Whether the row is at its start and at its end; `was` itself when nothing changed. */
function endsOf(row: HTMLElement, was: Ends): Ends {
  const start = row.scrollLeft <= 1;
  const end = row.scrollLeft >= row.scrollWidth - row.clientWidth - 1;
  return was.start === start && was.end === end ? was : { start, end };
}

/** Scrolls the row so this picture is in its middle. */
function bring(slide: Element | undefined, smooth: boolean) {
  if (!(slide instanceof HTMLElement) || typeof slide.scrollIntoView !== 'function') return;
  const still =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  slide.scrollIntoView({
    inline: 'center',
    block: 'nearest',
    behavior: smooth && !still ? 'smooth' : 'auto',
  });
}

/** The next picture that way that is not wholly in view, to the middle. */
function move(row: HTMLElement | null, by: 1 | -1) {
  if (!row) return;
  const slides = Array.from(row.children).filter(
    (child): child is HTMLElement => child instanceof HTMLElement,
  );
  const left = row.scrollLeft;
  const right = left + row.clientWidth;
  bring(
    by > 0
      ? slides.find((slide) => slide.offsetLeft + slide.offsetWidth > right + 1)
      : slides.findLast((slide) => slide.offsetLeft < left - 1),
    true,
  );
}

/**
 * One picture of the row. Every one is as tall as the room allows, so a before and its after
 * are the same size whatever size their files are, and as wide as that makes it; one too wide
 * for the row is nearly as wide as the row and less tall. Its shape is known once it has loaded.
 */
function Slide({ shot }: { shot: GalleryShot }) {
  const [shape, setShape] = useState<number | null>(null);
  return (
    <figure
      className={`m-0 flex flex-none snap-center flex-col items-center gap-2 first:ml-auto last:mr-auto ${
        // A new screen's pictures stand a little apart from the last one's.
        shot.starts ? 'ml-7' : ''
      }`}
    >
      <img
        src={shot.url}
        alt={shot.label}
        draggable={false}
        onLoad={(event) => {
          const { naturalWidth, naturalHeight } = event.currentTarget;
          if (naturalWidth > 0 && naturalHeight > 0) setShape(naturalWidth / naturalHeight);
        }}
        style={
          shape === null
            ? undefined
            : {
                aspectRatio: String(shape),
                width: `min(86cqw, calc((100dvh - 11rem) * ${String(shape)}))`,
              }
        }
        className={`select-none rounded-[8px] shadow-[0_18px_48px_rgba(0,0,0,.5)] ${
          shape === null ? 'h-auto max-h-[calc(100dvh-11rem)] w-auto max-w-[86cqw]' : 'h-auto'
        }`}
      />
      <figcaption className="max-w-[86cqw] text-center text-[0.8125rem] text-white">
        {shot.caption}
      </figcaption>
    </figure>
  );
}

export function ShotViewer({
  url,
  label,
  caption,
  title,
  index,
  count,
  onStep,
  onClose,
  gallery,
}: {
  url: string;
  /** The picture's alt text. */
  label: string;
  /** Shown above it: its name and "1 of 2"; above a gallery, what the row is of. */
  caption: string;
  /** The dialog's name. */
  title: string;
  index: number;
  count: number;
  onStep: (to: number) => void;
  onClose: () => void;
  /** Every picture, to scroll through in one row, opened with the one at `index` in the middle. */
  gallery?: readonly GalleryShot[] | undefined;
}) {
  const dialog = useRef<HTMLDivElement | null>(null);
  const picture = useRef<HTMLImageElement | null>(null);
  const track = useRef<HTMLDivElement | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const hasPrevious = index > 0;
  const hasNext = index < count - 1;
  // Where the row is: at an end, the arrow that way has nothing to do.
  const [ends, setEnds] = useState<Ends>({ start: true, end: false });
  // Until the row is scrolled by hand or by an arrow, it keeps the opened picture in the middle
  // while the pictures load and push it about.
  const settling = useRef(true);

  useDialogFocus(dialog, gallery ? track : picture, onClose);

  // Whether there is a row at all: the list itself is made anew on every draw.
  const rowed = gallery !== undefined;
  useEffect(() => {
    const row = track.current;
    if (!rowed || !row || count < 1 || typeof ResizeObserver !== 'function') return;
    // A picture arriving, or the window changing, changes how long the row is.
    const watch = new ResizeObserver(() => {
      if (settling.current) bring(row.children[index], false);
      setEnds((was) => endsOf(row, was));
    });
    watch.observe(row);
    for (const slide of Array.from(row.children)) watch.observe(slide);
    return () => {
      watch.disconnect();
    };
  }, [rowed, index, count]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      if (rowed) {
        // Not the few pixels the row itself scrolls at a press as well.
        event.preventDefault();
        settling.current = false;
        move(track.current, event.key === 'ArrowLeft' ? -1 : 1);
      } else if (event.key === 'ArrowLeft' && hasPrevious) onStep(index - 1);
      else if (event.key === 'ArrowRight' && hasNext) onStep(index + 1);
    }
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [rowed, onStep, index, hasPrevious, hasNext]);

  // The page behind does not scroll while it is open.
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = before;
    };
  }, []);

  const byHand = () => {
    settling.current = false;
  };

  const arrow = (by: 1 | -1) => (
    <button
      type="button"
      aria-label={by < 0 ? 'Previous screenshot' : 'Next screenshot'}
      disabled={rowed ? (by < 0 ? ends.start : ends.end) : by < 0 ? !hasPrevious : !hasNext}
      onClick={() => {
        if (rowed) {
          settling.current = false;
          move(track.current, by);
        } else onStep(index + by);
      }}
      className={ROUND}
    >
      {by < 0 ? (
        <ChevronLeft className="h-6 w-6" aria-hidden="true" />
      ) : (
        <ChevronRight className="h-6 w-6" aria-hidden="true" />
      )}
    </button>
  );
  // A row that is all in view has nowhere to go, and a phone's is scrolled by a finger.
  const arrows = rowed
    ? ends.start && ends.end
      ? null
      : 'relative z-10 hidden sm:block'
    : count > 1
      ? 'relative z-10'
      : null;

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      // Behind a row the page is hidden: its words would show through under the pictures' names.
      className={`fixed inset-0 z-50 flex flex-col pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] ${
        rowed ? 'bg-[#0A1D36]' : 'bg-[#0A1D36]/92'
      }`}
      onTouchStart={(event) => {
        // A row of pictures scrolls under the finger by itself.
        if (rowed) return;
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
        {arrows ? <div className={arrows}>{arrow(-1)}</div> : null}
        {gallery ? (
          // biome-ignore lint/a11y/noStaticElementInteractions: a tap between two pictures closes, as one beside a single picture does; the × and Escape are the named ways.
          // biome-ignore lint/a11y/useKeyWithClickEvents: as above.
          <div
            ref={track}
            tabIndex={-1}
            onScroll={(event) => {
              const row = event.currentTarget;
              setEnds((was) => endsOf(row, was));
            }}
            onWheel={byHand}
            onPointerDown={byHand}
            onTouchStart={byHand}
            onClick={(event) => {
              if (event.target === event.currentTarget) onClose();
            }}
            className="relative z-10 flex h-full min-w-0 flex-1 snap-x snap-mandatory items-center gap-3 overflow-x-auto sm:snap-proximity overscroll-x-contain outline-none [container-type:inline-size] [scrollbar-color:rgba(255,255,255,.45)_transparent] [scrollbar-width:thin]"
          >
            {gallery.map((shot) => (
              <Slide key={shot.url} shot={shot} />
            ))}
          </div>
        ) : (
          <img
            key={url}
            ref={picture}
            src={url}
            alt={label}
            tabIndex={-1}
            draggable={false}
            className="relative z-10 max-h-full min-w-0 max-w-full select-none rounded-[8px] object-contain shadow-[0_18px_48px_rgba(0,0,0,.5)] outline-none"
          />
        )}
        {arrows ? <div className={arrows}>{arrow(1)}</div> : null}
      </div>
    </div>
  );
}
