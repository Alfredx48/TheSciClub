import type { TrialHeatmapArea, TrialHeatmapPart, TrialPoint } from '@/lib/trial-contract';
import { findActiveScroller, isEditorTarget } from './replay';

/**
 * Coordinate-only heatmap collector for the screens in trialHeatmapScreens, and,
 * for clicks alone, the parts in trialHeatmapParts.
 * Never sends DOM text, attributes, or URLs.
 */

// A batch over TRIAL_MAX_BATCH_BYTES is dropped whole: 400 of the longest points fit.
const MAX_POINTS = 400;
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
 * Where a point belongs on the page. Content inside the screen's scroller is
 * placed by how far that scroller has moved, never by a sideways carousel or a
 * smaller scroller inside it, which would put points past the edge of the page.
 * Fixed and sticky parts, and the tab bar and headers the app keeps beside its
 * scroller, stay where they were on the screen.
 */
function placeOnPage(target: EventTarget | null): {
  targetFixed: boolean;
  scrollX: number;
  scrollY: number;
} {
  const moving = { targetFixed: false, scrollX: window.scrollX, scrollY: window.scrollY };
  if (!(target instanceof Element)) return moving;
  let outermostScrolled = 0;
  for (
    let node: Element | null = target;
    node && node !== document.body && node !== document.documentElement;
    node = node.parentElement
  ) {
    const { position } = getComputedStyle(node);
    if (position === 'fixed' || position === 'sticky') {
      return { targetFixed: true, scrollX: 0, scrollY: 0 };
    }
    if (node.scrollTop > 0) outermostScrolled = node.scrollTop;
  }
  const scroller = findActiveScroller();
  if (scroller && !scroller.contains(target)) {
    return { targetFixed: true, scrollX: 0, scrollY: 0 };
  }
  moving.scrollY += scroller ? scroller.scrollTop : outermostScrolled;
  return moving;
}

/** Links that open outside the page, and players, answer without changing it. */
const ANSWERS_ELSEWHERE =
  'a[target="_blank"],a[download],a[href^="mailto:"],a[href^="tel:"],a[href^="sms:"],video,audio';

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
  return target.closest(ANSWERS_ELSEWHERE) === null;
}

interface PendingDeadClick {
  timer: ReturnType<typeof setTimeout>;
  screen: TrialHeatmapArea;
  href: string;
  target: EventTarget | null;
  x: number;
  y: number;
  targetFixed: boolean;
  answered: boolean;
}

export interface HeatmapSnapshot {
  screen: TrialHeatmapArea;
  points: TrialPoint[];
  width: number;
  height: number;
}

export class TrialHeatmapCollector {
  private screen: TrialHeatmapArea | null = null;
  /** Set while only marked parts of the page count: which one a click is in. */
  private partOf: ((target: EventTarget | null) => TrialHeatmapPart | null) | null = null;
  private points: TrialPoint[] = [];
  private batchWidth = 390;
  private batchHeight = 844;
  private lastMoveAt = 0;
  private recentClicks: { x: number; y: number; at: number }[] = [];
  private burstReported = false;
  private lastClickTarget: EventTarget | null = null;
  private pendingDeadClicks = new Set<PendingDeadClick>();
  private deadObserver: MutationObserver | null = null;
  private paused = () => false;
  private onFlush: (snapshot: HeatmapSnapshot) => void;
  private listening = false;

  constructor(onFlush: (snapshot: HeatmapSnapshot) => void, isPaused: () => boolean) {
    this.onFlush = onFlush;
    this.paused = isPaused;
  }

  start(screen: TrialHeatmapArea): void {
    if (this.screen && this.screen !== screen) {
      this.flush();
      this.clearClickState();
    }
    this.partOf = null;
    this.screen = screen;
    this.listen();
  }

  /** Clicks alone, in the parts `partOf` names. Nothing is kept of any other. */
  startParts(partOf: (target: EventTarget | null) => TrialHeatmapPart | null): void {
    if (this.partOf === null) this.stop(false);
    this.partOf = partOf;
    this.listen();
  }

  private listen(): void {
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
    this.partOf = null;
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
    this.burstReported = false;
    this.lastClickTarget = null;
    for (const pending of this.pendingDeadClicks) {
      clearTimeout(pending.timer);
    }
    this.pendingDeadClicks.clear();
    this.stopWatchingAnswers();
  }

  private stopWatchingAnswers(): void {
    if (!this.deadObserver) return;
    this.deadObserver.disconnect();
    this.deadObserver = null;
    window.removeEventListener('scroll', this.markAnswered, { capture: true });
    window.removeEventListener('blur', this.markAnswered);
    document.removeEventListener('visibilitychange', this.markAnswered);
  }

  /** The page did something, so no click still waiting was dead. */
  private readonly markAnswered = (): void => {
    for (const pending of this.pendingDeadClicks) pending.answered = true;
  };

  private ensureDeadObserver(): void {
    if (
      this.deadObserver ||
      typeof MutationObserver === 'undefined' ||
      typeof document === 'undefined'
    )
      return;
    this.deadObserver = new MutationObserver(this.markAnswered);
    this.deadObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
    // Anything scrolling (a tab pressed to go back to the top), the phone's own
    // share sheet or another window taking over are answers too.
    window.addEventListener('scroll', this.markAnswered, { capture: true, passive: true });
    window.addEventListener('blur', this.markAnswered);
    document.addEventListener('visibilitychange', this.markAnswered);
  }

  private scheduleDeadClickCheck(
    target: EventTarget | null,
    x: number,
    y: number,
    targetFixed: boolean,
  ): void {
    if (!this.screen || !isDeadClickCandidate(target)) return;
    // Pressing the same dead thing again and again is one dead click, and a rage click.
    for (const pending of this.pendingDeadClicks) {
      if (pending.target === target && !pending.answered) return;
    }
    const entry: PendingDeadClick = {
      timer: setTimeout(() => {
        if (this.deadObserver && this.deadObserver.takeRecords().length > 0) this.markAnswered();
        this.pendingDeadClicks.delete(entry);
        if (this.pendingDeadClicks.size === 0) this.stopWatchingAnswers();
        if (!this.listening || this.screen !== entry.screen || this.paused() || entry.answered) {
          return;
        }
        const currentHref = typeof location !== 'undefined' ? location.href : '';
        if (currentHref !== entry.href) return;
        if (typeof window !== 'undefined' && window.getSelection()?.type === 'Range') return;
        this.push({ x: entry.x, y: entry.y, type: 'deadclick', target_fixed: entry.targetFixed });
      }, DEAD_CLICK_WINDOW_MS),
      screen: this.screen,
      href: typeof location !== 'undefined' ? location.href : '',
      target,
      x,
      y,
      targetFixed,
      answered: false,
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
    if (!this.listening || this.paused() || isEditorTarget(event.target)) return;
    const { target } = event;
    if (this.partOf) {
      const part = this.partOf(target);
      if (part === null) return;
      if (part !== this.screen) {
        this.flush();
        this.clearClickState();
        this.screen = part;
      }
    }
    // Pressing a label sends a second click to its checkbox: one press, one point.
    const label =
      this.lastClickTarget instanceof Element ? this.lastClickTarget.closest('label') : null;
    this.lastClickTarget = target;
    if (label && label !== target && label.control === target) return;

    let { clientX, clientY } = event;
    if (event.detail === 0 && clientX === 0 && clientY === 0) {
      // A keyboard or a script presses at 0,0, the page's corner: use the control's middle.
      const rect = target instanceof Element ? target.getBoundingClientRect() : null;
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      clientX = rect.left + rect.width / 2;
      clientY = rect.top + rect.height / 2;
    }
    const { targetFixed, scrollX, scrollY } = placeOnPage(target);
    const x = clampPos(clientX + scrollX);
    const y = clampPos(clientY + scrollY);
    const now = Date.now();

    // Always record the regular click; rageclick and deadclick are additional signals.
    this.push({ x, y, type: 'click', target_fixed: targetFixed });

    this.recentClicks = this.recentClicks.filter(
      (c) => now - c.at <= RAGE_WINDOW_MS && Math.hypot(c.x - x, c.y - y) <= RAGE_RADIUS_PX,
    );
    if (this.recentClicks.length === 0) this.burstReported = false;
    this.recentClicks.push({ x, y, at: now });
    // Once for a burst, however long somebody keeps pressing.
    if (this.recentClicks.length >= 3 && !this.burstReported) {
      this.burstReported = true;
      this.push({ x, y, type: 'rageclick', target_fixed: targetFixed });
    }

    this.scheduleDeadClickCheck(target, x, y, targetFixed);
  };

  private readonly handleMove = (event: MouseEvent): void => {
    if (!this.screen || this.partOf || this.paused() || isEditorTarget(event.target)) return;
    const now = Date.now();
    if (now - this.lastMoveAt < MOVE_THROTTLE_MS) return;
    this.lastMoveAt = now;
    const { targetFixed, scrollX, scrollY } = placeOnPage(event.target);
    const x = clampPos(event.clientX + scrollX);
    const y = clampPos(event.clientY + scrollY);
    this.push({ x, y, type: 'mousemove', target_fixed: targetFixed });
  };
}
