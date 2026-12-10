import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  type CSSProperties,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useDialogFocus } from '@/lib/dialog-focus';

/**
 * A change's screenshots over the change log (the owner, 2026-12-01: a new tab left a phone with
 * no way back). Its own, not the app's photograph viewer, so a change here is the admin site's
 * alone and does not reload the members' app.
 *
 * ShotViewer shows one picture at a time, for the pictures in a comment: the name and count
 * above the picture and the arrows beside it, never over it. Arrows, arrow keys and a sideways
 * swipe step; the ×, Escape or a tap beside the picture closes. Ends don't wrap.
 *
 * ScreensViewer shows a change's screenshots a screen at a time (the owner, 2026-12-07: "On PC I
 * want phone screens side by side and the ability to scroll through the different screens. On
 * phone I want to be able to swipe left or right to go between before and after. Swiping up or
 * down goes to the next or prior screen."). Each screen is a page as tall as the room: scrolling
 * or swiping up and down goes from one to the next and stops on each. On a computer a screen's
 * before and after stand side by side, as tall as fits. On a phone each has the whole width, and
 * a swipe sideways goes from the before to the after. The buttons do the same for whoever does
 * not swipe: up and down at the top, Before and After under the picture.
 *
 * A picture shown on its own can be made larger (the owner, 2026-12-07, of a computer's
 * screenshot squeezed to a phone's width: "Yes, make it zoom"): a tap or a click on it, a pinch,
 * or the Zoom button under it. Larger, it is moved about by dragging, and swipes move it, not
 * the screens, until it is small again.
 *
 * Both: focus goes inside, stays inside, and goes back to the tile on closing.
 */

const SWIPE_PX = 48;

const ROUND =
  'grid h-11 w-11 flex-none place-items-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/30 disabled:opacity-30 disabled:hover:bg-white/15';

/** The page behind does not scroll while a viewer is open. */
function useStillPage() {
  useEffect(() => {
    const before = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = before;
    };
  }, []);
}

/** One picture of a screen: `caption` is which it is ("Before", "After"); none when it is the only one. */
export interface ScreenShot {
  url: string;
  /** Its alt text. */
  label: string;
  caption: string;
}

/** A screen that changed, and its pictures: the before and the after, or one on its own. */
export interface ShotScreen {
  /** What the screen is ("Share, keyboard up"), said above its pictures. */
  name: string;
  shots: readonly ScreenShot[];
}

const smooth = (): ScrollBehavior =>
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth';

/** Scrolls to a place; where a browser has no scrollTo, sets it. */
function scroll(box: HTMLElement, to: { top?: number; left?: number }, behavior: ScrollBehavior) {
  if (typeof box.scrollTo === 'function') box.scrollTo({ ...to, behavior });
  else {
    if (to.top !== undefined) box.scrollTop = to.top;
    if (to.left !== undefined) box.scrollLeft = to.left;
  }
}

/**
 * A box that scrolls a page at a time and stops on each (screens down the viewer, a screen's
 * pictures across a phone). Where it is scrolled to is all there is to know: `at` is read from
 * it, `go` scrolls it, and a turned phone or a resized window keeps the page it was on.
 */
function usePages(
  box: RefObject<HTMLDivElement | null>,
  first: number,
  count: number,
  down: boolean,
  /** Changes when the box is laid out another way, so its place is put back. */
  layout?: boolean,
  /** Told when somebody moves it to another page. */
  onAt?: (at: number) => void,
) {
  const [at, setAt] = useState(first);
  const kept = useRef(first);
  // Where `go` is scrolling to. On the way there the pages it passes are not where it is.
  const aim = useRef<{ to: number; until: number } | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `layout` is why it runs again.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const place = () => {
      if (down) el.scrollTop = kept.current * el.clientHeight;
      else el.scrollLeft = kept.current * el.clientWidth;
    };
    place();
    if (typeof ResizeObserver !== 'function') return;
    const watch = new ResizeObserver(place);
    watch.observe(el);
    return () => {
      watch.disconnect();
    };
  }, [box, down, layout]);

  return {
    at,
    kept,
    go: (to: number) => {
      const el = box.current;
      if (!el || to < 0 || to >= count) return;
      if (kept.current !== to) onAt?.(to);
      kept.current = to;
      setAt(to);
      aim.current = { to, until: Date.now() + 800 };
      scroll(el, down ? { top: to * el.clientHeight } : { left: to * el.clientWidth }, smooth());
    },
    onScroll: () => {
      const el = box.current;
      const size = el ? (down ? el.clientHeight : el.clientWidth) : 0;
      if (!el || size === 0) return;
      const now = Math.round((down ? el.scrollTop : el.scrollLeft) / size);
      const aimed = aim.current;
      if (aimed && now !== aimed.to && Date.now() < aimed.until) return;
      aim.current = null;
      if (kept.current !== now) onAt?.(now);
      kept.current = now;
      setAt(now);
    },
    /** Puts it on a page at once, with nobody told: it was moved from outside. */
    jump: (to: number) => {
      const el = box.current;
      kept.current = to;
      setAt(to);
      aim.current = null;
      if (!el) return;
      if (down) el.scrollTop = to * el.clientHeight;
      else el.scrollLeft = to * el.clientWidth;
    },
    /** A finger or a wheel takes over from `go`. */
    taken: () => {
      aim.current = null;
    },
  };
}

/** The room the pictures have: the pages' box, in pixels. */
interface Room {
  wide: number;
  tall: number;
}

/** Kept beside a picture's height for its name above it, or for Before and After under it. */
const UNDER = 88;
/** Narrower than this is a phone: one picture at a time. */
const PHONE = 640;
/** How much larger a tap or the Zoom button makes a picture, and the most a pinch does. */
const ZOOM = 2.5;
const MOST = 4;

/** The picture that is larger than it fits, and by how much. */
interface Zoomed {
  url: string;
  scale: number;
}

/**
 * Whether a screen's pictures are shown one at a time, not side by side. On a phone always. On a
 * computer when side by side would make any of them much smaller than it would be alone: phone
 * screens are tall and lose nothing next to each other, while two screenshots of a computer in
 * a laptop's window would be half their size and hard to read.
 */
function oneAtATime(room: Room | null, shapes: readonly (number | undefined)[]): boolean {
  if (!room || room.wide === 0 || shapes.length < 2) return false;
  if (room.wide < PHONE) return true;
  const high = room.tall - UNDER;
  const share = (room.wide - (shapes.length + 2) * 16) / shapes.length;
  return shapes.some((shape) => {
    if (shape === undefined) return false;
    const alone = Math.min(room.wide - 24, high * shape);
    return Math.min(share, high * shape) < alone * 0.75;
  });
}

/**
 * One picture. As tall as the page allows, so a before and its after are the same size whatever
 * size their files are; alone no wider than the page, beside others no wider than its share of
 * the row. Its shape is known once it has loaded.
 */
function Picture({
  shot,
  beside,
  alone,
  shape,
  onShape,
  scale,
  onScale,
}: {
  shot: ScreenShot;
  /** How many pictures its screen has. */
  beside: number;
  /** Shown one at a time: it has the page's whole width. */
  alone: boolean;
  shape: number | undefined;
  onShape: (shape: number) => void;
  /** How much larger than it fits it is shown: 1 is as it fits. */
  scale: number;
  /** Makes it larger or smaller; none where it stands beside another. */
  onScale: ((scale: number) => void) | undefined;
}) {
  const box = useRef<HTMLDivElement | null>(null);
  const picture = useRef<HTMLImageElement | null>(null);
  // What a change of size is about: a place in the picture, as parts of its width and height,
  // that stays under the same place in its box (the finger, or between two fingers).
  const about = useRef<{ fx: number; fy: number; px: number; py: number } | null>(null);
  const was = useRef(1);
  const pinch = useRef<{ apart: number; scale: number } | null>(null);

  const zoomAt = (to: number, x: number, y: number) => {
    const frame = box.current?.getBoundingClientRect();
    const within = picture.current?.getBoundingClientRect();
    if (!onScale) return;
    if (frame && within && within.width > 0 && within.height > 0) {
      about.current = {
        fx: Math.min(1, Math.max(0, (x - within.left) / within.width)),
        fy: Math.min(1, Math.max(0, (y - within.top) / within.height)),
        px: x - frame.left,
        py: y - frame.top,
      };
    }
    onScale(to);
  };

  // Once it is laid out at its new size, its box is scrolled so the place stays where it was.
  // Made larger by the button, with no place said, it is its middle that shows.
  useLayoutEffect(() => {
    const frame = box.current;
    const within = picture.current;
    const place = about.current;
    const before = was.current;
    about.current = null;
    was.current = scale;
    if (!frame || !within || scale <= 1) return;
    if (place) {
      frame.scrollLeft = within.offsetLeft + place.fx * within.offsetWidth - place.px;
      frame.scrollTop = within.offsetTop + place.fy * within.offsetHeight - place.py;
    } else if (before <= 1) {
      frame.scrollLeft = (frame.scrollWidth - frame.clientWidth) / 2;
      frame.scrollTop = (frame.scrollHeight - frame.clientHeight) / 2;
    }
  }, [scale]);

  // Two fingers moved apart or together make it larger or smaller, about the place between
  // them. The browser's own pinch would make the whole viewer larger, buttons and all.
  useEffect(() => {
    const frame = box.current;
    if (!frame || !onScale) return;
    const spread = (touches: TouchList) => {
      const one = touches[0];
      const two = touches[1];
      if (touches.length !== 2 || !one || !two) return null;
      return {
        apart: Math.hypot(one.clientX - two.clientX, one.clientY - two.clientY),
        x: (one.clientX + two.clientX) / 2,
        y: (one.clientY + two.clientY) / 2,
      };
    };
    const onStart = (event: TouchEvent) => {
      const fingers = spread(event.touches);
      pinch.current = fingers && fingers.apart > 0 ? { apart: fingers.apart, scale } : null;
    };
    const onMove = (event: TouchEvent) => {
      const from = pinch.current;
      const fingers = spread(event.touches);
      if (!from || !fingers) return;
      event.preventDefault();
      const to = (from.scale * fingers.apart) / from.apart;
      zoomAt(Math.min(MOST, Math.max(1, to)), fingers.x, fingers.y);
    };
    const onEnd = (event: TouchEvent) => {
      if (event.touches.length >= 2) return;
      // Let go a hair larger than it fits, it would look as it fits and not swipe.
      if (pinch.current && scale > 1 && scale < 1.1) onScale(1);
      pinch.current = null;
    };
    const still = (event: Event) => {
      event.preventDefault();
    };
    frame.addEventListener('touchstart', onStart, { passive: true });
    frame.addEventListener('touchmove', onMove, { passive: false });
    frame.addEventListener('touchend', onEnd);
    frame.addEventListener('touchcancel', onEnd);
    // Safari's own name for a pinch.
    frame.addEventListener('gesturestart', still);
    return () => {
      frame.removeEventListener('touchstart', onStart);
      frame.removeEventListener('touchmove', onMove);
      frame.removeEventListener('touchend', onEnd);
      frame.removeEventListener('touchcancel', onEnd);
      frame.removeEventListener('gesturestart', still);
    };
  });

  const tall = `calc((100cqh - ${String(UNDER)}px) * ${String(shape ?? 1)})`;
  const fits = alone
    ? `min(calc(100cqw - 1.5rem), ${tall})`
    : `min(calc((100cqw - ${String(beside + 2)}rem) / ${String(beside)}), ${tall})`;
  const style: CSSProperties | undefined =
    shape === undefined
      ? undefined
      : {
          width: scale > 1 ? `calc(${fits} * ${String(scale)})` : fits,
          aspectRatio: String(shape),
        };
  const image = (
    // biome-ignore lint/a11y/useKeyWithClickEvents: a tap on the picture is the quick way; the Zoom button under it is the named one.
    <img
      ref={picture}
      src={shot.url}
      alt={shot.label}
      draggable={false}
      onLoad={(event) => {
        const { naturalWidth, naturalHeight } = event.currentTarget;
        if (naturalWidth > 0 && naturalHeight > 0) onShape(naturalWidth / naturalHeight);
      }}
      onClick={
        onScale
          ? (event) => {
              if (scale > 1) onScale(1);
              else zoomAt(ZOOM, event.clientX, event.clientY);
            }
          : undefined
      }
      style={style}
      className={`h-auto select-none rounded-[8px] shadow-[0_18px_48px_rgba(0,0,0,.5)] ${
        shape === undefined ? 'w-px opacity-0' : ''
      } ${alone ? 'm-auto max-w-none flex-none' : ''} ${
        onScale ? (scale > 1 ? 'cursor-zoom-out' : 'cursor-zoom-in') : ''
      }`}
    />
  );
  return (
    <figure
      className={`m-0 flex flex-none snap-center flex-col items-center gap-2 ${
        alone ? 'h-full w-full' : ''
      }`}
    >
      {/*
        Which it is, above it, where the eye starts. One at a time, a screen's pictures are named
        by the buttons under them instead.
      */}
      {shot.caption && !alone ? (
        <figcaption className="text-center font-semibold text-[1rem] text-white">
          {shot.caption}
        </figcaption>
      ) : null}
      {alone ? (
        // Its box is the whole page: as it fits, the picture stands in its middle; larger, the
        // box scrolls, and a swipe that reaches its edge does not go on to the next screen.
        <div
          ref={box}
          data-zoomed={scale > 1 ? '' : undefined}
          className={`relative flex h-full w-full [touch-action:pan-x_pan-y] ${
            scale > 1 ? 'overflow-auto overscroll-contain [color-scheme:dark]' : 'overflow-hidden'
          }`}
        >
          {image}
        </div>
      ) : (
        image
      )}
    </figure>
  );
}

/**
 * One screen: its pictures side by side, or one at a time in a row that is swiped sideways,
 * with a button for each.
 */
function Page({
  screen,
  side,
  onSide,
  alone,
  shapes,
  onShape,
  zoom,
  onZoom,
  onClose,
}: {
  screen: ShotScreen;
  /**
   * Which picture every screen is on, the before or the after: whoever is looking at the afters
   * and goes to the next screen finds its after, not its before.
   */
  side: number;
  onSide: (side: number) => void;
  /** Its pictures are shown one at a time. */
  alone: boolean;
  shapes: Readonly<Record<string, number>>;
  onShape: (url: string, shape: number) => void;
  /** The picture that is larger than it fits, if one is. */
  zoom: Zoomed | null;
  onZoom: (url: string, scale: number) => void;
  onClose: () => void;
}) {
  const row = useRef<HTMLDivElement | null>(null);
  const mine = Math.min(side, screen.shots.length - 1);
  // A picture on its own, whether its screen has one or shows one at a time, has the page.
  const one = alone || screen.shots.length === 1;
  const across = usePages(row, mine, screen.shots.length, false, one, onSide);
  const { jump, kept } = across;
  useLayoutEffect(() => {
    if (kept.current !== mine) jump(mine);
  }, [mine, jump, kept]);
  const showing = screen.shots[across.at];
  const larger = showing !== undefined && zoom?.url === showing.url && zoom.scale > 1;

  return (
    <section aria-label={screen.name} className="flex h-full snap-start snap-always flex-col">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a tap beside a picture closes, as in the one-picture viewer; the × and Escape are the named ways. */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: as above. */}
      <div
        ref={row}
        data-row
        onScroll={across.onScroll}
        onTouchStart={across.taken}
        onWheel={across.taken}
        onClick={(event) => {
          if (!(event.target instanceof HTMLElement)) return;
          if (!event.target.closest('img, figcaption')) onClose();
        }}
        className={`flex min-h-0 flex-1 items-center [scrollbar-width:none] ${
          one
            ? 'snap-x snap-mandatory overflow-x-auto overscroll-x-contain'
            : 'justify-center gap-4 overflow-x-hidden px-4'
        }`}
      >
        {screen.shots.map((shot) => (
          <Picture
            key={shot.url}
            shot={shot}
            beside={screen.shots.length}
            alone={one}
            shape={shapes[shot.url]}
            onShape={(shape) => {
              onShape(shot.url, shape);
            }}
            scale={zoom?.url === shot.url ? zoom.scale : 1}
            onScale={
              one
                ? (scale) => {
                    onZoom(shot.url, scale);
                  }
                : undefined
            }
          />
        ))}
      </div>
      {one ? (
        <div className="flex items-center justify-center gap-4 px-3 pt-2 pb-3">
          {screen.shots.length > 1 ? (
            // One picture shows at a time: which, and a press for the other. The one showing is
            // filled and ticked: of two, filled or not alone is easy to take the wrong way round.
            <fieldset className="m-0 flex min-w-0 gap-2 border-0 p-0">
              <legend className="sr-only">Which picture of this screen</legend>
              {screen.shots.map((shot, index) => (
                <button
                  key={shot.url}
                  type="button"
                  aria-pressed={across.at === index}
                  onClick={() => {
                    across.go(index);
                  }}
                  className={`flex min-h-12 min-w-28 max-w-[36cqw] items-center justify-center gap-1.5 rounded-full border px-5 font-semibold text-[0.9375rem] ${
                    across.at === index
                      ? 'border-white bg-white text-[#0A1D36]'
                      : 'border-white/50 bg-transparent text-white'
                  }`}
                >
                  {across.at === index ? (
                    <Check className="h-4 w-4 flex-none" aria-hidden="true" />
                  ) : null}
                  <span className="truncate">{shot.caption}</span>
                </button>
              ))}
            </fieldset>
          ) : null}
          {/* The named way to make the picture larger, for whoever does not tap it or pinch. */}
          <button
            type="button"
            aria-label={larger ? 'Zoom out' : 'Zoom in'}
            title={larger ? 'Zoom out' : 'Zoom in'}
            onClick={() => {
              if (showing) onZoom(showing.url, larger ? 1 : ZOOM);
            }}
            className={`grid h-12 w-12 flex-none place-items-center rounded-full border transition-colors ${
              larger
                ? 'border-white bg-white text-[#0A1D36]'
                : 'border-white/50 bg-transparent text-white hover:bg-white/15'
            }`}
          >
            {larger ? (
              <ZoomOut className="h-5 w-5" aria-hidden="true" />
            ) : (
              <ZoomIn className="h-5 w-5" aria-hidden="true" />
            )}
          </button>
        </div>
      ) : null}
    </section>
  );
}

/**
 * How to get to what is not showing, in a line at the foot: a swipe, a wheel and a tap to zoom
 * are not seen until somebody says they are there.
 */
function hint(
  phone: boolean,
  pair: boolean,
  several: boolean,
  zoom: 'no' | 'can' | 'in',
  between: string,
): string {
  if (phone) {
    if (zoom === 'in') return 'Drag to move around the picture. Tap it to zoom out';
    const ways = [
      ...(pair ? [`sideways for ${between}`] : []),
      ...(several ? ['up or down for the other screens'] : []),
    ];
    return [
      ...(zoom === 'can' ? ['Tap or pinch the picture to zoom.'] : []),
      ...(ways.length > 0 ? [`Swipe ${ways.join(', ')}`] : []),
    ].join(' ');
  }
  if (zoom === 'in') {
    return 'Click the picture to zoom out · Scroll, or the arrow keys, to move around it';
  }
  return [
    ...(zoom === 'can' ? ['Click the picture to zoom'] : []),
    ...(pair ? [`Left and right arrow keys for ${between}`] : []),
    ...(several ? ['Scroll, or the up and down arrow keys, for the other screens'] : []),
  ].join(' · ');
}

export function ScreensViewer({
  screens,
  open,
  title,
  between = 'before and after',
  onClose,
}: {
  screens: readonly ShotScreen[];
  /** The screen to open on, and which of its pictures. */
  open: { screen: number; shot: number };
  /** What the change is called. */
  title: string;
  /** What a screen's two pictures are, for the line at the foot: "before and after" unless said. */
  between?: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDivElement | null>(null);
  const track = useRef<HTMLDivElement | null>(null);
  // A picture made larger is small again once another screen or another picture shows.
  const [zoom, setZoom] = useState<Zoomed | null>(null);
  const pages = usePages(track, open.screen, screens.length, true, undefined, () => {
    setZoom(null);
  });
  const { at } = pages;
  const [room, setRoom] = useState<Room | null>(null);
  const [side, setSide] = useState(open.shot);
  // Each picture's width over its height, once it has loaded.
  const [shapes, setShapes] = useState<Record<string, number>>({});

  useLayoutEffect(() => {
    const box = track.current;
    if (!box) return;
    const measure = () => {
      setRoom({ wide: box.clientWidth, tall: box.clientHeight });
    };
    measure();
    if (typeof ResizeObserver !== 'function') return;
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => {
      watch.disconnect();
    };
  }, []);

  useDialogFocus(dialog, track, onClose);
  useStillPage();

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const box = track.current;
      if (!box) return;
      const now = pages.kept.current;
      // A picture made larger is what the arrow keys move.
      const larger = box.querySelector<HTMLElement>('[data-zoomed]');
      if (larger && event.key.startsWith('Arrow')) {
        event.preventDefault();
        const by = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -80 : 80;
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') larger.scrollLeft += by;
        else larger.scrollTop += by;
        return;
      }
      if (event.key === 'ArrowUp' || event.key === 'PageUp') {
        event.preventDefault();
        pages.go(now - 1);
      } else if (event.key === 'ArrowDown' || event.key === 'PageDown') {
        event.preventDefault();
        pages.go(now + 1);
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        // Sideways within the screen where its pictures are one at a time; past its last
        // picture, or where they are side by side, on to the next screen.
        event.preventDefault();
        const by = event.key === 'ArrowLeft' ? -1 : 1;
        const row = box.children[now]?.querySelector<HTMLElement>('[data-row]');
        const spare = row ? row.scrollWidth - row.clientWidth : 0;
        const next = row ? row.scrollLeft + by * row.clientWidth : 0;
        if (row && spare > 1 && next > -1 && next < spare + 1) {
          scroll(row, { left: next }, smooth());
        } else pages.go(now + by);
      }
    }
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  });

  // A mouse wheel turns a notch at a time, far less than a screen, and left to itself the page
  // would spring back to where it was. So a turn of the wheel, or one push on a trackpad, is one
  // screen: the first move of it steps, and what follows it closely is the same turn.
  const wheel = useRef({ last: 0, stepped: 0, size: 0 });
  useEffect(() => {
    const box = track.current;
    if (!box) return;
    function onWheel(event: WheelEvent) {
      const size = Math.abs(event.deltaY);
      // Sideways is a screen's own row; with Control it is the browser's zoom.
      if (event.ctrlKey || size <= Math.abs(event.deltaX)) return;
      // Over a picture made larger, the wheel moves the picture.
      if (event.target instanceof Element && event.target.closest('[data-zoomed]')) return;
      event.preventDefault();
      const now = Date.now();
      const was = wheel.current;
      // A new turn after a pause, or a harder push while a trackpad is still gliding.
      const fresh = now - was.last > 180 || (now - was.stepped > 450 && size > was.size * 1.5 + 4);
      wheel.current = { ...was, last: now, size };
      if (!fresh || size < 4) return;
      wheel.current.stepped = now;
      pages.go(pages.kept.current + (event.deltaY > 0 ? 1 : -1));
    }
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      box.removeEventListener('wheel', onWheel);
    };
  });

  const several = screens.length > 1;
  const apart = screens.map((screen) =>
    oneAtATime(
      room,
      screen.shots.map((shot) => shapes[shot.url]),
    ),
  );
  const here = screens[at];
  const phone = room !== null && room.wide < PHONE;
  // A picture on its own can be made larger: where a screen has one, or shows one at a time.
  const alone = screens.map((screen, index) => apart[index] === true || screen.shots.length === 1);
  const said = hint(
    phone,
    apart[at] === true,
    several,
    alone[at] !== true ? 'no' : zoom !== null && zoom.scale > 1 ? 'in' : 'can',
    between,
  );
  // The line keeps its room on every screen: one that came and went would move the pictures.
  const hinted = several || alone.some(Boolean);
  // Under the screen's name: where it is among the screens, and the change they are of.
  const under = [
    ...(several ? [`Screen ${String(at + 1)} of ${String(screens.length)}`] : []),
    ...(here && here.name !== title ? [title] : []),
  ].join(' · ');

  return (
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={`Screenshots: ${title}`}
      // The page behind is hidden: its words would show through under the pictures' names.
      className="fixed inset-0 z-50 flex flex-col bg-[#0A1D36] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
    >
      {/* One height whatever the name's length: a bar that grew for a long name shrank the
          pictures' room mid-swipe and left the screen it landed on cut off at the top. */}
      <div className="flex h-20 flex-none items-center gap-2 px-3">
        <div aria-live="polite" className="min-w-0 flex-1">
          {/* Two lines on a phone, where the buttons leave a long name half the width. */}
          <p className="line-clamp-2 font-semibold text-[0.9375rem] text-white leading-tight">
            {here?.name}
          </p>
          {under ? (
            <p className="mt-0.5 truncate text-[0.75rem] text-white/75 tabular-nums">{under}</p>
          ) : null}
        </div>
        {several ? (
          <>
            <button
              type="button"
              aria-label="Previous screen"
              title="Previous screen"
              disabled={at === 0}
              onClick={() => {
                pages.go(at - 1);
              }}
              className={ROUND}
            >
              <ChevronUp className="h-6 w-6" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Next screen"
              title="Next screen"
              disabled={at === screens.length - 1}
              onClick={() => {
                pages.go(at + 1);
              }}
              className={ROUND}
            >
              <ChevronDown className="h-6 w-6" aria-hidden="true" />
            </button>
          </>
        ) : null}
        {/* Apart from the others and not their shape: pressed for Next, it would shut it all. */}
        <button
          type="button"
          aria-label="Close"
          title="Close"
          onClick={onClose}
          className="ml-3 grid h-11 w-11 flex-none place-items-center rounded-[10px] border border-white/50 text-white transition-colors hover:bg-white/15"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>
      <div
        ref={track}
        tabIndex={-1}
        onScroll={pages.onScroll}
        onTouchStart={pages.taken}
        className="min-h-0 flex-1 snap-y snap-mandatory overflow-y-auto overscroll-contain outline-none [container-type:size] [scrollbar-width:none]"
      >
        {screens.map((screen, index) => (
          <Page
            key={screen.shots[0]?.url}
            screen={screen}
            side={side}
            onSide={(to) => {
              setSide(to);
              setZoom(null);
            }}
            alone={apart[index] === true}
            shapes={shapes}
            onShape={(url, shape) => {
              setShapes((known) => (known[url] === shape ? known : { ...known, [url]: shape }));
            }}
            zoom={zoom}
            onZoom={(url, scale) => {
              setZoom(scale > 1 ? { url, scale } : null);
            }}
            onClose={onClose}
          />
        ))}
      </div>
      {hinted ? (
        <p
          className={`flex flex-none items-center justify-center px-3 pb-1 text-center text-[0.75rem] text-white/75 leading-tight [text-wrap:balance] ${
            phone ? 'h-10' : 'h-7'
          }`}
        >
          {said}
        </p>
      ) : null}
    </div>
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
  useStillPage();

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'ArrowLeft' && hasPrevious) onStep(index - 1);
      if (event.key === 'ArrowRight' && hasNext) onStep(index + 1);
    }
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [onStep, index, hasPrevious, hasNext]);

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
        {count > 1 ? (
          <button
            type="button"
            aria-label="Previous screenshot"
            disabled={!hasPrevious}
            onClick={() => {
              onStep(index - 1);
            }}
            className={`relative z-10 ${ROUND}`}
          >
            <ChevronLeft className="h-6 w-6" aria-hidden="true" />
          </button>
        ) : null}
        <img
          key={url}
          ref={picture}
          src={url}
          alt={label}
          tabIndex={-1}
          draggable={false}
          className="relative z-10 max-h-full min-w-0 max-w-full select-none rounded-[8px] object-contain shadow-[0_18px_48px_rgba(0,0,0,.5)] outline-none"
        />
        {count > 1 ? (
          <button
            type="button"
            aria-label="Next screenshot"
            disabled={!hasNext}
            onClick={() => {
              onStep(index + 1);
            }}
            className={`relative z-10 ${ROUND}`}
          >
            <ChevronRight className="h-6 w-6" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
