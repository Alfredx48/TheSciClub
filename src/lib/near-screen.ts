import { useEffect, useState } from 'react';

/** How far ahead of what is on screen a photograph starts loading: about two phone screens. */
const AHEAD_PX = 1500;

/** The pane an element scrolls in, or null where the page itself scrolls. */
function scrollPane(element: Element): Element | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return null;
}

/**
 * True once the element given to the ref comes within two screens or so of
 * view, and from then on. Between the two ways photographs have loaded: the
 * browser's own lazy loading waited until one was all but on screen, so it
 * drew in under the reader's eyes (the owner, 2026-11-22); loading them all at
 * once asked the photo store for about five times as much, and some requests
 * failed in the load tests (the owner, 2026-11-28). It watches the pane the
 * element scrolls in, because a margin round the window does not reach inside
 * one. Where it cannot tell, the answer stays false and the browser's lazy
 * loading is what happens.
 */
export function useNearScreen(): [(element: Element | null) => void, boolean] {
  const [element, setElement] = useState<Element | null>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near || !element || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setNear(true);
      },
      { root: scrollPane(element), rootMargin: `${AHEAD_PX}px 0px` },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, [element, near]);
  return [setElement, near];
}
