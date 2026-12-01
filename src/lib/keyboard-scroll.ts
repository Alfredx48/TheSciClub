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
 */

const LINE_PX = 40;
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

export function keyboardScroll(event: KeyboardEvent, lastClicked: Element | null): boolean {
  if (!KEYS.has(event.key) || event.defaultPrevented) return false;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  const focused = document.activeElement;
  if (focused?.closest(OWN_KEYS)) return false;
  // The browser scrolls the box focus is in (the page included) by itself.
  if (
    focused &&
    focused !== document.body &&
    scrollingAncestor(focused, document.documentElement)
  ) {
    return false;
  }
  const box = boxToScroll(scope(), lastClicked);
  if (!box) return false;
  const move = moveFor(event.key, box);
  if (!move) return false;
  event.preventDefault();
  const behavior: ScrollBehavior = motionReduced() || event.repeat ? 'instant' : 'smooth';
  if ('by' in move) {
    box.scrollBy({ top: move.by, behavior });
  } else {
    // A chat scrolled from the bottom (column-reverse) counts its top as
    // negative; going past either end stops at it, so both kinds are right.
    box.scrollTo({ top: move.to === 'top' ? -box.scrollHeight : box.scrollHeight, behavior });
  }
  return true;
}

export function useKeyboardScroll(): void {
  useEffect(() => {
    let lastClicked: Element | null = null;
    function onPointer(event: PointerEvent) {
      lastClicked = event.target instanceof Element ? event.target : null;
    }
    function onKey(event: KeyboardEvent) {
      keyboardScroll(event, lastClicked?.isConnected ? lastClicked : null);
    }
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}
