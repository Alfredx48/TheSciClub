import type { TrialHeatmapScreen, TrialPoint } from '@/lib/trial-contract';
import { isEditorTarget } from './replay';

/**
 * Coordinate-only heatmap collector for the three approved screens
 * (/home, /events, /events/:id). Never reads DOM text, attributes, or URLs.
 */

const MAX_POINTS = 500;
const MAX_POS = 1_000_000;
const MOVE_THROTTLE_MS = 500;
const RAGE_WINDOW_MS = 1000;
const RAGE_RADIUS_PX = 30;
const DEAD_CLICK_WINDOW_MS = 1000;

function clampPos(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(MAX_POS, Math.round(n)));
}

function clampSize(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(16384, Math.round(n)));
}

/**
 * Walk ancestors of `target` to distinguish fixed/sticky UI from flowing
 * content and sum actual inner scroll-container offsets (e.g. overflow-y-auto
 * shells on Home and Events) plus window scroll.
 */
function targetScrollContext(target: EventTarget | null): {
  targetFixed: boolean;
  scrollX: number;
  scrollY: number;
} {
  let node = target instanceof Element ? target : null;
  let scrollX = 0;
  let scrollY = 0;
  while (node && node !== document.documentElement) {
    try {
      const pos = getComputedStyle(node).position;
      if (pos === 'fixed' || pos === 'sticky') {
        return { targetFixed: true, scrollX: 0, scrollY: 0 };
      }
    } catch {
      return {
        targetFixed: false,
        scrollX: typeof window !== 'undefined' ? window.scrollX : 0,
        scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
      };
    }
    if (node !== document.body) {
      scrollX += node.scrollLeft;
      scrollY += node.scrollTop;
    }
    node = node.parentElement;
  }
  return {
    targetFixed: false,
    scrollX: scrollX + (typeof window !== 'undefined' ? window.scrollX : 0),
    scrollY: scrollY + (typeof window !== 'undefined' ? window.scrollY : 0),
  };
}

function isDeadClickCandidate(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName.toLowerCase();
  if (
    tag === 'html' ||
    tag === 'body' ||
    tag === 'main' ||
    tag === 'input' ||
    tag === 'textarea' ||
    tag === 'select' ||
    tag === 'label'
  ) {
    return false;
  }
  return true;
}

interface PendingDeadClick {
  timer: ReturnType<typeof setTimeout>;
  screen: TrialHeatmapScreen;
  href: string;
  target: EventTarget | null;
  scrollX: number;
  scrollY: number;
  x: number;
  y: number;
  targetFixed: boolean;
  mutated: boolean;
}

export interface HeatmapSnapshot {
  screen: TrialHeatmapScreen;
  points: TrialPoint[];
  width: number;
  height: number;
}

export class TrialHeatmapCollector {
  private screen: TrialHeatmapScreen | null = null;
  private points: TrialPoint[] = [];
  private batchWidth = 390;
  private batchHeight = 844;
  private lastMoveAt = 0;
  private recentClicks: { x: number; y: number; at: number }[] = [];
  private pendingDeadClicks = new Set<PendingDeadClick>();
  private deadObserver: MutationObserver | null = null;
  private paused = () => false;
  private onFlush: (snapshot: HeatmapSnapshot) => void;
  private listening = false;

  constructor(onFlush: (snapshot: HeatmapSnapshot) => void, isPaused: () => boolean) {
    this.onFlush = onFlush;
    this.paused = isPaused;
  }

  start(screen: TrialHeatmapScreen): void {
    if (this.screen && this.screen !== screen) {
      this.flush();
      this.clearClickState();
    }
    this.screen = screen;
    if (!this.listening && typeof document !== 'undefined') {
      document.addEventListener('click', this.handleClick, { capture: true, passive: true });
      document.addEventListener('mousemove', this.handleMove, { capture: true, passive: true });
      if (typeof window !== 'undefined') {
        window.addEventListener('resize', this.handleResize, { passive: true });
      }
      this.listening = true;
    }
  }

  stop(discard = false): void {
    this.clearClickState();
    if (discard) {
      this.points = [];
    } else {
      this.flush();
    }
    this.screen = null;
    if (this.listening && typeof document !== 'undefined') {
      document.removeEventListener('click', this.handleClick, { capture: true });
      document.removeEventListener('mousemove', this.handleMove, { capture: true });
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', this.handleResize);
      }
      this.listening = false;
    }
  }

  flush(): void {
    if (!this.screen || this.points.length === 0) return;
    const snapshot: HeatmapSnapshot = {
      screen: this.screen,
      points: this.points.splice(0, MAX_POINTS),
      width: this.batchWidth,
      height: this.batchHeight,
    };
    this.onFlush(snapshot);
  }

  private clearClickState(): void {
    this.recentClicks = [];
    for (const pending of this.pendingDeadClicks) {
      clearTimeout(pending.timer);
    }
    this.pendingDeadClicks.clear();
    if (this.deadObserver) {
      this.deadObserver.disconnect();
      this.deadObserver = null;
    }
  }

  private ensureDeadObserver(): void {
    if (
      this.deadObserver ||
      typeof MutationObserver === 'undefined' ||
      typeof document === 'undefined'
    )
      return;
    this.deadObserver = new MutationObserver(() => {
      for (const pending of this.pendingDeadClicks) {
        pending.mutated = true;
      }
    });
    this.deadObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
    });
  }

  private scheduleDeadClickCheck(
    target: EventTarget | null,
    x: number,
    y: number,
    targetFixed: boolean,
    scrollX: number,
    scrollY: number,
  ): void {
    if (!this.screen || !isDeadClickCandidate(target)) return;
    const entry: PendingDeadClick = {
      timer: setTimeout(() => {
        if (this.deadObserver && this.deadObserver.takeRecords().length > 0) {
          for (const pending of this.pendingDeadClicks) {
            pending.mutated = true;
          }
        }
        this.pendingDeadClicks.delete(entry);
        if (this.pendingDeadClicks.size === 0 && this.deadObserver) {
          this.deadObserver.disconnect();
          this.deadObserver = null;
        }
        if (!this.listening || this.screen !== entry.screen || this.paused() || entry.mutated) {
          return;
        }
        const currentHref = typeof location !== 'undefined' ? location.href : '';
        if (currentHref !== entry.href) return;
        const afterScroll = targetScrollContext(entry.target);
        if (afterScroll.scrollX !== entry.scrollX || afterScroll.scrollY !== entry.scrollY) {
          return;
        }
        if (typeof window !== 'undefined' && window.getSelection()?.type === 'Range') return;
        this.push({ x: entry.x, y: entry.y, type: 'deadclick', target_fixed: entry.targetFixed });
      }, DEAD_CLICK_WINDOW_MS),
      screen: this.screen,
      href: typeof location !== 'undefined' ? location.href : '',
      target,
      scrollX,
      scrollY,
      x,
      y,
      targetFixed,
      mutated: false,
    };
    this.pendingDeadClicks.add(entry);
    this.ensureDeadObserver();
  }

  private push(point: TrialPoint): void {
    if (!this.screen || this.paused()) return;
    if (this.points.length === 0) {
      this.batchWidth = clampSize(typeof window !== 'undefined' ? window.innerWidth : 390);
      this.batchHeight = clampSize(typeof window !== 'undefined' ? window.innerHeight : 844);
    }
    this.points.push(point);
    if (this.points.length >= MAX_POINTS) this.flush();
  }

  private readonly handleResize = (): void => {
    this.clearClickState();
    this.flush();
  };

  private readonly handleClick = (event: MouseEvent): void => {
    if (!this.screen || this.paused() || isEditorTarget(event.target)) return;
    const { targetFixed, scrollX, scrollY } = targetScrollContext(event.target);
    const x = clampPos(event.clientX + scrollX);
    const y = clampPos(event.clientY + scrollY);
    const now = Date.now();

    // Always record the regular click; rageclick and deadclick are additional signals.
    this.push({ x, y, type: 'click', target_fixed: targetFixed });

    this.recentClicks = this.recentClicks.filter(
      (c) => now - c.at <= RAGE_WINDOW_MS && Math.hypot(c.x - x, c.y - y) <= RAGE_RADIUS_PX,
    );
    this.recentClicks.push({ x, y, at: now });
    if (this.recentClicks.length >= 3) {
      this.push({ x, y, type: 'rageclick', target_fixed: targetFixed });
    }

    this.scheduleDeadClickCheck(event.target, x, y, targetFixed, scrollX, scrollY);
  };

  private readonly handleMove = (event: MouseEvent): void => {
    if (!this.screen || this.paused() || isEditorTarget(event.target)) return;
    const now = Date.now();
    if (now - this.lastMoveAt < MOVE_THROTTLE_MS) return;
    this.lastMoveAt = now;
    const { targetFixed, scrollX, scrollY } = targetScrollContext(event.target);
    const x = clampPos(event.clientX + scrollX);
    const y = clampPos(event.clientY + scrollY);
    this.push({ x, y, type: 'mousemove', target_fixed: targetFixed });
  };
}
