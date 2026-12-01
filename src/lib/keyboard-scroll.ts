import { useEffect } from 'react';
import { motionReduced } from '@/lib/accessibility';

/**
 * Home, End, Page Up, Page Down and the up and down arrows scroll the screen.
 *
 * A browser scrolls with those keys only the box that holds focus, or the page.
 * Here the page never scrolls: each screen scrolls a box of its own inside
 * <main>, and a route change puts focus on <main> itself (RouteChange in
 * App.tsx), which is outside that box. So the keys did nothing until a member
 * clicked into the list.
 *
 * Where focus already sits in a box that scrolls, the browser's own keys are
 * left to it. Otherwise the keys scroll the box last clicked in, or else the
 * screen's largest scrolling box, inside the open sheet when there is one.
 * Never while typing, or in a control that has its own use for the keys (a
 * list of suggestions, the tabs, a slider, the map, the photograph viewer).
 *
 * An arrow held down glides at a steady speed until it is let go, rather
 * than jumping a step at each of the keyboard's repeats, which read as choppy
 * (2026-12-01).
 */

/** One arrow press. 60 rather than the browser's 40 (2026-12-01: a little further). */
export const LINE_PX = 60;
/** A held arrow, in pixels a second: about what the repeats came to. */
const GLIDE_PX_PER_S = LINE_PX * 25;
/** At most this much of a frame's time is moved for, so a stall does not leap. */
const LONGEST_FRAME_MS = 50;
const PAGE_SHARE = 0.875;

const OWN_KEYS =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), ' +
  'canvas, iframe, video, audio, .maplibregl-map, .leaflet-container, ' +
  '[role="listbox"], [role="option"], [role="menu"], [role="menuitem"], ' +
  '[role="combobox"], [role="slider"], [role="spinbutton"], [role="tablist"], ' +
  '[role="tab"], [role="radiogroup"], [role="radio"], [role="grid"], ' +
  '[role="tree"], [role="application"]';

type Move = { by: number } | { to: 'top' | 'bottom' };

function moveFor(key: string, box: HTMLElement): Move | null {
  const page = Math.max(LINE_PX, box.clientHeight * PAGE_SHARE);
  switch (key) {
    case 'ArrowDown':
      return { by: LINE_PX };
    case 'ArrowUp':
      return { by: -LINE_PX };
    case 'PageDown':
      return { by: page };
    case 'PageUp':
      return { by: -page };
    case 'Home':
      return { to: 'top' };
    case 'End':
      return { to: 'bottom' };
    default:
      return null;
  }
}

const KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End']);

/** A box that scrolls up and down and has more than it shows. */
export function scrollsVertically(element: Element): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  if (element.scrollHeight <= element.clientHeight + 1) return false;
  if (element === document.scrollingElement) return true;
  const { overflowY } = getComputedStyle(element);
  return overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
}

function shown(element: HTMLElement): boolean {
  return element.isConnected && element.clientHeight > 0 && element.getClientRects().length > 0;
}

function scrollingAncestor(from: Element | null, within: Element): HTMLElement | null {
  for (let node = from; node && within.contains(node); node = node.parentElement) {
    if (scrollsVertically(node) && shown(node)) return node;
  }
  return null;
}

/** The open sheet nearest the front, or the screen. */
function scope(): Element {
  const sheets = document.querySelectorAll('[aria-modal="true"], dialog[open]');
  return sheets[sheets.length - 1] ?? document.querySelector('main') ?? document.body;
}

/** The box the keys should move, when the browser would move none. */
export function boxToScroll(within: Element, lastClicked: Element | null): HTMLElement | null {
  const clicked = scrollingAncestor(lastClicked, within);
  if (clicked) return clicked;
  let best: HTMLElement | null = null;
  let bestArea = 0;
  for (const element of within.querySelectorAll('*')) {
    if (!scrollsVertically(element) || !shown(element)) continue;
    const area = element.clientHeight * element.clientWidth;
    if (area > bestArea) {
      best = element;
      bestArea = area;
    }
  }
  return best;
}

function isArrow(key: string): boolean {
  return key === 'ArrowDown' || key === 'ArrowUp';
}

/**
 * Scrolls for one of the keys, and returns the box it moved, or null when the
 * key is not ours. A held arrow's repeats move nothing here: the box is
 * returned for useKeyboardScroll to glide.
 */
export function keyboardScroll(
  event: KeyboardEvent,
  lastClicked: Element | null,
): HTMLElement | null {
  if (!KEYS.has(event.key) || event.defaultPrevented) return null;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  const focused = document.activeElement;
  if (focused?.closest(OWN_KEYS)) return null;
  // The browser scrolls the box focus is in (the page included) by itself.
  if (
    focused &&
    focused !== document.body &&
    scrollingAncestor(focused, document.documentElement)
  ) {
    return null;
  }
  const box = boxToScroll(scope(), lastClicked);
  if (!box) return null;
  const move = moveFor(event.key, box);
  if (!move) return null;
  event.preventDefault();
  if (event.repeat && isArrow(event.key)) return box;
  const behavior: ScrollBehavior = motionReduced() || event.repeat ? 'instant' : 'smooth';
  if ('by' in move) {
    box.scrollBy({ top: move.by, behavior });
  } else {
    // A chat scrolled from the bottom (column-reverse) counts its top as
    // negative; going past either end stops at it, so both kinds are right.
    box.scrollTo({ top: move.to === 'top' ? -box.scrollHeight : box.scrollHeight, behavior });
  }
  return box;
}

/** A steady scroll of one box, one way, until stopped. */
function glide(box: HTMLElement, down: boolean): () => void {
  let frame = 0;
  let last: number | null = null;
  const step = (now: number) => {
    const elapsed = last === null ? 16 : Math.min(now - last, LONGEST_FRAME_MS);
    last = now;
    // scrollTop, not scrollBy: it stops a smooth scroll still under way
    // from the first press, rather than fighting it.
    box.scrollTop += ((down ? 1 : -1) * GLIDE_PX_PER_S * elapsed) / 1000;
    frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => {
    cancelAnimationFrame(frame);
  };
}

export function useKeyboardScroll(): void {
  useEffect(() => {
    let lastClicked: Element | null = null;
    let gliding: { key: string; stop: () => void } | null = null;
    function stopGliding() {
      gliding?.stop();
      gliding = null;
    }
    function onPointer(event: PointerEvent) {
      lastClicked = event.target instanceof Element ? event.target : null;
    }
    function onKey(event: KeyboardEvent) {
      if (gliding && event.key !== gliding.key) stopGliding();
      const box = keyboardScroll(event, lastClicked?.isConnected ? lastClicked : null);
      if (box && event.repeat && isArrow(event.key) && !gliding) {
        gliding = { key: event.key, stop: glide(box, event.key === 'ArrowDown') };
      }
    }
    function onKeyUp(event: KeyboardEvent) {
      if (gliding?.key === event.key) stopGliding();
    }
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    // A key let go in another window sends no keyup here.
    window.addEventListener('blur', stopGliding);
    return () => {
      stopGliding();
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', stopGliding);
    };
  }, []);
}
