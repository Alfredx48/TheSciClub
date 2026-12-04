import { useEffect, useState } from 'react';

/** How far ahead of what is on screen a photograph starts loading: about two phone screens. */
const AHEAD_PX = 1500;

/** The pane an element scrolls in, or null where the page itself scrolls. */
function scrollPane(element: Element): Element | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    // Fast-path common Tailwind scroll containers without triggering style recalc.
    const classes = parent.classList;
    if (
      classes.contains('overflow-y-auto') ||
      classes.contains('overflow-auto') ||
      classes.contains('overflow-y-scroll') ||
      classes.contains('overflow-scroll')
    ) {
      return parent;
    }
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return null;
}

interface ObserverPool {
  ctor: typeof IntersectionObserver;
  observer: IntersectionObserver;
  callbacks: Map<Element, () => void>;
}

// One shared IntersectionObserver per scroll container (and one for window)
// instead of creating a separate native observer for every card and photo.
const rootPools = new WeakMap<Element, ObserverPool>();
let windowPool: ObserverPool | null = null;

function getPool(root: Element | null): ObserverPool {
  const existing = root ? rootPools.get(root) : windowPool;
  if (existing?.ctor === IntersectionObserver) return existing;
  const callbacks = new Map<Element, () => void>();
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const target = (entry as { target?: Element }).target;
        const hit = target
          ? callbacks.get(target)
          : callbacks.size === 1
            ? callbacks.values().next().value
            : undefined;
        hit?.();
      }
    },
    { root, rootMargin: `${AHEAD_PX}px 0px` },
  );
  const pool: ObserverPool = { ctor: IntersectionObserver, observer, callbacks };
  if (root) rootPools.set(root, pool);
  else windowPool = pool;
  return pool;
}

function unobserveFromPool(root: Element | null, pool: ObserverPool, element: Element): void {
  pool.callbacks.delete(element);
  if (typeof pool.observer.unobserve === 'function') pool.observer.unobserve(element);
  if (pool.callbacks.size === 0) {
    pool.observer.disconnect();
    if (root) {
      if (rootPools.get(root) === pool) rootPools.delete(root);
    } else if (windowPool === pool) {
      windowPool = null;
    }
  }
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
    const root = scrollPane(element);
    const pool = getPool(root);
    pool.callbacks.set(element, () => {
      setNear(true);
    });
    pool.observer.observe(element);
    return () => {
      unobserveFromPool(root, pool, element);
    };
  }, [element, near]);
  return [setElement, near];
}
