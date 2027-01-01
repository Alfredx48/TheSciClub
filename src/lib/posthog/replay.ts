import { LIVE_ANALYTICS } from '@/lib/posthog';
import {
  type ReplayLabel,
  replayLabels,
  type TrialBlock,
  type TrialReplayFrame,
  type TrialReplayScreen,
} from '@/lib/trial-contract';

/**
 * Masked layout and fixed interface labels.
 *
 * Captures layout rectangles, fixed label codes and pointer /
 * scroll coordinates on approved screens.
 * Never reads DOM text, input values, free-form labels, CSS background URLs, or images.
 * Immediately stops and discards buffered frames on any sensitive overlay,
 * ineligible route, consent revocation, or account boundary.
 */

const MAX_BLOCKS = 600;
const MAX_SNAPSHOT_BYTES = 48 * 1024;
const MAX_FRAMES = 2000;
const SNAPSHOT_INTERVAL_MS = 1500;
const POINTER_THROTTLE_MS = 250;
const FLUSH_INTERVAL_MS = 3000;
export const REPLAY_IDLE_MS = 60_000;
const blockEncoder = new TextEncoder();
const SENSITIVE_SELECTOR = [
  '[data-trial-sensitive]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[aria-modal="true"]',
  'dialog[open]',
  'textarea',
  '[contenteditable]:not([contenteditable="false"])',
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="range"]):not([type="hidden"])',
].join(',');
/** The attributes that can hide or show anything hasSensitiveOverlay looks for. */
export const SENSITIVE_ATTRIBUTES = [
  'data-trial-sensitive',
  'data-trial-idle-editor',
  'data-trial-no-capture',
  'role',
  'aria-modal',
  'open',
  'contenteditable',
  'type',
  'hidden',
  'style',
  'class',
];
const EDITOR_NO_CAPTURE_SELECTOR = [
  '[data-trial-no-capture]',
  '[data-trial-sensitive]',
  'textarea',
  '[contenteditable]:not([contenteditable="false"])',
  'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="range"]):not([type="hidden"])',
].join(',');
const SENSITIVE_CONTAINER_SELECTOR = [
  '[data-trial-sensitive]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[aria-modal="true"]',
  'dialog[open]',
].join(',');

function clampCoord(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(-1_000_000, Math.min(1_000_000, Math.round(n)));
}

function clampPos(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1_000_000, Math.round(n)));
}

function clampSize(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(16384, Math.round(n)));
}

function replayLabel(el: Element): ReplayLabel | undefined {
  if (LIVE_ANALYTICS) return;
  const code =
    el.getAttribute('data-trial-control') ??
    el.getAttribute('data-replay-label') ??
    (el.tagName === 'H2' ? el.id : '');
  if (Object.hasOwn(replayLabels, code)) return code as ReplayLabel;
  if (el.tagName === 'H1' && /^\/events\/organizations\/[^/]+\/?$/.test(location.pathname))
    return 'organization';
}

function classifyElementKind(el: Element): TrialBlock['kind'] | null {
  const tag = el.tagName.toLowerCase();
  if (tag === 'img' || tag === 'video' || tag === 'canvas' || tag === 'svg' || tag === 'picture') {
    return 'image';
  }
  if (
    tag === 'button' ||
    tag === 'a' ||
    tag === 'input' ||
    tag === 'select' ||
    tag === 'textarea' ||
    el.getAttribute('role') === 'button' ||
    el.getAttribute('role') === 'switch' ||
    el.getAttribute('role') === 'tab'
  ) {
    return 'control';
  }
  if (
    tag === 'h1' ||
    tag === 'h2' ||
    tag === 'h3' ||
    tag === 'h4' ||
    tag === 'p' ||
    tag === 'span' ||
    tag === 'label' ||
    tag === 'li'
  ) {
    return 'text';
  }
  if (
    tag === 'section' ||
    tag === 'article' ||
    tag === 'header' ||
    tag === 'nav' ||
    tag === 'footer' ||
    tag === 'main' ||
    tag === 'aside'
  ) {
    return 'panel';
  }
  return null;
}

/**
 * Check whether an element is actually visible in the rendered document,
 * walking ancestors so hidden kept-alive tabs (React <Activity mode="hidden">
 * applying `display: none !important` on a tab root), `[hidden]` containers,
 * and `visibility: hidden` / `content-visibility: hidden` subtrees are excluded.
 */
export function isElementVisible(
  el: Element,
  failClosed = false,
  ancestorCache?: WeakMap<Element, boolean>,
): boolean {
  if (!el.isConnected) return false;
  try {
    const ownStyle = getComputedStyle(el);
    if (ownStyle.visibility === 'hidden' || ownStyle.visibility === 'collapse') {
      return false;
    }
    const visited: Element[] = [];
    let node: Element | null = el;
    while (node) {
      const cached = ancestorCache?.get(node);
      if (cached !== undefined) {
        for (const v of visited) ancestorCache?.set(v, cached);
        return cached;
      }
      if ((node instanceof HTMLElement && node.hidden) || node.hasAttribute('hidden')) {
        for (const v of visited) ancestorCache?.set(v, false);
        ancestorCache?.set(node, false);
        return false;
      }
      const style = node === el ? ownStyle : getComputedStyle(node);
      if (style.display === 'none' || style.contentVisibility === 'hidden') {
        for (const v of visited) ancestorCache?.set(v, false);
        ancestorCache?.set(node, false);
        return false;
      }
      visited.push(node);
      node = node.parentElement;
    }
    for (const v of visited) ancestorCache?.set(v, true);
    return true;
  } catch {
    return failClosed;
  }
}

/** True when a DOM target belongs to an editor or no-capture / sensitive area. */
export function isEditorTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(EDITOR_NO_CAPTURE_SELECTOR) !== null;
}

/**
 * Only an explicitly marked, empty, unfocused QuickAsk textarea or header
 * search box outside any sensitive container is exempt from pausing screen
 * capture. A search box must also sit in a no-capture area, so it is not drawn.
 * Unknown editors, non-empty drafts, focused editors, contenteditable nodes,
 * dialogs, and all text/credential/contact inputs remain conservatively paused.
 */
function isSafeIdleCollapsedEditor(el: Element): boolean {
  const headerSearch =
    el instanceof HTMLInputElement &&
    el.type === 'search' &&
    el.closest('[data-trial-no-capture]') !== null;
  if (!(el instanceof HTMLTextAreaElement) && !headerSearch) return false;
  if (el.getAttribute('data-trial-idle-editor') !== 'true') return false;
  if (el.value.length > 0) return false;
  if (typeof document !== 'undefined') {
    const active = document.activeElement;
    if (active === el) return false;
    const editorRoot = el.closest('[data-trial-no-capture]');
    if (editorRoot && active instanceof Node && editorRoot.contains(active)) {
      return false;
    }
  }
  if (el.closest(SENSITIVE_CONTAINER_SELECTOR)) return false;
  return true;
}

/** Detect visible modals, sheets, text/rich editors, credential inputs, or sensitive markers. */
export function hasSensitiveOverlay(): boolean {
  if (typeof document === 'undefined') return false;
  const matches = document.querySelectorAll(SENSITIVE_SELECTOR);
  const visibilityCache = new WeakMap<Element, boolean>();
  for (const el of matches) {
    if (!isElementVisible(el, true, visibilityCache)) continue;
    if (isSafeIdleCollapsedEditor(el)) continue;
    return true;
  }
  return false;
}

/** Pick the visible primary scroll container belonging to the currently shown screen. */
export function findActiveScroller(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const candidates = document.querySelectorAll<HTMLElement>('main .overflow-y-auto');
  const visibilityCache = new WeakMap<Element, boolean>();
  const visiblePrimary: HTMLElement[] = [];
  const visibleAny: HTMLElement[] = [];

  for (const el of candidates) {
    if (!isElementVisible(el, false, visibilityCache)) continue;
    if (el.closest(SENSITIVE_CONTAINER_SELECTOR)) continue;
    if (el.clientHeight <= 0 && el.scrollHeight <= 0) continue;
    visibleAny.push(el);
    if (el.classList.contains('flex-1')) visiblePrimary.push(el);
  }

  const pool = visiblePrimary.length > 0 ? visiblePrimary : visibleAny;
  let best: HTMLElement | null = null;
  for (const next of pool) {
    if (
      best === null ||
      next.clientHeight > best.clientHeight ||
      (next.clientHeight === best.clientHeight && next.scrollHeight > best.scrollHeight)
    ) {
      best = next;
    }
  }
  return best;
}

/** Find the primary vertical scroll container inside the visible screen, if any. */
export function scrollMetrics(): {
  scrollY: number;
  documentHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  visibleHeight: number;
} {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      scrollY: 0,
      documentHeight: 1,
      viewportWidth: 390,
      viewportHeight: 844,
      visibleHeight: 844,
    };
  }
  const viewportWidth = clampSize(window.innerWidth);
  const viewportHeight = clampSize(window.innerHeight);
  let visibleHeight = viewportHeight;
  let scrollY = window.scrollY;
  let documentHeight = Math.max(
    document.documentElement.scrollHeight,
    document.body.scrollHeight,
    viewportHeight,
  );
  // AppShell uses a flex-1 overflow-y-auto scroller inside each kept tab;
  // pick only the scroller belonging to the currently visible screen.
  const scroller = findActiveScroller();
  if (scroller && (scroller.clientHeight > 0 || scroller.scrollHeight > 0)) {
    visibleHeight = Math.max(1, Math.round(scroller.clientHeight || viewportHeight));
    scrollY = scroller.scrollTop;
    documentHeight = Math.max(scroller.scrollHeight, visibleHeight, 1);
  }
  const maxScroll = Math.max(0, documentHeight - visibleHeight);
  return {
    scrollY: clampPos(Math.min(Math.max(0, scrollY), maxScroll)),
    documentHeight: clampPos(Math.max(documentHeight, visibleHeight, 1)),
    viewportWidth,
    viewportHeight,
    visibleHeight: clampPos(visibleHeight),
  };
}

/**
 * Extract masked TrialBlock rectangles from the rendered page,
 * prioritizing currently visible and near-viewport geometry (including inside
 * nested scroll containers) before truncating to MAX_BLOCKS / MAX_SNAPSHOT_BYTES.
 * Strictly ignores text content, image sources, hidden subtrees,
 * and editor/no-capture regions. Returns an empty list if nothing visible is
 * laid out so callers skip empty frames.
 */
export function captureGeometryBlocks(
  root: ParentNode | null = document.querySelector('main'),
): TrialBlock[] {
  if (!root || typeof document === 'undefined') return [];
  const viewportWidth = typeof window !== 'undefined' ? clampSize(window.innerWidth) : 390;
  const viewportHeight = typeof window !== 'undefined' ? clampSize(window.innerHeight) : 844;
  const activeScroller = findActiveScroller();
  let scrollerTop = 0;
  let scrollerBottom = viewportHeight;
  let hasScrollerBounds = false;
  if (activeScroller) {
    try {
      const sRect = activeScroller.getBoundingClientRect();
      if (sRect.height > 0) {
        scrollerTop = Math.max(0, sRect.top);
        scrollerBottom = Math.min(viewportHeight, sRect.bottom);
        hasScrollerBounds = scrollerBottom > scrollerTop;
      }
    } catch {
      hasScrollerBounds = false;
    }
  }

  interface CandidateBlock {
    label?: ReplayLabel;
    kind: TrialBlock['kind'];
    x: number;
    y: number;
    width: number;
    height: number;
    tier: number;
    dist: number;
    order: number;
  }

  const candidates: CandidateBlock[] = [];
  // AppNav sits outside main. Include just the tab boxes, never badges,
  // point balances or other personalized children.
  const elements =
    !LIVE_ANALYTICS && root === document.querySelector('main')
      ? document.querySelectorAll('main *, nav[aria-label="Main"] a[data-trial-control]')
      : root.querySelectorAll('*');
  const visibilityCache = new WeakMap<Element, boolean>();
  let order = 0;

  for (const el of elements) {
    const kind = classifyElementKind(el);
    if (!kind) continue;
    const rect = el.getBoundingClientRect();
    const width = clampPos(rect.width);
    let height = clampPos(rect.height);
    if (width < 2 || height < 2) continue;
    // Limit geometry to the viewport and one screen around it. Avoid style and ancestor checks for the rest of a long feed.
    if (
      rect.top > 2 * viewportHeight ||
      rect.top + rect.height < -viewportHeight ||
      rect.left > 2 * viewportWidth ||
      rect.left + rect.width < -viewportWidth
    )
      continue;
    if (el.closest(EDITOR_NO_CAPTURE_SELECTOR)) continue;
    if (!isElementVisible(el, false, visibilityCache)) continue;
    try {
      if (getComputedStyle(el).opacity === '0') continue;
    } catch {
      continue;
    }
    const x = clampCoord(rect.left);
    const inScroller = hasScrollerBounds && activeScroller?.contains(el) === true;
    const bandTop = inScroller ? scrollerTop : 0;
    const bandBottom = inScroller ? scrollerBottom : viewportHeight;
    // A replay flattens the DOM, losing the scroll pane's overflow clipping.
    // Keep cards inside the pane so they cannot paint over the header or tabs.
    const y = clampCoord(inScroller ? Math.max(rect.top, bandTop) : rect.top);
    if (inScroller) {
      height = clampPos(Math.min(rect.top + rect.height, bandBottom) - y);
      if (height < 2) continue;
    }
    const vGap =
      y + height < bandTop ? bandTop - (y + height) : y > bandBottom ? y - bandBottom : 0;
    const hGap = x + width < 0 ? -(x + width) : x > viewportWidth ? x - viewportWidth : 0;
    const tier = vGap === 0 && hGap === 0 ? 0 : 1;
    const label = replayLabel(el);
    candidates.push({
      ...(label ? { label } : {}),
      kind,
      x,
      y,
      width,
      height,
      tier,
      dist: vGap + hGap,
      order,
    });
    order += 1;
  }

  if (candidates.length === 0) return [];
  // Visible blocks first (DOM order), then near-viewport (closest first).
  candidates.sort((a, b) => a.tier - b.tier || a.dist - b.dist || a.order - b.order);

  const blocks: TrialBlock[] = [];
  let nextId = 1;
  let bytes = 64;
  for (const c of candidates) {
    if (blocks.length >= MAX_BLOCKS) break;
    const block: TrialBlock = {
      id: nextId,
      ...(c.label ? { label: c.label } : {}),
      kind: c.kind,
      x: c.x,
      y: c.y,
      width: c.width,
      height: c.height,
    };
    const nextBytes = bytes + blockEncoder.encode(JSON.stringify(block)).byteLength + 1;
    if (blocks.length > 0 && nextBytes > MAX_SNAPSHOT_BYTES) break;
    blocks.push(block);
    bytes = nextBytes;
    nextId += 1;
  }

  return blocks;
}

function snapshotSignature(
  blocks: readonly TrialBlock[],
  scrollY: number,
  documentHeight: number,
): string {
  const parts: string[] = [`${scrollY}|${documentHeight}`];
  for (const b of blocks) {
    parts.push(`${b.kind}:${b.label ?? ''}:${b.x},${b.y},${b.width},${b.height}`);
  }
  return parts.join(';');
}

export interface ReplayCallbacks {
  getTimestamp(): number;
  isAllowed(screen: TrialReplayScreen): boolean;
  canFlush?(): boolean;
  onFlush(screen: TrialReplayScreen, frames: TrialReplayFrame[]): Promise<boolean> | boolean;
  onActiveChange(active: boolean): void;
  onIdlePause?(): void;
  onSensitivePause?(): void;
  idleMs?: number;
}

export class TrialGeometryRecorder {
  private screen: TrialReplayScreen | null = null;
  private frames: TrialReplayFrame[] = [];
  private lastTimestamp = 0;
  private lastPointerAt = 0;
  private sessionGen = 0;
  private deliveredSnapshotKey: string | null = null;
  private deliveredViewport = false;
  private queuedSnapshotKey: string | null = null;
  private pendingSnapshotKey: string | null = null;
  private inFlightCount = 0;
  private snapshotTimer: ReturnType<typeof setInterval> | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private sensitiveObserver: MutationObserver | null = null;
  private active = false;
  private readonly idleMs: number;
  private callbacks: ReplayCallbacks;

  constructor(callbacks: ReplayCallbacks) {
    this.callbacks = callbacks;
    this.idleMs = callbacks.idleMs ?? REPLAY_IDLE_MS;
  }

  isActive(): boolean {
    return this.active;
  }

  start(screen: TrialReplayScreen): void {
    if (
      (typeof document !== 'undefined' && document.visibilityState !== 'visible') ||
      !this.callbacks.isAllowed(screen) ||
      hasSensitiveOverlay()
    ) {
      this.stop(true);
      return;
    }
    if (this.active && this.screen === screen) {
      this.resetIdleTimer();
      return;
    }
    if (this.active && this.screen !== screen) this.flush(true);
    this.sessionGen += 1;
    this.screen = screen;
    this.frames = [];
    this.lastTimestamp = 0;
    this.deliveredSnapshotKey = null;
    this.deliveredViewport = false;
    this.queuedSnapshotKey = null;
    this.pendingSnapshotKey = null;
    this.inFlightCount = 0;
    this.setActive(true);
    this.emitViewport();
    this.emitSnapshot();
    this.attachListeners();
    this.resetIdleTimer();
  }

  /** Record user activity while active so the inactivity timeout resets. */
  noteActivity(): void {
    if (!this.active) return;
    this.resetIdleTimer();
  }

  /** Stop recording. When `discard` is true, drop buffered frames immediately. */
  stop(discard = false): void {
    this.detachListeners();
    if (discard) {
      this.frames = [];
    } else {
      this.flush(true);
    }
    this.sessionGen += 1;
    this.screen = null;
    this.lastTimestamp = 0;
    this.deliveredSnapshotKey = null;
    this.deliveredViewport = false;
    this.queuedSnapshotKey = null;
    this.pendingSnapshotKey = null;
    this.inFlightCount = 0;
    this.setActive(false);
  }

  flush(allowHiddenFinal = false): void {
    if (!this.screen || this.frames.length === 0) return;
    if (
      !allowHiddenFinal &&
      typeof document !== 'undefined' &&
      document.visibilityState !== 'visible'
    ) {
      this.stop(false);
      return;
    }
    const flushAllowed = this.callbacks.canFlush
      ? this.callbacks.canFlush()
      : this.callbacks.isAllowed(this.screen);
    if (!flushAllowed || hasSensitiveOverlay()) {
      this.frames = [];
      this.invalidateDeliveryState();
      return;
    }
    const batch = this.frames.splice(0, MAX_FRAMES);
    const batchHasViewport = batch.some((f) => f.type === 4);
    const batchHasSnapshot = batch.some((f) => f.type === 2);
    const batchSnapshotKey = batchHasSnapshot ? this.queuedSnapshotKey : null;
    if (batchHasSnapshot) {
      this.queuedSnapshotKey = null;
      this.pendingSnapshotKey = batchSnapshotKey;
    }
    const gen = this.sessionGen;
    this.inFlightCount += 1;
    const outcome = this.callbacks.onFlush(this.screen, batch);
    if (outcome instanceof Promise) {
      void outcome
        .then((ok) => {
          this.handleFlushOutcome(gen, ok, batchHasViewport, batchSnapshotKey);
        })
        .catch(() => {
          this.handleFlushOutcome(gen, false, batchHasViewport, batchSnapshotKey);
        });
    } else {
      this.handleFlushOutcome(gen, outcome, batchHasViewport, batchSnapshotKey);
    }
  }

  private invalidateDeliveryState(): void {
    this.deliveredSnapshotKey = null;
    this.deliveredViewport = false;
    this.queuedSnapshotKey = null;
    this.pendingSnapshotKey = null;
  }

  private handleFlushOutcome(
    gen: number,
    ok: boolean,
    batchHasViewport: boolean,
    batchSnapshotKey: string | null,
  ): void {
    // Discard late responses from superseded sessions/screens.
    if (gen !== this.sessionGen) return;
    this.inFlightCount = Math.max(0, this.inFlightCount - 1);
    if (ok) {
      if (batchHasViewport) this.deliveredViewport = true;
      if (batchSnapshotKey !== null) {
        this.deliveredSnapshotKey = batchSnapshotKey;
        if (this.pendingSnapshotKey === batchSnapshotKey) {
          this.pendingSnapshotKey = null;
        }
      }
      return;
    }
    // Failed or partial upload: invalidate delivery tracking so the next safe
    // capture emits a fresh viewport + fresh snapshot (never resending stale frames).
    this.deliveredSnapshotKey = null;
    this.deliveredViewport = false;
    this.pendingSnapshotKey = null;
  }

  private hasQueuedViewport(): boolean {
    return this.frames.some((f) => f.type === 4);
  }

  private hasQueuedSnapshot(): boolean {
    return this.frames.some((f) => f.type === 2);
  }

  private ensureFreshBasePicture(): void {
    if (!this.active || !this.screen) return;
    if (this.deliveredViewport && this.deliveredSnapshotKey !== null) return;
    if (this.inFlightCount > 0 || (this.hasQueuedViewport() && this.hasQueuedSnapshot())) return;
    this.emitSnapshot();
  }

  private setActive(next: boolean): void {
    if (this.active === next) return;
    this.active = next;
    this.callbacks.onActiveChange(next);
  }

  private resetIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (!this.active) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (!this.active) return;
      this.stop(false);
      this.callbacks.onIdlePause?.();
    }, this.idleMs);
  }

  private nextTimestamp(): number {
    const raw = this.callbacks.getTimestamp();
    const ts = Math.max(raw, this.lastTimestamp);
    this.lastTimestamp = ts;
    return ts;
  }

  private pushFrame(frame: TrialReplayFrame): void {
    if (!this.active || !this.screen) return;
    if (
      (typeof document !== 'undefined' && document.visibilityState !== 'visible') ||
      !this.callbacks.isAllowed(this.screen) ||
      hasSensitiveOverlay()
    ) {
      this.stop(true);
      return;
    }
    this.frames.push(frame);
    if (this.frames.length >= MAX_FRAMES) this.flush();
  }

  private emitViewport(): void {
    const width = clampSize(typeof window !== 'undefined' ? window.innerWidth : 390);
    const height = clampSize(typeof window !== 'undefined' ? window.innerHeight : 844);
    this.pushFrame({ type: 4, timestamp: this.nextTimestamp(), data: { width, height } });
  }

  private emitSnapshot(): void {
    if (!this.active || !this.screen) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
      this.stop(false);
      return;
    }
    if (!this.callbacks.isAllowed(this.screen) || hasSensitiveOverlay()) {
      this.stop(true);
      return;
    }
    const { scrollY, documentHeight } = scrollMetrics();
    const blocks = captureGeometryBlocks();
    if (blocks.length === 0) return;
    const key = snapshotSignature(blocks, scrollY, documentHeight);
    if (
      key === this.deliveredSnapshotKey ||
      key === this.queuedSnapshotKey ||
      key === this.pendingSnapshotKey
    ) {
      return;
    }
    if (!this.deliveredViewport && !this.hasQueuedViewport()) {
      this.emitViewport();
    }
    this.queuedSnapshotKey = key;
    this.pushFrame({
      type: 2,
      timestamp: this.nextTimestamp(),
      data: { blocks, scrollY, documentHeight },
    });
  }

  private attachListeners(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    window.addEventListener('resize', this.handleResize, { passive: true });
    document.addEventListener('pointerdown', this.handlePointerDown, {
      capture: true,
      passive: true,
    });
    document.addEventListener('pointermove', this.handlePointerMove, {
      capture: true,
      passive: true,
    });
    document.addEventListener('scroll', this.handleScroll, { capture: true, passive: true });
    document.addEventListener('focusin', this.handleSensitiveActivity, {
      capture: true,
      passive: true,
    });
    document.addEventListener('input', this.handleSensitiveActivity, {
      capture: true,
      passive: true,
    });
    this.snapshotTimer ??= setInterval(() => {
      this.emitSnapshot();
    }, SNAPSHOT_INTERVAL_MS);
    this.flushTimer ??= setInterval(() => {
      this.flush();
    }, FLUSH_INTERVAL_MS);
    if (!this.sensitiveObserver && typeof MutationObserver !== 'undefined') {
      this.sensitiveObserver = new MutationObserver(() => {
        if (hasSensitiveOverlay()) {
          this.stop(true);
          this.callbacks.onSensitivePause?.();
        }
      });
      this.sensitiveObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: SENSITIVE_ATTRIBUTES,
      });
    }
  }

  private detachListeners(): void {
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      window.removeEventListener('resize', this.handleResize);
      document.removeEventListener('pointerdown', this.handlePointerDown, { capture: true });
      document.removeEventListener('pointermove', this.handlePointerMove, { capture: true });
      document.removeEventListener('scroll', this.handleScroll, { capture: true });
      document.removeEventListener('focusin', this.handleSensitiveActivity, { capture: true });
      document.removeEventListener('input', this.handleSensitiveActivity, { capture: true });
    }
    if (this.sensitiveObserver) {
      this.sensitiveObserver.disconnect();
      this.sensitiveObserver = null;
    }
    if (this.snapshotTimer !== null) {
      clearInterval(this.snapshotTimer);
      this.snapshotTimer = null;
    }
    if (this.flushTimer !== null) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private readonly handleResize = (): void => {
    this.resetIdleTimer();
    this.emitViewport();
  };

  private readonly handleSensitiveActivity = (): void => {
    if (!this.active) return;
    if (hasSensitiveOverlay()) {
      this.stop(true);
      this.callbacks.onSensitivePause?.();
    }
  };

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (isEditorTarget(event.target)) {
      this.stop(true);
      this.callbacks.onSensitivePause?.();
      return;
    }
    this.resetIdleTimer();
    this.ensureFreshBasePicture();
    const source = event.pointerType === 'touch' ? 'tap' : 'click';
    this.pushFrame({
      type: 3,
      timestamp: this.nextTimestamp(),
      data: { source, x: clampPos(event.clientX), y: clampPos(event.clientY) },
    });
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (isEditorTarget(event.target)) return;
    this.resetIdleTimer();
    const now = Date.now();
    if (now - this.lastPointerAt < POINTER_THROTTLE_MS) return;
    this.lastPointerAt = now;
    this.ensureFreshBasePicture();
    this.pushFrame({
      type: 3,
      timestamp: this.nextTimestamp(),
      data: { source: 'move', x: clampPos(event.clientX), y: clampPos(event.clientY) },
    });
  };

  private readonly handleScroll = (): void => {
    if (!this.active || !this.screen) return;
    if (!this.callbacks.isAllowed(this.screen) || hasSensitiveOverlay()) {
      this.stop(true);
      return;
    }
    this.resetIdleTimer();
    const now = Date.now();
    if (now - this.lastPointerAt < POINTER_THROTTLE_MS) return;
    this.lastPointerAt = now;
    this.ensureFreshBasePicture();
    const { scrollY } = scrollMetrics();
    this.pushFrame({
      type: 3,
      timestamp: this.nextTimestamp(),
      data: { source: 'scroll', x: 0, y: scrollY },
    });
  };
}
