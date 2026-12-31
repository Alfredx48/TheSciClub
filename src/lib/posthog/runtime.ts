import { appVersion } from '@/lib/installed-app';
import { DEFAULT_TRIAL_TOOLS, registerTrialRuntime, type TrialRuntime } from '@/lib/posthog';
import {
  getTrialAuthSession,
  subscribeTrialAuth,
  subscribeTrialScreenReady,
} from '@/lib/posthog/auth-bridge';
import {
  getTrialConsent,
  getTrialConsentForAccount,
  setReplayConsent,
  subscribeTrialConsent,
  syncConsentForAccount,
  syncConsentFromStorage,
} from '@/lib/posthog/consent';
import { TrialHeatmapCollector } from '@/lib/posthog/heatmap';
import {
  hasSensitiveOverlay,
  isEditorTarget,
  SENSITIVE_ATTRIBUTES,
  scrollMetrics,
  TrialGeometryRecorder,
} from '@/lib/posthog/replay';
import {
  classifyReferrer,
  classifyTrialScreen,
  heatmapPartOf,
  heatmapPartsAt,
  isHeatmapScreen,
  isReplayScreen,
  isTrackedScreen,
  sanitizeSourceFrame,
} from '@/lib/posthog/screens';
import { TrialSessionClock } from '@/lib/posthog/session';
import {
  buildTrialContext,
  fetchTrialFlags,
  fetchTrialIdentityResult,
  parseProofExpMs,
  resolveTrialApiBase,
  sendTrialBatch,
  sendTrialReplay,
  splitTrialBatches,
} from '@/lib/posthog/transport';
import {
  TRIAL_MAX_BATCH_EVENTS,
  TRIAL_NO_DEPTH_SCREEN,
  TRIAL_SESSION_MAX_MS,
  type TrialAction,
  type TrialErrorCode,
  type TrialEvent,
  type TrialFlags,
  type TrialHeatmapArea,
  type TrialIdentity,
  type TrialScreen,
  type TrialSurvey,
  type TrialTools,
  type TrialTrackedScreen,
  trialActionScreen,
  trialActions,
  trialControls,
  trialErrorCodes,
} from '@/lib/trial-contract';
import { ACCOUNT_CHOICE } from './account-choice';

const ACTION_SET: ReadonlySet<string> = new Set(trialActions);
const CONTROL_SET: ReadonlySet<string> = new Set(trialControls);
const ERROR_CODE_SET: ReadonlySet<string> = new Set(trialErrorCodes);
const FLUSH_INTERVAL_MS = 5000;
const AUTH_FLOW_MAX_AGE_MS = 15 * 60_000;
const PROOF_EXPIRY_BUFFER_MS = 5_000;
const MAX_TRANSIENT_RECOVERIES = 3;
const TRANSIENT_RETRY_BASE_MS = 60_000;

const MAX_PENDING_PROOF_ACTIONS = 16;

type PendingProofItem =
  | { kind: 'action'; action: TrialAction; screen: TrialScreen }
  | { kind: 'survey'; screen: TrialTrackedScreen; answer: TrialSurvey }
  | { kind: 'error'; screen: TrialTrackedScreen; code: TrialErrorCode; frame?: string }
  | { kind: 'control'; screen: TrialTrackedScreen; controlId: (typeof trialControls)[number] };

interface ActiveView {
  screen: TrialTrackedScreen;
  pageviewId: string;
  distinctId: string;
  sessionId: string;
  visibleStartedAt: number | null;
  visibleAccumulatedMs: number;
  maxScrollPx: number;
  maxContentPx: number;
  maxDocumentHeight: number;
  viewportWidth: number;
  viewportHeight: number;
}

function isLoadingSkeleton(): boolean {
  if (typeof document === 'undefined') return false;
  return document.querySelector('main [aria-busy="true"], main .animate-pulse') !== null;
}

export interface TrialUiStatus {
  recordingActive: boolean;
  replayServerAllowed: boolean;
  killSwitch: boolean;
}

/** How far a page was read, for its $pageleave: nothing at all on Peers. */
function scrollDepth(view: ActiveView) {
  if (view.screen === TRIAL_NO_DEPTH_SCREEN) return {};
  const whole = Math.max(view.maxDocumentHeight, view.maxContentPx);
  return {
    scroll_depth_pct:
      whole > 0 ? Math.max(0, Math.min(100, Math.round((view.maxContentPx / whole) * 100))) : 0,
    max_content_px: view.maxContentPx,
    max_scroll_px: view.maxScrollPx,
    viewport_width: view.viewportWidth,
    viewport_height: view.viewportHeight,
  };
}

class TrialClientRuntime implements TrialRuntime {
  private readonly clock = new TrialSessionClock();
  private readonly heatmap: TrialHeatmapCollector;
  private readonly recorder: TrialGeometryRecorder;
  private readonly toolListeners = new Set<() => void>();
  private readonly collectingListeners = new Set<() => void>();
  private readonly uiListeners = new Set<() => void>();
  private readonly pauseTokens = new Set<symbol>();

  private started = false;
  private authInitialized = false;
  private lastCollecting = false;
  private epoch = 0;
  private identitySeq = 0;
  private lastConsentAllowed = false;
  private lastConsentGrantedAt: number | null = null;
  private inAuthTransition = false;
  private replayNeedsActivityToResume = false;
  private replayBlockedForVisit = false;
  private replayFailures = 0;
  private pendingInitialVitalsPathname: string | null = null;
  private coverObserver: MutationObserver | null = null;
  private transportAbort = new AbortController();
  private replayAbort = new AbortController();
  private base: string | null = null;
  private installedVersion: string | null = null;
  private currentScreen: TrialScreen = '/other';
  private currentPathname = '';
  private recordingControlMounted = false;
  private lastLocationPathname: string | null = null;
  private lastTrackedScreen: TrialTrackedScreen | null = null;
  private firstPageviewSent = false;
  private activeView: ActiveView | null = null;

  private memberUserId: string | null = null;
  private memberToken: string | null = null;
  private memberPseudonym: TrialIdentity['id'] | null = null;
  private memberProof: string | null = null;
  private memberProofExpiresAt: number | null = null;
  private memberProofToken: string | null = null;
  private identityInFlightToken: string | null = null;
  private pendingAuthFlow: { kind: 'login' | 'join'; at: number } | null = null;

  private pendingFlags: Promise<TrialFlags | null> | null = null;
  private flags: TrialFlags | null = null;
  private flagsForKey: string | null = null;
  private flagsFailed = false;
  private flagFailureCount = 0;
  private nextFlagRetryAt = 0;
  private identityFailureCount = 0;
  private nextIdentityRetryAt = 0;
  private tools: TrialTools = DEFAULT_TRIAL_TOOLS;
  private exposedKey: string | null = null;
  private uiStatus: TrialUiStatus = {
    recordingActive: false,
    replayServerAllowed: false,
    killSwitch: false,
  };

  private queue: TrialEvent[] = [];
  private pendingProofActions: PendingProofItem[] = [];
  private boundaryFlushAllow: { distinctId: string; sessionId: string } | null = null;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private unsubAuth: (() => void) | null = null;
  private unsubConsent: (() => void) | null = null;
  private unsubReady: (() => void) | null = null;
  private vitalsScreen: TrialTrackedScreen | null = null;
  private perfObservers: PerformanceObserver[] = [];
  private lcpObserver: PerformanceObserver | null = null;
  private clsObserver: PerformanceObserver | null = null;
  private ttfbReported = false;
  private fcpReported = false;
  private lcpCandidate: number | null = null;
  private lcpReported = false;
  private firstHiddenTime = Infinity;
  private clsSupported = false;
  private clsObservable = false;
  private clsSessionValue = 0;
  private clsSessionStart = 0;
  private clsSessionLast = 0;
  private clsMax = 0;
  private clsReported = false;

  constructor() {
    this.heatmap = new TrialHeatmapCollector(
      (snapshot) => {
        if (this.boundaryFlushAllow) {
          const { iso, eventId } = this.clock.nextEventTime();
          this.queue.push({
            ...buildTrialContext(
              this.boundaryFlushAllow.distinctId,
              this.boundaryFlushAllow.sessionId,
              this.installedVersion,
            ),
            event_id: eventId,
            occurred_at: iso,
            screen: snapshot.screen,
            event: '$$heatmap',
            properties: {
              points: snapshot.points,
              width: snapshot.width,
              height: snapshot.height,
            },
          });
          return;
        }
        if (this.memberPseudonym !== null && !this.hasValidMemberProof()) {
          this.fallbackToAnonymous(false);
          return;
        }
        if (!this.canCollect() || this.isAwaitingMemberIdentity()) return;
        this.enqueueTracked(snapshot.screen, '$$heatmap', {
          points: snapshot.points,
          width: snapshot.width,
          height: snapshot.height,
        });
      },
      // Until the route change is handled, the page may already show another screen.
      () => this.livePathname() !== this.currentPathname || this.isOverlayOrReplayBlocked(),
    );

    this.recorder = new TrialGeometryRecorder({
      getTimestamp: () => this.clock.nextEventTime().ms,
      isAllowed: (screen) =>
        this.isReplaySafeAndConsented() &&
        this.currentScreen === screen &&
        this.liveScreen() === screen,
      canFlush: () => this.isReplaySafeAndConsented(),
      onFlush: (screen, frames) => {
        if (this.base === null || !this.isReplaySafeAndConsented() || hasSensitiveOverlay()) {
          return false;
        }
        this.ensureValidProofOrFallback();
        if (!this.isReplaySafeAndConsented()) return false;
        const distinctId = this.activeDistinctId();
        const proof = this.proofFor(distinctId);
        const state = this.clock.current();
        const ctx = buildTrialContext(distinctId, state.sessionId, this.installedVersion);
        const signal = this.replayAbort.signal;
        return sendTrialReplay(
          this.base,
          {
            ...ctx,
            screen,
            window_id: state.windowId,
            frames,
          },
          proof,
          {
            signal,
            shouldContinue: () =>
              this.isReplaySafeAndConsented() &&
              this.activeDistinctId() === distinctId &&
              this.proofFor(distinctId) === proof,
            onUnauthorized: () => {
              this.handleProofUnauthorized(proof);
            },
            onRejected: () => {
              if (this.activeDistinctId() === distinctId && this.proofFor(distinctId) === proof) {
                this.blockReplayForVisit();
              }
            },
          },
        ).then((delivered) => {
          // A single outage should not consume the day's allowance. Let the
          // recorder recover a lost picture, then stop after three failed batches.
          if (
            !signal.aborted &&
            this.clock.current().sessionId === state.sessionId &&
            this.activeDistinctId() === distinctId &&
            this.proofFor(distinctId) === proof
          ) {
            this.replayFailures = delivered ? 0 : this.replayFailures + 1;
            if (this.replayFailures >= 3) this.blockReplayForVisit();
          }
          return delivered;
        });
      },
      onActiveChange: (recordingActive) => {
        this.updateUiStatus({ recordingActive });
      },
      onIdlePause: () => {
        this.replayNeedsActivityToResume = true;
      },
      onSensitivePause: () => {
        this.abortReplayTransport();
        this.heatmap.stop(false);
        this.resumeOnceUncovered();
      },
    });
  }

  start(initialPathname: string): void {
    if (this.started) {
      this.onRouteChange(initialPathname);
      return;
    }
    this.started = true;
    this.base = resolveTrialApiBase();
    this.currentScreen = classifyTrialScreen(initialPathname);
    this.currentPathname = initialPathname;
    this.lastLocationPathname = typeof location !== 'undefined' ? location.pathname : null;

    registerTrialRuntime(this);
    void appVersion().then((v) => {
      this.installedVersion = v;
    });

    this.unsubAuth = subscribeTrialAuth(() => {
      this.handleAuthChange();
    });
    this.unsubConsent = subscribeTrialConsent(() => {
      this.handleConsentChange();
    });
    this.unsubReady = subscribeTrialScreenReady((pathname, ms) => {
      const screen = classifyTrialScreen(pathname);
      if (!this.canCollect() || !isTrackedScreen(screen)) return;
      if (!Number.isFinite(ms) || ms < 0) return;
      if (this.activeView?.screen === screen) {
        this.sampleActiveScroll(this.activeView);
      }
      const bounded = Math.max(0, Math.min(TRIAL_SESSION_MAX_MS, Math.round(ms)));
      this.enqueueTracked(screen, 'screen_ready', { ms: bounded });
    });

    this.attachDomListeners();
    this.flushTimer = setInterval(() => {
      void this.flush(false);
    }, FLUSH_INTERVAL_MS);

    this.authInitialized = false;
    this.replayNeedsActivityToResume = false;
    this.replayBlockedForVisit = false;
    this.replayFailures = 0;
    this.pendingInitialVitalsPathname = null;
    this.handleAuthChange();
    if (this.canCollect()) {
      if (this.isAwaitingMemberIdentity()) {
        this.pendingInitialVitalsPathname = initialPathname;
      } else {
        if (isTrackedScreen(this.currentScreen) && this.activeView?.screen !== this.currentScreen) {
          this.enterTrackedView(this.currentScreen);
        }
        this.attachPerformanceObservers(initialPathname);
      }
      this.syncVisualCapture();
    }
    this.notifyCollectingIfChanged();
  }

  stop(): void {
    if (!this.started) return;
    this.epoch += 1;
    this.identitySeq += 1;
    this.abortTransport();
    this.abortReplayTransport();
    this.recorder.stop(true);
    this.heatmap.stop(true);
    this.detachDomListeners();
    this.stopWatchingCover();
    this.dropDocumentVitals();
    if (this.flushTimer !== null) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    this.unsubAuth?.();
    this.unsubConsent?.();
    this.unsubReady?.();
    this.unsubAuth = null;
    this.unsubConsent = null;
    this.unsubReady = null;
    this.queue = [];
    this.pendingProofActions = [];
    this.boundaryFlushAllow = null;
    this.activeView = null;
    this.lastTrackedScreen = null;
    this.firstPageviewSent = false;
    this.memberUserId = null;
    this.memberToken = null;
    this.memberPseudonym = null;
    this.memberProof = null;
    this.memberProofExpiresAt = null;
    this.memberProofToken = null;
    this.identityInFlightToken = null;
    this.pendingAuthFlow = null;
    this.flags = null;
    this.flagsForKey = null;
    this.flagsFailed = false;
    this.flagFailureCount = 0;
    this.nextFlagRetryAt = 0;
    this.identityFailureCount = 0;
    this.nextIdentityRetryAt = 0;
    this.exposedKey = null;
    this.setTools(DEFAULT_TRIAL_TOOLS);
    this.updateUiStatus({ recordingActive: false, replayServerAllowed: false, killSwitch: false });
    this.clock.reset();
    this.lastConsentAllowed = false;
    this.lastConsentGrantedAt = null;
    this.authInitialized = false;
    this.replayNeedsActivityToResume = false;
    this.replayBlockedForVisit = false;
    this.replayFailures = 0;
    this.pendingInitialVitalsPathname = null;
    this.started = false;
    this.notifyCollectingIfChanged();
    registerTrialRuntime(null);
  }

  onRouteChange(pathname: string): void {
    // Guard proof validity BEFORE finishing any view or flushing clicks/geometry
    // so an expired member proof can never emit an anonymous $pageleave with a member pageview_id.
    this.ensureValidProofOrFallback(false);

    const nextScreen = classifyTrialScreen(pathname);
    const sameScreen = this.activeView?.screen === nextScreen;

    if (this.vitalsScreen !== null && nextScreen !== this.vitalsScreen) {
      // Document vitals belong exclusively to the eligible initial navigation;
      // finalize them against the initial screen and detach before SPA moves.
      this.finalizeDocumentVitals();
    }
    if (
      this.pendingInitialVitalsPathname !== null &&
      classifyTrialScreen(this.pendingInitialVitalsPathname) !== nextScreen
    ) {
      this.pendingInitialVitalsPathname = null;
    }

    this.currentScreen = nextScreen;
    this.currentPathname = pathname;
    this.lastLocationPathname = typeof location !== 'undefined' ? location.pathname : null;

    if (!isReplayScreen(nextScreen)) {
      // Stop replay immediately before leaving its screens, discarding buffered
      // frames so no transition leaks, onto a heatmap-only screen too.
      this.abortReplayTransport();
      this.recorder.stop(true);
    } else if (!sameScreen) {
      // Flush any previously captured frames from the old screen without sampling
      // the newly mounted screen's DOM.
      this.recorder.stop(false);
    }
    if (!sameScreen || !isHeatmapScreen(nextScreen)) this.heatmap.stop(false);

    if (this.activeView && !sameScreen) {
      // Never read the new screen's DOM during route transitions; emit only
      // the last safe metrics captured while on the previous screen.
      this.finishActiveView(false, false);
    }

    syncConsentFromStorage();
    this.maybeRecoverTransientFailures();
    if (this.flagsForKey === null && !this.flagsFailed) void this.syncIdentityAndFlags();
    if (!this.canCollect()) return;
    if (this.clock.touchActivity()) {
      this.handleSessionRotation();
    }
    if (
      isReplayScreen(nextScreen) &&
      (typeof document === 'undefined' || document.visibilityState === 'visible')
    ) {
      this.replayNeedsActivityToResume = false;
    }

    if (!this.isAwaitingMemberIdentity() && isTrackedScreen(nextScreen) && !sameScreen) {
      this.enterTrackedView(nextScreen);
    }
    this.syncVisualCapture();
  }

  trackAction(action: TrialAction): void {
    if (!ACTION_SET.has(action) || !this.canCollect()) return;
    this.clock.touchActivity();
    if (!this.memberUserId) {
      if (action === 'login_started') {
        this.pendingAuthFlow = { kind: 'login', at: Date.now() };
      } else if (action === 'join_started') {
        this.pendingAuthFlow = { kind: 'join', at: Date.now() };
      } else if (
        action === 'login_failed' ||
        action === 'login_completed' ||
        action === 'join_completed'
      ) {
        this.pendingAuthFlow = null;
      }
    }
    const screen = trialActionScreen(action, this.currentScreen);
    if (this.isAwaitingMemberIdentity()) {
      this.holdPendingProofAction({ kind: 'action', action, screen });
      return;
    }
    this.enqueue({
      ...this.makeEnvelope(),
      screen,
      event: action,
      properties: {},
    });
  }

  trialExposed(): void {
    if (
      !this.canCollect() ||
      this.isAwaitingMemberIdentity() ||
      !isTrackedScreen(this.currentScreen)
    ) {
      return;
    }
    const variant = this.tools.variant;
    if (!variant) return;
    const distinctId = this.activeDistinctId();
    const sessionId = this.clock.current().sessionId;
    const key = `${distinctId}|${sessionId}|${variant}`;
    if (this.exposedKey === key) return;
    this.exposedKey = key;
    this.enqueueTracked(this.currentScreen, '$feature_flag_called', { variant });
  }

  trialSurvey(answer: TrialSurvey): void {
    if (!this.canCollect() || !isTrackedScreen(this.currentScreen)) return;
    this.clock.touchActivity();
    if (this.isAwaitingMemberIdentity()) {
      this.holdPendingProofAction({ kind: 'survey', screen: this.currentScreen, answer });
      return;
    }
    this.enqueueTracked(this.currentScreen, 'trial_survey', { answer });
  }

  trackErrorCode(code: TrialErrorCode, frame?: string): void {
    if (!ERROR_CODE_SET.has(code) || !this.canCollect() || !isTrackedScreen(this.currentScreen)) {
      return;
    }
    const cleanFrame = sanitizeSourceFrame(frame);
    if (this.isAwaitingMemberIdentity()) {
      this.holdPendingProofAction(
        cleanFrame
          ? { kind: 'error', screen: this.currentScreen, code, frame: cleanFrame }
          : { kind: 'error', screen: this.currentScreen, code },
      );
      return;
    }
    this.enqueueTracked(
      this.currentScreen,
      '$exception',
      cleanFrame ? { code, frame: cleanFrame } : { code },
    );
  }

  getTools(): TrialTools {
    return this.tools;
  }

  subscribeTools(listener: () => void): () => void {
    this.toolListeners.add(listener);
    return () => {
      this.toolListeners.delete(listener);
    };
  }

  isCollecting(): boolean {
    return this.canCollect() && !this.isAwaitingMemberIdentity();
  }

  subscribeCollecting(listener: () => void): () => void {
    this.collectingListeners.add(listener);
    return () => {
      this.collectingListeners.delete(listener);
    };
  }

  getUiStatus(): TrialUiStatus {
    return this.uiStatus;
  }

  subscribeUiStatus(listener: () => void): () => void {
    this.uiListeners.add(listener);
    return () => {
      this.uiListeners.delete(listener);
    };
  }

  setReplayPaused(token: symbol, active: boolean): void {
    if (active) this.pauseTokens.add(token);
    else this.pauseTokens.delete(token);
    if (this.isOverlayOrReplayBlocked()) {
      this.abortReplayTransport();
      this.recorder.stop(true);
      this.heatmap.stop(false);
      this.resumeOnceUncovered();
    } else {
      this.syncVisualCapture();
    }
  }

  // Public event links share a screen label with member events, but have no
  // shell. Never record there or when the Stop control failed to load.
  setRecordingControlMounted(mounted: boolean): void {
    this.recordingControlMounted = mounted;
    if (!mounted) {
      this.abortReplayTransport();
      this.recorder.stop(true);
    } else if (this.started) {
      this.syncVisualCapture();
    }
  }

  stopReplayByUser(): void {
    this.abortReplayTransport();
    this.recorder.stop(true);
    setReplayConsent(false, this.memberUserId);
  }

  async flush(keepalive = false): Promise<void> {
    if (this.base === null || this.queue.length === 0) return;
    if (
      !getTrialConsent().analyticsAllowed ||
      this.flagsFailed ||
      this.flags?.kill_switch === true
    ) {
      this.queue = [];
      return;
    }
    this.ensureValidProofOrFallback();
    // Keep startup events local until this visit's stop decision arrives.
    if (this.flags === null && this.pendingFlags) {
      const epoch = this.epoch;
      await this.pendingFlags;
      if (epoch !== this.epoch || !this.canCollect()) return;
    }
    if (this.flags === null || this.queue.length === 0) return;
    const signal = this.transportAbort.signal;
    const pending = this.queue.splice(0);
    const plan = splitTrialBatches(pending).map((batch) => {
      const distinctId = batch.events[0]?.distinct_id ?? '';
      return { batch, proof: this.proofFor(distinctId) };
    });
    const rejectedProofs = new Set<string>();
    for (const { batch, proof } of plan) {
      if (signal.aborted || !this.canCollect() || (proof !== null && rejectedProofs.has(proof))) {
        break;
      }
      await sendTrialBatch(this.base, batch, keepalive, proof, {
        signal,
        onUnauthorized: () => {
          if (proof !== null) rejectedProofs.add(proof);
          this.handleProofUnauthorized(proof);
        },
      });
    }
  }

  private abortTransport(): void {
    this.transportAbort.abort();
    this.transportAbort = new AbortController();
  }

  private abortReplayTransport(): void {
    this.replayAbort.abort();
    this.replayAbort = new AbortController();
  }

  private blockReplayForVisit(): void {
    this.replayBlockedForVisit = true;
    this.abortReplayTransport();
    this.recorder.stop(true);
    this.updateUiStatus({ recordingActive: false, replayServerAllowed: false });
  }

  private hasValidMemberProof(now = Date.now()): boolean {
    return (
      this.memberPseudonym !== null &&
      this.memberProof !== null &&
      this.memberProofExpiresAt !== null &&
      now < this.memberProofExpiresAt - PROOF_EXPIRY_BUFFER_MS
    );
  }

  private ensureValidProofOrFallback(reenterCurrent = true): void {
    if (this.memberPseudonym !== null && !this.hasValidMemberProof()) {
      this.fallbackToAnonymous(reenterCurrent);
    }
  }

  private handleProofUnauthorized(rejectedProof: string | null): void {
    if (rejectedProof !== null && this.memberProof === rejectedProof) {
      this.fallbackToAnonymous(true);
    }
  }

  private fallbackToAnonymous(reenterCurrent = true): void {
    if (this.memberPseudonym === null && this.memberProof === null) return;
    this.epoch += 1;
    this.dropDocumentVitals();
    this.pendingInitialVitalsPathname = null;
    // Discard all member-side buffered replay frames, pending heatmap clicks/deadclicks,
    // unsent member events, active view, and prior screen references before rotating.
    this.abortReplayTransport();
    this.recorder.stop(true);
    this.heatmap.stop(true);
    this.queue = [];
    this.pendingProofActions = [];
    this.activeView = null;
    this.lastTrackedScreen = null;
    this.firstPageviewSent = false;
    this.memberPseudonym = null;
    this.memberProof = null;
    this.memberProofExpiresAt = null;
    this.flags = null;
    this.flagsForKey = null;
    this.flagsFailed = false;
    this.flagFailureCount = 0;
    this.nextFlagRetryAt = 0;
    this.exposedKey = null;
    this.setTools(DEFAULT_TRIAL_TOOLS);
    this.updateUiStatus({ recordingActive: false, replayServerAllowed: false, killSwitch: false });
    this.notifyCollectingIfChanged();
    this.clock.rotate();
    this.clock.rotateAnonymousId();
    if (reenterCurrent && this.canCollect()) {
      if (isTrackedScreen(this.currentScreen)) {
        this.enterTrackedView(this.currentScreen);
      }
      this.syncVisualCapture();
      void this.syncIdentityAndFlags();
    }
  }

  private handleSessionRotation(): void {
    // New session boundary: never carry views, prior screen, pending clicks,
    // or queued geometry across sessions, and allow bounded recovery of transient failures.
    this.abortReplayTransport();
    this.recorder.stop(true);
    this.heatmap.stop(true);
    this.activeView = null;
    this.lastTrackedScreen = null;
    this.firstPageviewSent = false;
    this.replayBlockedForVisit = false;
    this.replayFailures = 0;
    this.flags = null;
    this.flagsForKey = null;
    this.exposedKey = null;
    this.flagFailureCount = 0;
    this.nextFlagRetryAt = 0;
    this.identityFailureCount = 0;
    this.nextIdentityRetryAt = 0;
    if (this.started && this.base !== null && getTrialConsent().analyticsAllowed) {
      void this.syncIdentityAndFlags();
    }
  }

  private maybeRecoverTransientFailures(now = Date.now()): void {
    if (!this.started || this.base === null || !getTrialConsent().analyticsAllowed) return;
    const canRetryFlags =
      this.flagsFailed &&
      this.flagFailureCount > 0 &&
      this.flagFailureCount < MAX_TRANSIENT_RECOVERIES &&
      now >= this.nextFlagRetryAt;
    const canRetryIdentity =
      this.memberUserId !== null &&
      this.memberToken !== null &&
      this.memberProofToken !== this.memberToken &&
      this.identityFailureCount > 0 &&
      this.identityFailureCount < MAX_TRANSIENT_RECOVERIES &&
      now >= this.nextIdentityRetryAt;
    if (canRetryFlags || canRetryIdentity) {
      void this.syncIdentityAndFlags();
    }
  }

  private canCollect(): boolean {
    return (
      this.started &&
      this.base !== null &&
      getTrialConsent().analyticsAllowed &&
      !this.flagsFailed &&
      this.flags?.kill_switch !== true
    );
  }

  private livePathname(): string {
    return typeof location !== 'undefined' && location.pathname !== this.lastLocationPathname
      ? location.pathname
      : this.currentPathname;
  }

  private liveScreen(): TrialScreen {
    return classifyTrialScreen(this.livePathname());
  }

  /** A heatmap of the whole screen, or of the parts of it that ask for one. */
  private hasHeatmap(pathname: string): boolean {
    return isHeatmapScreen(classifyTrialScreen(pathname)) || heatmapPartsAt(pathname).length > 0;
  }

  private isOverlayOrReplayBlocked(): boolean {
    return (
      !this.hasHeatmap(this.livePathname()) || this.pauseTokens.size > 0 || hasSensitiveOverlay()
    );
  }

  private isReplaySafeAndConsented(): boolean {
    return (
      this.recordingControlMounted &&
      !this.replayBlockedForVisit &&
      this.canCollect() &&
      getTrialConsent().replayAllowed &&
      this.flags?.replay_allowed === true &&
      this.hasValidMemberProof() &&
      isReplayScreen(this.liveScreen()) &&
      !this.isOverlayOrReplayBlocked()
    );
  }

  private canRecordReplay(): boolean {
    return (
      this.isReplaySafeAndConsented() &&
      (typeof document === 'undefined' || document.visibilityState === 'visible')
    );
  }

  private isAwaitingMemberIdentity(): boolean {
    if (ACCOUNT_CHOICE) return !this.hasValidMemberProof();
    return (
      this.memberUserId !== null &&
      this.memberToken !== null &&
      this.memberPseudonym === null &&
      this.memberProofToken !== this.memberToken &&
      this.identityFailureCount === 0
    );
  }

  private activeDistinctId(): string {
    return this.hasValidMemberProof() && this.memberPseudonym
      ? this.memberPseudonym
      : this.clock.getAnonymousId();
  }

  private proofFor(distinctId: string): string | null {
    return this.hasValidMemberProof() &&
      this.memberPseudonym !== null &&
      this.memberProof !== null &&
      distinctId === this.memberPseudonym
      ? this.memberProof
      : null;
  }

  private makeEnvelope() {
    this.ensureValidProofOrFallback();
    const distinctId = this.activeDistinctId();
    const { iso, eventId } = this.clock.nextEventTime();
    const state = this.clock.current();
    return {
      ...buildTrialContext(distinctId, state.sessionId, this.installedVersion),
      event_id: eventId,
      occurred_at: iso,
    };
  }

  private enqueue(event: TrialEvent): void {
    if (!this.canCollect()) return;
    if (this.flags === null && this.queue.length >= TRIAL_MAX_BATCH_EVENTS) return;
    this.queue.push(event);
    if (this.queue.length >= TRIAL_MAX_BATCH_EVENTS) {
      void this.flush(false);
    }
  }

  private enqueueTracked<K extends Exclude<TrialEvent['event'], TrialAction>>(
    screen: K extends '$$heatmap' ? TrialHeatmapArea : TrialTrackedScreen,
    event: K,
    properties: Extract<TrialEvent, { event: K }>['properties'],
  ): void {
    const envelope = this.makeEnvelope();
    this.enqueue({
      ...envelope,
      screen,
      event,
      properties,
    } as TrialEvent);
  }

  private enterTrackedView(screen: TrialTrackedScreen): void {
    const envelope = this.makeEnvelope();
    const referrerClass = this.firstPageviewSent
      ? 'internal'
      : classifyReferrer(
          typeof document !== 'undefined' ? document.referrer : '',
          typeof location !== 'undefined' ? location.origin : '',
        );
    this.firstPageviewSent = true;
    const prevScreen = this.lastTrackedScreen;
    this.lastTrackedScreen = screen;

    const visible = typeof document === 'undefined' || document.visibilityState === 'visible';
    const { viewportWidth, viewportHeight } = scrollMetrics();

    this.activeView = {
      screen,
      pageviewId: envelope.event_id,
      distinctId: envelope.distinct_id,
      sessionId: envelope.session_id,
      visibleStartedAt: visible ? Date.now() : null,
      visibleAccumulatedMs: 0,
      maxScrollPx: 0,
      maxContentPx: 0,
      maxDocumentHeight: 0,
      viewportWidth,
      viewportHeight,
    };
    this.sampleActiveScroll(this.activeView);

    this.enqueue({
      ...envelope,
      screen,
      event: '$pageview',
      properties: { referrer_class: referrerClass, prev_screen: prevScreen },
    });
  }

  private sampleActiveScroll(view: ActiveView | null = this.activeView): void {
    if (!view) return;
    if (view.screen === TRIAL_NO_DEPTH_SCREEN) return;
    const live = this.liveScreen();
    if (live !== view.screen || !isTrackedScreen(live)) return;
    const { scrollY, documentHeight, viewportWidth, viewportHeight, visibleHeight } =
      scrollMetrics();
    view.viewportWidth = viewportWidth;
    view.viewportHeight = viewportHeight;
    // Do not lock in a false 100% depth while a short loading skeleton is on screen.
    if (scrollY === 0 && documentHeight <= visibleHeight && isLoadingSkeleton()) {
      return;
    }
    const bottomPx = Math.min(documentHeight, scrollY + visibleHeight);
    const boundedScroll = Math.max(0, Math.min(1_000_000, Math.round(scrollY)));
    const boundedContent = Math.max(0, Math.min(1_000_000, Math.round(bottomPx)));
    if (boundedScroll > view.maxScrollPx) view.maxScrollPx = boundedScroll;
    if (boundedContent > view.maxContentPx) view.maxContentPx = boundedContent;
    if (documentHeight > view.maxDocumentHeight) view.maxDocumentHeight = documentHeight;
  }

  private finishActiveView(keepalive: boolean, sampleDom = false): void {
    this.ensureValidProofOrFallback(false);
    const view = this.activeView;
    if (!view) return;
    const currentDistinct = this.activeDistinctId();
    const currentSession = this.clock.current().sessionId;
    if (view.distinctId !== currentDistinct || view.sessionId !== currentSession) {
      this.activeView = null;
      return;
    }
    if (
      sampleDom &&
      this.canCollect() &&
      this.liveScreen() === view.screen &&
      isTrackedScreen(view.screen) &&
      !hasSensitiveOverlay()
    ) {
      this.sampleActiveScroll(view);
    }
    this.activeView = null;
    if (!this.canCollect()) return;
    const now = Date.now();
    const runningMs = view.visibleStartedAt !== null ? Math.max(0, now - view.visibleStartedAt) : 0;
    const visibleMs = Math.max(
      0,
      Math.min(TRIAL_SESSION_MAX_MS, Math.round(view.visibleAccumulatedMs + runningMs)),
    );
    const envelope = this.makeEnvelope();
    // Never emit $pageleave if identity or session changed while building the envelope.
    if (envelope.distinct_id !== view.distinctId || envelope.session_id !== view.sessionId) {
      return;
    }
    this.enqueue({
      ...envelope,
      screen: view.screen,
      event: '$pageleave',
      properties: {
        pageview_id: view.pageviewId,
        visible_ms: visibleMs,
        ...scrollDepth(view),
      },
    });
    if (keepalive) void this.flush(true);
  }

  private handleConsentChange(): void {
    if (this.inAuthTransition) return;
    const consent = getTrialConsent();
    if (!consent.analyticsAllowed) {
      this.lastConsentAllowed = false;
      this.lastConsentGrantedAt = null;
      this.epoch += 1;
      this.identitySeq += 1;
      this.abortTransport();
      this.abortReplayTransport();
      this.dropDocumentVitals();
      this.pendingInitialVitalsPathname = null;
      this.replayNeedsActivityToResume = false;
      this.recorder.stop(true);
      this.heatmap.stop(true);
      this.queue = [];
      this.pendingProofActions = [];
      this.activeView = null;
      this.lastTrackedScreen = null;
      this.firstPageviewSent = false;
      this.flags = null;
      this.flagsForKey = null;
      this.flagsFailed = false;
      this.flagFailureCount = 0;
      this.nextFlagRetryAt = 0;
      this.identityFailureCount = 0;
      this.nextIdentityRetryAt = 0;
      this.exposedKey = null;
      this.memberPseudonym = null;
      this.memberProof = null;
      this.memberProofExpiresAt = null;
      this.memberProofToken = null;
      this.identityInFlightToken = null;
      this.pendingAuthFlow = null;
      this.clock.reset();
      this.setTools(DEFAULT_TRIAL_TOOLS);
      this.updateUiStatus({
        recordingActive: false,
        replayServerAllowed: false,
        killSwitch: false,
      });
      this.notifyCollectingIfChanged();
      return;
    }

    // Advance epoch and drop any pre-consent/stale queue on denied/unset -> granted
    // OR on a cross-tab revoke+regrant (new grantedAt timestamp).
    if (!this.lastConsentAllowed || consent.grantedAt !== this.lastConsentGrantedAt) {
      const wasAllowed = this.lastConsentAllowed;
      this.lastConsentAllowed = true;
      this.lastConsentGrantedAt = consent.grantedAt;
      if (wasAllowed) {
        this.abortTransport();
        this.abortReplayTransport();
        this.dropDocumentVitals();
        this.pendingInitialVitalsPathname = null;
        this.recorder.stop(true);
        this.heatmap.stop(true);
        this.activeView = null;
        this.lastTrackedScreen = null;
        this.firstPageviewSent = false;
      }
      this.queue = [];
      this.pendingProofActions = [];
      this.flagsForKey = null;
      this.flagsFailed = false;
      this.flagFailureCount = 0;
      this.nextFlagRetryAt = 0;
      this.identityFailureCount = 0;
      this.nextIdentityRetryAt = 0;
      this.epoch += 1;
    }
    if (consent.replayAllowed) {
      this.replayNeedsActivityToResume = false;
    } else {
      this.abortReplayTransport();
      this.recorder.stop(true);
    }
    this.notifyCollectingIfChanged();
    void this.syncIdentityAndFlags();
    if (
      !this.isAwaitingMemberIdentity() &&
      isTrackedScreen(this.currentScreen) &&
      this.activeView?.screen !== this.currentScreen
    ) {
      this.enterTrackedView(this.currentScreen);
    }
    this.syncVisualCapture();
  }

  private handleAuthChange(): void {
    const next = getTrialAuthSession();
    const nextUserId = next?.userId ?? null;
    const nextToken = next?.accessToken ?? null;
    const isStartup = !this.authInitialized;
    this.authInitialized = true;

    if (isStartup) {
      this.memberUserId = nextUserId;
      this.memberToken = nextToken;
      this.inAuthTransition = true;
      try {
        syncConsentForAccount(nextUserId, false);
      } finally {
        this.inAuthTransition = false;
      }
      const initialConsent = getTrialConsent();
      this.lastConsentAllowed = initialConsent.analyticsAllowed;
      this.lastConsentGrantedAt = initialConsent.grantedAt;
      if (this.canCollect()) {
        void this.syncIdentityAndFlags();
      }
      return;
    }

    const prevUserId = this.memberUserId;
    const userChanged = nextUserId !== prevUserId;

    if (userChanged) {
      // Guard proof validity BEFORE closing any view or flushing previous identity events
      // so an expired member proof on sign-out/switch never emits an anonymous $pageleave.
      this.ensureValidProofOrFallback(false);

      // Evaluate consent against the OUTGOING account (prevUserId), because auth-bridge
      // has already updated to nextUserId. Flush any still-valid outgoing queue (including
      // anonymous login_completed/join_completed or the last 5s of member events + page time)
      // BEFORE rotating identity and consent. Never flush after withdrawal or expired proof.
      const prevConsent = getTrialConsentForAccount(prevUserId);
      const prevCanFlush =
        this.started &&
        this.base !== null &&
        prevConsent.analyticsAllowed &&
        !this.flagsFailed &&
        this.flags?.kill_switch === false &&
        (prevUserId === null || this.hasValidMemberProof());
      const prevDistinctId =
        prevUserId !== null
          ? this.hasValidMemberProof()
            ? this.memberPseudonym
            : null
          : this.clock.getAnonymousId();
      const prevProof =
        prevUserId !== null && prevDistinctId !== null ? this.proofFor(prevDistinctId) : null;
      const prevSessionId = this.clock.current().sessionId;

      const pending = this.pendingAuthFlow;
      this.pendingAuthFlow = null;
      this.pendingProofActions = [];
      // Drop pending document vitals across any account boundary so initial
      // navigation metrics never cross identities or leak after sign-in/out.
      this.dropDocumentVitals();
      this.pendingInitialVitalsPathname = null;
      this.replayNeedsActivityToResume = false;

      if (prevCanFlush && prevDistinctId !== null) {
        if (
          prevUserId === null &&
          nextUserId !== null &&
          pending !== null &&
          Date.now() - pending.at <= AUTH_FLOW_MAX_AGE_MS
        ) {
          const completion: TrialAction =
            pending.kind === 'login' ? 'login_completed' : 'join_completed';
          const { iso, eventId } = this.clock.nextEventTime();
          this.queue.push({
            ...buildTrialContext(prevDistinctId, prevSessionId, this.installedVersion),
            event_id: eventId,
            occurred_at: iso,
            screen: '/other',
            event: completion,
            properties: {},
          });
        }
        this.boundaryFlushAllow = { distinctId: prevDistinctId, sessionId: prevSessionId };
        try {
          this.heatmap.flush();
          this.finishActiveViewForBoundary(prevDistinctId, prevSessionId);
        } finally {
          this.boundaryFlushAllow = null;
        }
        const outgoing = this.queue
          .splice(0)
          .filter((ev) => ev.distinct_id === prevDistinctId && ev.session_id === prevSessionId);
        if (outgoing.length > 0 && this.base !== null) {
          const baseUrl = this.base;
          const signal = this.transportAbort.signal;
          const batches = splitTrialBatches(outgoing);
          void (async () => {
            for (const batch of batches) {
              if (signal.aborted) break;
              await sendTrialBatch(baseUrl, batch, false, prevProof, { signal });
            }
          })();
        }
      } else {
        this.queue = [];
        this.activeView = null;
      }
      this.epoch += 1;
      this.identitySeq += 1;
      this.abortReplayTransport();
      this.replayBlockedForVisit = false;
      this.replayFailures = 0;
      this.recorder.stop(true);
      this.heatmap.stop(true);
      this.activeView = null;
      this.lastTrackedScreen = null;
      this.firstPageviewSent = false;
      this.memberUserId = nextUserId;
      this.memberToken = nextToken;
      this.memberPseudonym = null;
      this.memberProof = null;
      this.memberProofExpiresAt = null;
      this.memberProofToken = null;
      this.identityInFlightToken = null;
      this.pendingAuthFlow = null;
      this.flags = null;
      this.flagsForKey = null;
      this.flagsFailed = false;
      this.flagFailureCount = 0;
      this.nextFlagRetryAt = 0;
      this.identityFailureCount = 0;
      this.nextIdentityRetryAt = 0;
      this.exposedKey = null;
      this.setTools(DEFAULT_TRIAL_TOOLS);
      this.clock.rotate();
      if (nextUserId === null) this.clock.rotateAnonymousId();
      const signedOut = prevUserId !== null && nextUserId === null;
      this.inAuthTransition = true;
      try {
        syncConsentForAccount(nextUserId, signedOut);
      } finally {
        this.inAuthTransition = false;
      }
      const nextConsent = getTrialConsent();
      this.lastConsentAllowed = nextConsent.analyticsAllowed;
      this.lastConsentGrantedAt = nextConsent.grantedAt;
      if (!nextConsent.analyticsAllowed) {
        this.updateUiStatus({
          recordingActive: false,
          replayServerAllowed: false,
          killSwitch: false,
        });
      }
      this.notifyCollectingIfChanged();
    } else if (nextToken !== this.memberToken) {
      // Ordinary token refresh for the same member: re-exchange for a fresh
      // analytics proof (and cancel stale in-flight token exchanges) without
      // adding any auth requests or rotating session unless identity changes.
      this.identitySeq += 1;
      this.memberToken = nextToken;
      this.identityInFlightToken = null;
      this.identityFailureCount = 0;
      this.nextIdentityRetryAt = 0;
    }

    if (this.canCollect()) {
      void this.syncIdentityAndFlags();
      if (userChanged && !this.isAwaitingMemberIdentity() && isTrackedScreen(this.currentScreen)) {
        this.enterTrackedView(this.currentScreen);
      }
    }
  }

  private async syncIdentityAndFlags(): Promise<void> {
    if (this.base === null || !getTrialConsent().analyticsAllowed) return;
    this.ensureValidProofOrFallback();

    const now = Date.now();
    const needsIdentity =
      this.memberUserId !== null &&
      this.memberToken !== null &&
      this.memberProofToken !== this.memberToken &&
      this.identityFailureCount < MAX_TRANSIENT_RECOVERIES &&
      now >= this.nextIdentityRetryAt;

    if (needsIdentity && this.memberUserId && this.memberToken) {
      const expectedUser = this.memberUserId;
      const expectedToken = this.memberToken;
      if (this.identityInFlightToken === expectedToken) return;
      this.identityInFlightToken = expectedToken;
      const reqEpoch = this.epoch;
      const reqSeq = ++this.identitySeq;
      const signal = this.transportAbort.signal;
      const outcome = await fetchTrialIdentityResult(this.base, expectedToken, signal);
      if (this.identityInFlightToken === expectedToken) {
        this.identityInFlightToken = null;
      }
      if (
        !this.started ||
        signal.aborted ||
        !getTrialConsent().analyticsAllowed ||
        this.epoch !== reqEpoch ||
        this.identitySeq !== reqSeq ||
        this.memberUserId !== expectedUser ||
        this.memberToken !== expectedToken
      ) {
        return;
      }
      const verified = outcome.kind === 'ok' ? outcome.identity : null;
      const expMs = verified ? parseProofExpMs(verified.proof) : 0;
      if (verified && expMs > Date.now() + PROOF_EXPIRY_BUFFER_MS) {
        this.memberProofToken = expectedToken;
        this.identityFailureCount = 0;
        this.nextIdentityRetryAt = 0;
        if (this.memberPseudonym === verified.id) {
          // Same member refreshed proof in place: keep session continuity.
          this.memberProof = verified.proof;
          this.memberProofExpiresAt = expMs;
        } else {
          // Rotate session at anonymous -> member boundary (no pre-login merging),
          // closing any anonymous pageview and clearing clicks/geometry/prior screen refs first.
          if (this.activeView) this.finishActiveView(false, false);
          if (this.queue.length > 0) void this.flush(false);
          this.abortReplayTransport();
          this.recorder.stop(true);
          this.heatmap.stop(true);
          this.activeView = null;
          this.lastTrackedScreen = null;
          this.firstPageviewSent = false;
          this.memberPseudonym = verified.id;
          this.memberProof = verified.proof;
          this.memberProofExpiresAt = expMs;
          this.clock.rotate();
          this.flags = null;
          this.flagsForKey = null;
          this.exposedKey = null;
          if (this.canCollect() && isTrackedScreen(this.currentScreen)) {
            this.enterTrackedView(this.currentScreen);
          }
          this.drainPendingProofActions();
          if (this.pendingInitialVitalsPathname !== null) {
            const pendingPath = this.pendingInitialVitalsPathname;
            this.pendingInitialVitalsPathname = null;
            this.attachPerformanceObservers(pendingPath);
          }
        }
        this.notifyCollectingIfChanged();
      } else if (outcome.kind === 'transient') {
        // Bounded backoff for transient Worker/network identity errors (no Supabase calls).
        this.identityFailureCount += 1;
        this.nextIdentityRetryAt =
          Date.now() + TRANSIENT_RETRY_BASE_MS * 2 ** (this.identityFailureCount - 1);
        this.pendingInitialVitalsPathname = null;
        this.pendingProofActions = [];
        if (
          !this.hasValidMemberProof() &&
          (this.memberPseudonym !== null || this.memberProof !== null)
        ) {
          this.fallbackToAnonymous(true);
          return;
        }
        if (
          this.canCollect() &&
          !this.hasValidMemberProof() &&
          isTrackedScreen(this.currentScreen) &&
          this.activeView?.screen !== this.currentScreen
        ) {
          this.enterTrackedView(this.currentScreen);
        }
        this.notifyCollectingIfChanged();
      } else {
        // Permanent rejection (401/403/malformed/expired proof): do not retry this token.
        this.memberProofToken = expectedToken;
        this.identityFailureCount = 0;
        this.nextIdentityRetryAt = 0;
        this.pendingInitialVitalsPathname = null;
        this.pendingProofActions = [];
        if (!this.hasValidMemberProof()) {
          if (this.memberPseudonym !== null || this.memberProof !== null) {
            this.fallbackToAnonymous(true);
            return;
          }
          if (
            this.canCollect() &&
            isTrackedScreen(this.currentScreen) &&
            this.activeView?.screen !== this.currentScreen
          ) {
            this.enterTrackedView(this.currentScreen);
          }
        }
        this.notifyCollectingIfChanged();
      }
    }

    if (
      this.flagsFailed &&
      (this.flagFailureCount >= MAX_TRANSIENT_RECOVERIES || Date.now() < this.nextFlagRetryAt)
    ) {
      return;
    }

    if (ACCOUNT_CHOICE && !this.hasValidMemberProof()) return;
    const distinctId = this.activeDistinctId();
    const state = this.clock.current();
    const key = `${distinctId}|${state.sessionId}`;
    if (this.flagsForKey === key) return;
    this.flagsForKey = key;

    const reqEpoch = this.epoch;
    const signal = this.transportAbort.signal;
    const usedProof = this.proofFor(distinctId);
    const ctx = buildTrialContext(distinctId, state.sessionId, this.installedVersion);
    const request = fetchTrialFlags(this.base, ctx, usedProof, {
      signal,
      onUnauthorized: () => {
        this.handleProofUnauthorized(usedProof);
      },
    });
    this.pendingFlags = request;
    const nextFlags = await request;
    if (this.pendingFlags === request) this.pendingFlags = null;
    if (
      !this.started ||
      signal.aborted ||
      !getTrialConsent().analyticsAllowed ||
      this.epoch !== reqEpoch ||
      this.flagsForKey !== key
    ) {
      return;
    }

    if (!nextFlags) {
      this.flagsFailed = true;
      this.flagsForKey = null;
      this.flagFailureCount += 1;
      this.nextFlagRetryAt =
        Date.now() + TRANSIENT_RETRY_BASE_MS * 2 ** (this.flagFailureCount - 1);
      this.epoch += 1;
      this.abortTransport();
      this.abortReplayTransport();
      this.dropDocumentVitals();
      this.pendingInitialVitalsPathname = null;
      this.recorder.stop(true);
      this.heatmap.stop(true);
      this.queue = [];
      this.pendingProofActions = [];
      this.activeView = null;
      this.setTools(DEFAULT_TRIAL_TOOLS);
      this.updateUiStatus({ recordingActive: false, replayServerAllowed: false, killSwitch: true });
      this.notifyCollectingIfChanged();
      return;
    }

    this.flagsFailed = false;
    this.flagFailureCount = 0;
    this.nextFlagRetryAt = 0;
    this.flags = nextFlags;
    if (nextFlags.kill_switch) {
      this.epoch += 1;
      this.abortTransport();
      this.abortReplayTransport();
      this.dropDocumentVitals();
      this.pendingInitialVitalsPathname = null;
      this.recorder.stop(true);
      this.heatmap.stop(true);
      this.queue = [];
      this.pendingProofActions = [];
      this.activeView = null;
      this.pendingAuthFlow = null;
      this.setTools(DEFAULT_TRIAL_TOOLS);
      this.updateUiStatus({ recordingActive: false, replayServerAllowed: false, killSwitch: true });
      this.notifyCollectingIfChanged();
      return;
    }

    this.setTools({
      flag: nextFlags.flag,
      variant: nextFlags.variant,
      survey: nextFlags.survey,
    });
    this.updateUiStatus({
      replayServerAllowed: nextFlags.replay_allowed && !this.replayBlockedForVisit,
      killSwitch: false,
    });
    this.notifyCollectingIfChanged();
    if (
      !this.isAwaitingMemberIdentity() &&
      isTrackedScreen(this.currentScreen) &&
      this.activeView?.screen !== this.currentScreen
    ) {
      this.enterTrackedView(this.currentScreen);
    }
    this.syncVisualCapture();
  }

  private notifyCollectingIfChanged(): void {
    const next = this.isCollecting();
    if (next === this.lastCollecting) return;
    this.lastCollecting = next;
    for (const listener of this.collectingListeners) listener();
  }

  private holdPendingProofAction(item: PendingProofItem): void {
    if (this.pendingProofActions.length >= MAX_PENDING_PROOF_ACTIONS) return;
    this.pendingProofActions.push(item);
  }

  private drainPendingProofActions(): void {
    if (this.pendingProofActions.length === 0) return;
    const held = this.pendingProofActions.splice(0);
    if (!this.canCollect() || !this.hasValidMemberProof()) return;
    for (const item of held) {
      switch (item.kind) {
        case 'action':
          this.enqueue({
            ...this.makeEnvelope(),
            screen: item.screen,
            event: item.action,
            properties: {},
          });
          break;
        case 'survey':
          this.enqueueTracked(item.screen, 'trial_survey', { answer: item.answer });
          break;
        case 'error':
          this.enqueueTracked(
            item.screen,
            '$exception',
            item.frame ? { code: item.code, frame: item.frame } : { code: item.code },
          );
          break;
        case 'control':
          this.enqueueTracked(item.screen, '$autocapture', { control_id: item.controlId });
          break;
      }
    }
  }

  private finishActiveViewForBoundary(distinctId: string, sessionId: string): void {
    const view = this.activeView;
    this.activeView = null;
    if (view?.distinctId !== distinctId || view.sessionId !== sessionId) return;
    const now = Date.now();
    const runningMs = view.visibleStartedAt !== null ? Math.max(0, now - view.visibleStartedAt) : 0;
    const visibleMs = Math.max(
      0,
      Math.min(TRIAL_SESSION_MAX_MS, Math.round(view.visibleAccumulatedMs + runningMs)),
    );
    const { iso, eventId } = this.clock.nextEventTime();
    this.queue.push({
      ...buildTrialContext(distinctId, sessionId, this.installedVersion),
      event_id: eventId,
      occurred_at: iso,
      screen: view.screen,
      event: '$pageleave',
      properties: {
        pageview_id: view.pageviewId,
        visible_ms: visibleMs,
        ...scrollDepth(view),
      },
    });
  }

  /**
   * Start capture again when whatever covered the screen has left the page. A
   * closing sheet lets go of its pause while it is still drawn, and Safari moves
   * no focus when a button is tapped, so neither can be the only sign.
   */
  private resumeOnceUncovered(): void {
    if (
      this.coverObserver !== null ||
      typeof MutationObserver === 'undefined' ||
      !this.canCollect() ||
      !this.hasHeatmap(this.currentPathname)
    ) {
      return;
    }
    this.coverObserver = new MutationObserver(() => {
      if (!this.canCollect() || !this.hasHeatmap(this.currentPathname)) {
        this.stopWatchingCover();
      } else if (!this.isOverlayOrReplayBlocked()) {
        this.syncVisualCapture();
      }
    });
    this.coverObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: SENSITIVE_ATTRIBUTES,
    });
  }

  private stopWatchingCover(): void {
    this.coverObserver?.disconnect();
    this.coverObserver = null;
  }

  private syncVisualCapture(): void {
    if (this.isOverlayOrReplayBlocked()) this.resumeOnceUncovered();
    else this.stopWatchingCover();
    if (!this.canCollect() || this.isOverlayOrReplayBlocked()) this.heatmap.stop(false);
    else if (isHeatmapScreen(this.currentScreen)) this.heatmap.start(this.currentScreen);
    else this.heatmap.startParts((target) => heatmapPartOf(target, this.livePathname()));

    if (
      !this.replayNeedsActivityToResume &&
      this.canRecordReplay() &&
      isReplayScreen(this.currentScreen)
    ) {
      this.recorder.start(this.currentScreen);
    } else if (!this.canRecordReplay()) {
      this.recorder.stop(true);
    }
  }

  private setTools(next: TrialTools): void {
    if (
      this.tools.flag === next.flag &&
      this.tools.variant === next.variant &&
      this.tools.survey === next.survey
    ) {
      return;
    }
    this.tools = next;
    for (const listener of this.toolListeners) listener();
  }

  private updateUiStatus(patch: Partial<TrialUiStatus>): void {
    const next: TrialUiStatus = { ...this.uiStatus, ...patch };
    if (
      next.recordingActive === this.uiStatus.recordingActive &&
      next.replayServerAllowed === this.uiStatus.replayServerAllowed &&
      next.killSwitch === this.uiStatus.killSwitch
    ) {
      return;
    }
    this.uiStatus = next;
    for (const listener of this.uiListeners) listener();
  }

  private attachDomListeners(): void {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    document.addEventListener('click', this.handleControlClick, { capture: true, passive: true });
    document.addEventListener('pointerdown', this.handleUserActivity, {
      capture: true,
      passive: true,
    });
    document.addEventListener('keydown', this.handleUserActivity, { capture: true, passive: true });
    document.addEventListener('scroll', this.handleScrollActivity, {
      capture: true,
      passive: true,
    });
    document.addEventListener('focusin', this.handleSensitiveDomEvent, {
      capture: true,
      passive: true,
    });
    document.addEventListener('input', this.handleSensitiveDomEvent, {
      capture: true,
      passive: true,
    });
    document.addEventListener('focusout', this.handleFocusOut, {
      capture: true,
      passive: true,
    });
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('pagehide', this.handlePageHide);
    window.addEventListener('popstate', this.handlePopState);
  }

  private detachDomListeners(): void {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    document.removeEventListener('click', this.handleControlClick, { capture: true });
    document.removeEventListener('pointerdown', this.handleUserActivity, { capture: true });
    document.removeEventListener('keydown', this.handleUserActivity, { capture: true });
    document.removeEventListener('scroll', this.handleScrollActivity, { capture: true });
    document.removeEventListener('focusin', this.handleSensitiveDomEvent, { capture: true });
    document.removeEventListener('input', this.handleSensitiveDomEvent, { capture: true });
    document.removeEventListener('focusout', this.handleFocusOut, { capture: true });
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('pagehide', this.handlePageHide);
    window.removeEventListener('popstate', this.handlePopState);
  }

  private resolveInitialVitalsScreen(initialPathname: string): TrialTrackedScreen | null {
    const current = classifyTrialScreen(initialPathname);
    if (!isTrackedScreen(current)) return null;
    try {
      const nav = performance.getEntriesByType('navigation')[0] as
        | PerformanceNavigationTiming
        | undefined;
      if (nav?.name) {
        const parsed = new URL(nav.name);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          const navScreen = classifyTrialScreen(parsed.pathname);
          if (!isTrackedScreen(navScreen) || navScreen !== current) return null;
        }
      }
    } catch {
      // Ignore non-URL navigation names (e.g. about:blank in tests).
    }
    return current;
  }

  private emitVital(metric: 'FCP' | 'LCP' | 'CLS' | 'TTFB', value: number): boolean {
    const screen = this.vitalsScreen;
    if (screen === null || this.currentScreen !== screen || !this.canCollect()) return false;
    if (!Number.isFinite(value) || value < 0 || value > TRIAL_SESSION_MAX_MS) return false;
    const rounded = metric === 'CLS' ? Math.round(value * 1000) / 1000 : Math.round(value);
    this.enqueueTracked(screen, '$web_vitals', { metric, value: rounded });
    return true;
  }

  private handleLcpEntries(entries: readonly PerformanceEntry[]): void {
    if (this.lcpReported) return;
    const last = entries[entries.length - 1];
    if (last && last.startTime < this.firstHiddenTime) {
      this.lcpCandidate = last.startTime;
    }
  }

  private handleClsEntries(entries: readonly PerformanceEntry[]): void {
    if (this.clsReported) return;
    this.clsSupported = true;
    for (const entry of entries) {
      const shift = entry as PerformanceEntry & { hadRecentInput?: boolean; value?: number };
      if (shift.startTime >= this.firstHiddenTime) continue;
      if (
        shift.hadRecentInput ||
        typeof shift.value !== 'number' ||
        !Number.isFinite(shift.value) ||
        shift.value < 0
      ) {
        continue;
      }
      if (
        this.clsSessionValue > 0 &&
        shift.startTime - this.clsSessionLast < 1000 &&
        shift.startTime - this.clsSessionStart < 5000
      ) {
        this.clsSessionValue += shift.value;
        this.clsSessionLast = shift.startTime;
      } else {
        this.clsSessionValue = shift.value;
        this.clsSessionStart = shift.startTime;
        this.clsSessionLast = shift.startTime;
      }
      if (this.clsSessionValue > this.clsMax) {
        this.clsMax = this.clsSessionValue;
      }
    }
  }

  private finalizeLcp(): void {
    if (this.lcpReported || this.vitalsScreen === null) return;
    if (this.lcpObserver !== null) {
      try {
        if (
          typeof this.lcpObserver.takeRecords === 'function' &&
          this.canCollect() &&
          this.liveScreen() === this.vitalsScreen
        ) {
          const pending = this.lcpObserver.takeRecords();
          if (pending.length > 0) this.handleLcpEntries(pending);
        }
        this.lcpObserver.disconnect();
      } catch {
        // Ignore.
      }
      this.lcpObserver = null;
    }
    this.lcpReported = true;
    const candidate = this.lcpCandidate;
    this.lcpCandidate = null;
    if (candidate !== null) {
      this.emitVital('LCP', candidate);
    }
  }

  private finalizeCls(): void {
    if (this.clsReported || this.vitalsScreen === null) return;
    if (this.clsObserver !== null) {
      try {
        if (
          typeof this.clsObserver.takeRecords === 'function' &&
          this.canCollect() &&
          this.liveScreen() === this.vitalsScreen
        ) {
          const pending = this.clsObserver.takeRecords();
          if (pending.length > 0) this.handleClsEntries(pending);
        }
        this.clsObserver.disconnect();
      } catch {
        // Ignore.
      }
      this.clsObserver = null;
    }
    this.clsReported = true;
    const maxWindow = this.clsMax;
    const canEmitZero = this.clsSupported && this.clsObservable;
    this.clsMax = 0;
    this.clsSessionValue = 0;
    this.clsSessionStart = 0;
    this.clsSessionLast = 0;
    if (maxWindow > 0 || canEmitZero) {
      this.emitVital('CLS', maxWindow);
    }
  }

  private finalizeDocumentVitals(): void {
    if (this.vitalsScreen === null) return;
    this.finalizeLcp();
    this.finalizeCls();
    this.dropDocumentVitals();
  }

  private detectInitialFirstHiddenTime(): number {
    let firstHidden = Infinity;
    try {
      const entries = performance.getEntriesByType('visibility-state');
      for (const entry of entries) {
        if (entry.name === 'hidden' && Number.isFinite(entry.startTime)) {
          firstHidden = Math.min(firstHidden, entry.startTime);
        }
      }
    } catch {
      // visibility-state entries not supported on this engine.
    }
    return firstHidden;
  }

  private attachPerformanceObservers(initialPathname: string): void {
    this.dropDocumentVitals();
    if (!this.canCollect()) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    const screen = this.resolveInitialVitalsScreen(initialPathname);
    if (screen === null) return;

    const firstHidden = this.detectInitialFirstHiddenTime();
    // Skip document loading vitals when the page originally loaded in a background tab.
    if (firstHidden === 0) return;

    this.vitalsScreen = screen;
    this.firstHiddenTime = firstHidden;

    try {
      const nav = performance.getEntriesByType('navigation')[0] as
        | PerformanceNavigationTiming
        | undefined;
      if (
        !this.ttfbReported &&
        nav &&
        nav.responseStart > 0 &&
        nav.responseStart < this.firstHiddenTime
      ) {
        if (this.emitVital('TTFB', nav.responseStart)) this.ttfbReported = true;
      }
    } catch {
      // Navigation timing unsupported.
    }

    if (typeof PerformanceObserver === 'undefined') return;

    const supportedTypes = (
      PerformanceObserver as typeof PerformanceObserver & {
        supportedEntryTypes?: readonly string[];
      }
    ).supportedEntryTypes;
    const hasSupportedList = Array.isArray(supportedTypes);
    const canObserve = (type: string): boolean =>
      !hasSupportedList || supportedTypes.includes(type);

    const observe = (
      type: string,
      handle: (entries: PerformanceEntryList) => void,
    ): PerformanceObserver | null => {
      if (!canObserve(type)) return null;
      try {
        const observer = new PerformanceObserver((list) => {
          if (this.vitalsScreen === null || !this.canCollect()) return;
          if (this.liveScreen() !== this.vitalsScreen) return;
          handle(list.getEntries());
        });
        observer.observe({ type, buffered: true });
        this.perfObservers.push(observer);
        return observer;
      } catch {
        // Unsupported entry type on this browser.
        return null;
      }
    };

    observe('paint', (entries) => {
      if (this.fcpReported) return;
      for (const entry of entries) {
        if (entry.name === 'first-contentful-paint' && entry.startTime < this.firstHiddenTime) {
          if (this.emitVital('FCP', entry.startTime)) this.fcpReported = true;
        }
      }
    });
    // Record LCP candidates without emitting until finalized (first input / route leave / hidden / pagehide)
    // so multiple candidates on one load never skew percentiles.
    this.lcpObserver = observe('largest-contentful-paint', (entries) => {
      this.handleLcpEntries(entries);
    });
    // Spec session-window CLS: max sum of contiguous shifts (<1s gap, <5s window),
    // emitted once on hidden/pagehide or leaving the initial screen. Valid zero CLS
    // is emitted only when layout-shift is supported and observable on this load.
    // INP is intentionally omitted without web-vitals.
    this.clsObserver = observe('layout-shift', (entries) => {
      this.handleClsEntries(entries);
    });
    if (this.clsObserver !== null) {
      this.clsObservable = true;
      if (hasSupportedList && supportedTypes.includes('layout-shift')) {
        this.clsSupported = true;
      }
    }
  }

  private dropDocumentVitals(): void {
    for (const observer of this.perfObservers) {
      try {
        if (typeof observer.takeRecords === 'function') observer.takeRecords();
      } catch {
        // Ignore.
      }
      try {
        observer.disconnect();
      } catch {
        // Ignore.
      }
    }
    this.perfObservers = [];
    this.lcpObserver = null;
    this.clsObserver = null;
    this.vitalsScreen = null;
    this.ttfbReported = false;
    this.fcpReported = false;
    this.lcpCandidate = null;
    this.lcpReported = false;
    this.firstHiddenTime = Infinity;
    this.clsSupported = false;
    this.clsObservable = false;
    this.clsSessionValue = 0;
    this.clsSessionStart = 0;
    this.clsSessionLast = 0;
    this.clsMax = 0;
    this.clsReported = false;
  }

  private readonly handleControlClick = (event: MouseEvent): void => {
    if (!this.canCollect() || !isTrackedScreen(this.currentScreen)) return;
    if (isEditorTarget(event.target)) return;
    const target =
      event.target instanceof Element ? event.target.closest('[data-trial-control]') : null;
    if (!target) return;
    const controlId = target.getAttribute('data-trial-control');
    if (!controlId || !CONTROL_SET.has(controlId)) return;
    this.clock.touchActivity();
    if (this.isAwaitingMemberIdentity()) {
      this.holdPendingProofAction({
        kind: 'control',
        screen: this.currentScreen,
        controlId: controlId as (typeof trialControls)[number],
      });
      return;
    }
    this.enqueueTracked(this.currentScreen, '$autocapture', {
      control_id: controlId as (typeof trialControls)[number],
    });
  };

  private noteVisibleActivity(): void {
    syncConsentFromStorage();
    if (!this.canCollect()) return;
    if (this.recorder.isActive()) {
      this.recorder.noteActivity();
      return;
    }
    if (
      this.replayNeedsActivityToResume &&
      this.canRecordReplay() &&
      isReplayScreen(this.currentScreen)
    ) {
      this.replayNeedsActivityToResume = false;
      this.recorder.start(this.currentScreen);
    }
  }

  private readonly handleSensitiveDomEvent = (): void => {
    if (!this.started) return;
    if (this.isOverlayOrReplayBlocked()) {
      this.abortReplayTransport();
      this.recorder.stop(true);
      this.heatmap.stop(false);
      this.resumeOnceUncovered();
    }
  };

  private readonly handleFocusOut = (): void => {
    if (!this.started) return;
    queueMicrotask(() => {
      if (!this.started) return;
      if (!this.isOverlayOrReplayBlocked()) {
        this.syncVisualCapture();
      }
    });
  };

  private readonly handleUserActivity = (event: Event): void => {
    this.finalizeLcp();
    if (isEditorTarget(event.target)) {
      this.abortReplayTransport();
      this.recorder.stop(true);
      this.heatmap.stop(false);
      this.resumeOnceUncovered();
    } else {
      this.noteVisibleActivity();
    }
    if (!this.started || this.base === null || !getTrialConsent().analyticsAllowed) return;
    const rotated = this.clock.touchActivity();
    if (rotated) {
      this.handleSessionRotation();
    } else {
      this.maybeRecoverTransientFailures();
    }
  };

  private readonly handleScrollActivity = (): void => {
    this.noteVisibleActivity();
    if (!this.canCollect()) return;
    if (this.clock.touchActivity()) {
      this.handleSessionRotation();
    }
    this.sampleActiveScroll();
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.visibilityState === 'hidden') {
      this.ensureValidProofOrFallback(false);
      const view = this.activeView;
      const nowPerf = typeof performance !== 'undefined' ? performance.now() : 0;
      if (nowPerf < this.firstHiddenTime) this.firstHiddenTime = nowPerf;
      if (view && this.canCollect() && !hasSensitiveOverlay()) {
        this.sampleActiveScroll(view);
      }
      if (view && view.visibleStartedAt !== null) {
        view.visibleAccumulatedMs += Math.max(0, Date.now() - view.visibleStartedAt);
        view.visibleStartedAt = null;
      }
      this.finalizeDocumentVitals();
      this.heatmap.flush();
      this.recorder.stop(false);
      this.replayNeedsActivityToResume = true;
      void this.flush(true);
    } else {
      syncConsentFromStorage();
      if (!this.started || this.base === null || !getTrialConsent().analyticsAllowed) return;
      const rotated = this.clock.touchActivity();
      if (rotated) {
        this.handleSessionRotation();
        return;
      }
      this.maybeRecoverTransientFailures();
      const view = this.activeView;
      if (this.canCollect() && view?.visibleStartedAt === null) {
        view.visibleStartedAt = Date.now();
      }
    }
  };

  private readonly handlePopState = (): void => {
    if (typeof location === 'undefined') return;
    const screen = classifyTrialScreen(location.pathname);
    if (!isReplayScreen(screen)) this.recorder.stop(true);
    if (!this.hasHeatmap(location.pathname)) this.heatmap.stop(false);
  };

  private readonly handlePageHide = (): void => {
    this.ensureValidProofOrFallback(false);
    this.finalizeDocumentVitals();
    this.heatmap.flush();
    this.recorder.stop(false);
    this.finishActiveView(true, true);
  };
}

let singleton: TrialClientRuntime | null = null;

export function getTrialRuntime(): TrialClientRuntime {
  singleton ??= new TrialClientRuntime();
  return singleton;
}

export function startTrialClient(pathname: string): TrialClientRuntime {
  const client = getTrialRuntime();
  client.start(pathname);
  return client;
}

export function stopTrialClient(): void {
  singleton?.stop();
  singleton = null;
}
