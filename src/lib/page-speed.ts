import { Capacitor } from '@capacitor/core';
import { matchPath } from 'react-router-dom';
import { debugCards, debugRequest, debugScreen } from '@/lib/debug-log';
import { notifyTrialScreenReady } from '@/lib/posthog/auth-bridge';
import { isStandalone } from '@/lib/standalone';
import {
  logBack,
  logContent,
  logOpening,
  logPage,
  logRedirect,
  logRequest,
  sendVisitLog,
} from '@/lib/visit-log';

/**
 * How fast the app is for the people using it (the owner, 2026-11-04;
 * 20261104010000).
 *
 * Each page load reports its own timings once (first byte, first paint,
 * largest paint, ready), and every request to the club reports how long it
 * took, named by what it asked for and never with its arguments. Nothing
 * identifies anybody: the screen is its pattern, and a random id groups one
 * visit. Each sample says which release took it (the owner, 2026-11-21), so a
 * release that made the app slower stands out beside the one before it.
 *
 * Sent only when the page is put away (the owner, 2026-11-21: measuring every
 * visit had been thought to slow the app), so a report never competes with a
 * screen that is loading. Sent with keepalive, so it still goes as the app
 * closes, and dropped quietly if sending fails.
 */

/** The app's screens (App.tsx), so an address is kept only as its pattern. */
const SCREENS = [
  '/',
  '/admin',
  '/anonymous',
  '/app-sign-in',
  '/chat',
  '/chat/new',
  '/chat/new-group',
  '/chat/rooms/new',
  '/chat/rooms/:id',
  '/chat/rooms/:id/new',
  '/chat/rooms/:id/topics/:id',
  '/chat/t/:id',
  '/chat/t/:id/members',
  '/chat/wiki/new',
  '/chat/wiki/suggestions',
  '/chat/wiki/g/:id',
  '/chat/wiki/c/:id',
  '/chat/wiki/:id',
  '/chat/wiki/:id/edit',
  '/chat/wiki/:id/history',
  '/delete-account',
  '/child-safety',
  '/e/:id',
  '/e/:id/register',
  '/events',
  '/events/new',
  '/events/invites',
  '/events/organizations/:id',
  '/events/organizations/:id/edit',
  '/events/organizations/:id/review',
  '/events/:id',
  '/events/:id/check-in',
  '/events/:id/check-ins',
  '/events/:id/edit',
  '/events/:id/guests',
  '/events/:id/review',
  '/home',
  '/home/new',
  '/introductions/:id',
  '/invites',
  '/join',
  '/me',
  '/me/qr',
  '/notifications',
  '/organizations/manage',
  '/partner',
  '/peers',
  '/peers/:id',
  '/privacy',
  '/profile',
  '/profile/answers',
  '/profile/details',
  '/request-invite',
  '/reset-password',
  '/share',
  '/stats',
  '/stop/:id',
  '/t/:id',
  '/terms',
  '/text-messages',
];

/** The screen an address is, as its pattern: /events/:id, never which one. */
export function screenOf(pathname: string): string {
  for (const pattern of SCREENS) {
    if (matchPath({ path: pattern, end: true }, pathname)) return pattern;
  }
  return '/other';
}

/**
 * What a request to the club asked for, without its arguments: an rpc or a
 * table by name, auth or a function by its step, storage as one.
 */
export function endpointOf(url: string): string | null {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return null;
  }
  const parts = path.split('/').filter(Boolean);
  const [service, , kind, name] = parts;
  if (service === 'rest') {
    if (kind === 'rpc' && name) return `rpc:${name}`;
    return kind ? `table:${kind}` : null;
  }
  if (service === 'auth') return `auth:${kind ?? ''}`;
  if (service === 'functions') return kind ? `fn:${kind}` : null;
  if (service === 'storage') return 'storage';
  return null;
}

interface Sample {
  visit: string;
  /** `screen` is a screen-opened boundary for admin_app_speed; `ms` is age at flush. */
  kind: 'load' | 'request' | 'screen';
  screen: string;
  metric: string;
  ms: number;
  ok: boolean;
  /**
   * Why a request failed: the server's status ("401", "500"), or "no
   * connection" when it never answered (the owner, 2026-11-21). Absent when
   * it worked. A request cancelled by leaving the screen is not recorded at
   * all: it did not fail, nobody was waiting for it.
   */
  failure?: string;
  installed: boolean;
  platform: 'ios-app' | 'android-app' | 'home-screen' | 'browser' | null;
  mobile: boolean;
  connection: string | null;
  /** The build's minute (VITE_APP_BUILT), tagged in git as release-<minute>. */
  release: string;
}

/** Which release this is; '' in a test or a dev server. */
const RELEASE = import.meta.env.VITE_APP_BUILT ?? '';

/**
 * One visit in this many is measured, decided once per page load (the owner,
 * 2026-11-05: 1 in 10 on the free plan; 2026-11-21: 1 in 3 again, now that
 * nothing is sent while a screen loads).
 */
export const ONE_VISIT_IN = 3;

/** Whether this page load is measured: random, one in ONE_VISIT_IN. */
export function measuredVisit(random: () => number = Math.random): boolean {
  return random() * ONE_VISIT_IN < 1;
}

/** Enough to see a pattern; past it, a long visit stops reporting requests. */
const MAX_REQUESTS_PER_VISIT = 300;
/** Cap screen-open boundaries per page load; a long session stays bounded. */
const MAX_SCREEN_OPENS_PER_VISIT = 200;
/** log_page_speed takes at most this many a call. */
const BATCH = 50;
const LOG_RPC = 'log_page_speed';

type Sender = (samples: Sample[]) => Promise<unknown>;

let sender: Sender | null = null;
let queue: Sample[] = [];
/** Screen-open moments buffered on every visit (not sampled) for admin_app_speed. */
let screenOpens: { screen: string; at: number }[] = [];
let stopFlushListeners: (() => void) | null = null;
let requestsSeen = 0;
let skipped = false;
const visit = randomId();

function randomId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
}

function context(): Pick<Sample, 'installed' | 'mobile' | 'connection' | 'release' | 'platform'> {
  let installed = false;
  try {
    installed = isStandalone();
  } catch {
    // Unknown counts as the browser.
  }
  const native = Capacitor.getPlatform();
  const connection =
    (navigator as { connection?: { effectiveType?: string } }).connection?.effectiveType ?? null;
  return {
    installed,
    platform:
      native === 'ios'
        ? 'ios-app'
        : native === 'android'
          ? 'android-app'
          : native === 'web'
            ? installed
              ? 'home-screen'
              : 'browser'
            : null,
    mobile: /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent),
    connection,
    release: RELEASE,
  };
}

function push(
  sample: Omit<Sample, 'visit' | 'installed' | 'mobile' | 'connection' | 'release' | 'platform'>,
) {
  if (skipped) return;
  if (!Number.isFinite(sample.ms) || sample.ms < 0) return;
  queue.push({ ...sample, ms: Math.round(sample.ms), visit, ...context() });
}

/**
 * Sends everything waiting, in calls of BATCH. Only when the page is put away
 * (and in tests). Failures are dropped: speed is never worth an error.
 */
export function flush(): void {
  if (!sender) return;
  const now = Date.now();
  const opens: Sample[] =
    screenOpens.length > 0
      ? screenOpens.map((open) => ({
          kind: 'screen',
          screen: open.screen,
          metric: 'open',
          ms: Math.max(0, Math.round(now - open.at)),
          ok: true,
          visit,
          ...context(),
        }))
      : [];
  screenOpens = [];
  const pending = opens.length > 0 ? [...queue, ...opens] : queue;
  queue = [];
  for (let i = 0; i < pending.length; i += BATCH) {
    const batch = pending.slice(i, i + BATCH);
    try {
      void sender(batch).catch(() => undefined);
    } catch {
      // An unconfigured client throws at once; dropped all the same.
    }
  }
}

/**
 * A fetch for the club's client that times each request. The log's own call
 * is not timed, or every batch would make the next.
 */
export function timedFetch(base: typeof fetch = (...args) => fetch(...args)): typeof fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const endpoint = endpointOf(url);
    // The log's own call goes with keepalive, so it is still sent as the app closes.
    if (endpoint === `rpc:${LOG_RPC}`) return base(input, { ...init, keepalive: true });
    if (!endpoint) return base(input, init);
    const started = performance.now();
    // An administrator's debug mode sees each one too (debug-log.ts), with
    // what a table was asked: that stays on their device.
    const detail = endpoint.startsWith('table:') ? whatWasAsked(url) : '';
    const answered = logRequest(endpoint, started);
    try {
      const response = await base(input, init);
      const ms = performance.now() - started;
      const length = Number(response.headers.get('content-length'));
      debugRequest(
        endpoint,
        detail,
        started,
        ms,
        response.ok,
        Number.isFinite(length) && length > 0 ? length : null,
      );
      answered(response.status);
      record(endpoint, ms, response.ok, response.ok ? undefined : String(response.status));
      return response;
    } catch (thrown) {
      const ms = performance.now() - started;
      debugRequest(endpoint, detail, started, ms, false, null);
      if (!cancelled(thrown, init)) {
        answered(0);
        record(endpoint, ms, false, 'no connection');
      }
      throw thrown;
    }
  };
}

/** A read's own words, shortened: which columns, filters and order. */
function whatWasAsked(url: string): string {
  try {
    const asked = decodeURIComponent(new URL(url).search.slice(1));
    return asked.length > 160 ? `${asked.slice(0, 159)}…` : asked;
  } catch {
    return '';
  }
}

/** Called off by the app (leaving a screen), rather than failed. */
function cancelled(thrown: unknown, init: RequestInit | undefined): boolean {
  return (
    (thrown instanceof DOMException && thrown.name === 'AbortError') ||
    init?.signal?.aborted === true
  );
}

function record(endpoint: string, ms: number, ok: boolean, failure?: string) {
  if (skipped || requestsSeen >= MAX_REQUESTS_PER_VISIT) return;
  requestsSeen += 1;
  push({
    kind: 'request',
    screen: screenOf(window.location.pathname),
    metric: endpoint,
    ms,
    ok,
    ...(failure ? { failure } : {}),
  });
}

/**
 * How the opening spent its time (the owner, 2026-11-21: Admin › Speed & logs
 * shows the steps behind a button): when the app's main script had come
 * (script-loaded), when the first of the club's data was asked for
 * (data-asked; index.html asks for Home's at once, src/lib/early-start.ts),
 * when Home's feed came (feed-arrived), and how long the processor was held
 * in long blocks before the screen showed its content (busy-before-content).
 * Each from the page's own timings: nothing more is asked of the network.
 */
export function openingSteps(longTasks: readonly [number, number][] = []): [string, number][] {
  const steps: [string, number][] = [];
  try {
    const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    const script = resources.find(
      (entry) => entry.initiatorType === 'script' && /\/assets\/index-[^/]+\.js$/.test(entry.name),
    );
    if (script && script.responseEnd > 0) steps.push(['script-loaded', script.responseEnd]);
    const data = resources.filter((entry) => entry.name.includes('/rest/v1/'));
    const asked = Math.min(...data.map((entry) => entry.startTime));
    if (Number.isFinite(asked)) steps.push(['data-asked', asked]);
    const feed = data.find((entry) =>
      /\/rest\/v1\/rpc\/home_(first_cards|feed)(?:[?]|$)/.test(entry.name),
    );
    if (feed && feed.responseEnd > 0) steps.push(['feed-arrived', feed.responseEnd]);
  } catch {
    // No resource timings here: the other steps still go.
  }
  if (openedContentAt !== null && longTasks.length > 0) {
    const until = openedContentAt;
    const busy = longTasks
      .filter(([start]) => start < until)
      .reduce((sum, [, duration]) => sum + duration, 0);
    steps.push(['busy-before-content', busy]);
  }
  return steps;
}

/** The club's requests sent before `until`, which timedFetch never saw. */
function requestsBefore(until: number): [string, number, number, number][] {
  try {
    const all = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    return all.flatMap((entry): [string, number, number, number][] => {
      const name = entry.startTime < until && entry.responseEnd > 0 ? endpointOf(entry.name) : null;
      // A browser that does not say the status gives 0 or nothing: the app asks again if it failed.
      return name ? [[name, entry.startTime, entry.responseEnd, entry.responseStatus || 200]] : [];
    });
  } catch {
    return [];
  }
}

/**
 * Starts reporting: the load's own timings once it has settled, and every
 * request from then on. `send` is the club's log call; it is given rather
 * than imported so the club's client can use timedFetch without a cycle.
 * Most visits are not measured (ONE_VISIT_IN), and send no times.
 */
export function startPageSpeed(send: Sender, measured = measuredVisit()): void {
  stopFlushListeners?.();
  stopFlushListeners = null;
  sender = send;
  // Even an unmeasured visit sends its screen-open boundaries on hide, so
  // admin_app_speed can split fast screen-to-screen moves in request_log; and
  // the club's own log (visit-log.ts) has every visit's opening.
  if (!measured) {
    skipped = true;
    queue = [];
  }
  // The requests index.html made before this script came (early-start.ts).
  const started = performance.now();
  const screen = screenOf(window.location.pathname);

  let largestPaint: number | null = null;
  // The processor's long blocks (50 ms or more), for the opening's breakdown.
  // Safari has none to give; the breakdown then leaves that line out.
  const longTasks: [number, number][] = [];
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) longTasks.push([entry.startTime, entry.duration]);
    }).observe({ type: 'longtask', buffered: true });
  } catch {
    // Not offered here.
  }
  try {
    const observer = new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const last = entries[entries.length - 1];
      if (last) largestPaint = last.startTime;
    });
    observer.observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {
    // Safari has no largest paint; the other timings still go.
  }

  // Once: after the load has settled, or sooner if the app is put away first
  // (the owner, 2026-11-21: a quick look at the app sent no opening times).
  let reported = false;
  const report = () => {
    if (reported) return;
    reported = true;
    const navigation = performance.getEntriesByType('navigation')[0] as
      | PerformanceNavigationTiming
      | undefined;
    const firstPaint = performance
      .getEntriesByType('paint')
      .find((entry) => entry.name === 'first-contentful-paint');
    // A time not reached yet is 0: put away before the page was ready.
    if (navigation && navigation.responseStart > 0) {
      push({ kind: 'load', screen, metric: 'first-byte', ms: navigation.responseStart, ok: true });
    }
    if (navigation && navigation.domContentLoadedEventEnd > 0) {
      push({
        kind: 'load',
        screen,
        metric: 'ready',
        ms: navigation.domContentLoadedEventEnd,
        ok: true,
      });
    }
    if (firstPaint) {
      push({ kind: 'load', screen, metric: 'first-paint', ms: firstPaint.startTime, ok: true });
    }
    if (largestPaint !== null) {
      push({ kind: 'load', screen, metric: 'largest-paint', ms: largestPaint, ok: true });
    }
    const steps = openingSteps(longTasks);
    for (const [metric, ms] of steps) {
      push({ kind: 'load', screen, metric, ms, ok: true });
    }
    if (navigation && navigation.responseStart > 0) {
      steps.push(['first-byte', navigation.responseStart]);
    }
    if (navigation && navigation.domContentLoadedEventEnd > 0) {
      steps.push(['ready', navigation.domContentLoadedEventEnd]);
    }
    if (firstPaint) steps.push(['first-paint', firstPaint.startTime]);
    if (largestPaint !== null) steps.push(['largest-paint', largestPaint]);
    logOpening(steps, requestsBefore(started));
  };

  // Settled: some seconds after load, so the largest paint has happened.
  const afterLoad = () => setTimeout(report, 5000);
  if (document.readyState === 'complete') afterLoad();
  else window.addEventListener('load', afterLoad, { once: true });

  // Everything goes when the page is put away or closed, never while in use.
  // The opening's own times go too if they have not yet.
  const putAway = () => {
    report();
    flush();
    sendVisitLog();
  };
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') putAway();
    else logBack();
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', putAway);
  stopFlushListeners = () => {
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', putAway);
  };
}

/*
 * Cards shown (the owner, 2026-11-04): how long until a screen's cards are
 * on screen with their data, not its loading placeholders. Timed two ways:
 * from opening the app (cards-after-open), and from moving to the screen
 * inside it (cards-after-tap). A screen kept loaded and gone back to shows
 * its cards at once and is not timed.
 */

interface ScreenVisit {
  path: string;
  /** performance.now() when the screen was reached; 0 is opening the app. */
  at: number;
  opened: boolean;
  done: boolean;
  /** The page was put away meanwhile, so the time says nothing. */
  hidden: boolean;
}

let current: ScreenVisit | null = null;
/** When the screen the app opened on showed its content, for the opening's breakdown. */
let openedContentAt: number | null = null;
let touched = false;
/** When somebody last tapped or pressed a key, for the start of a move. */
let lastInput: number | null = null;

function watchVisit() {
  const touch = (event: Event) => {
    touched = true;
    lastInput = event.timeStamp;
  };
  window.addEventListener('pointerdown', touch, { capture: true, passive: true });
  window.addEventListener('keydown', touch, { capture: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && current) current.hidden = true;
  });
}

/** How long after the page loads a new address can still be the opening's redirect. */
export const OPENING_REDIRECT_MS = 5000;

/**
 * Called as the address changes (App.tsx). Until somebody has touched the
 * app, a new address is still the opening: a redirect from / to /home is
 * not a tap. Only in the first seconds, though (the owner, 2026-11-21): the
 * browser's own Back is no touch either, and a return to Events that way a
 * minute later was timed as a 12-second opening.
 */
export function noteScreen(pathname: string): void {
  if (current?.path === pathname) return;
  const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
  const early = typeof performance !== 'undefined' && performance.now() < OPENING_REDIRECT_MS;
  const pattern = screenOf(pathname);
  if (current === null || (!touched && early && current.opened && !current.done)) {
    const first = current === null;
    if (first && typeof window !== 'undefined') watchVisit();
    // Collapse an opening redirect (/ -> /home) into the single opening screen
    // so it never splits the initial load in admin_app_speed.
    if (first) {
      if (screenOpens.length < MAX_SCREEN_OPENS_PER_VISIT) {
        screenOpens.push({ screen: pattern, at: Date.now() });
      }
    } else if (screenOpens.length > 0) {
      const last = screenOpens[screenOpens.length - 1];
      if (last) last.screen = pattern;
    }
    if (first) logPage(pattern, 0, true);
    else logRedirect(pattern);
    current = { path: pathname, at: 0, opened: true, done: false, hidden };
    debugScreen(pathname, 0, true);
    return;
  }
  if (screenOpens.length < MAX_SCREEN_OPENS_PER_VISIT) {
    screenOpens.push({ screen: pattern, at: Date.now() });
  }
  // From the tap that led here, not from when the screen took over: a
  // screen's script loads first, with the last screen still up.
  const now = performance.now();
  // A browser that stamps events from 1970 rather than from the page's
  // start gives a time past now; the move then starts here.
  const at = lastInput !== null && lastInput <= now && now - lastInput < 10_000 ? lastInput : now;
  logPage(pattern, at, false);
  current = { path: pathname, at, opened: false, done: false, hidden };
  debugScreen(pathname, at, false);
}

/**
 * Called once a screen's cards are drawn with their data. Timed at the next
 * frame after, which is when they are painted.
 */
let firstShown: (() => void) | null = null;
const firstContent = new Promise<void>((done) => {
  firstShown = done;
});

/**
 * Resolves once the first screen shows its content (or after `fallbackMs`),
 * so work that can wait, such as fetching the other tabs' scripts, does not
 * compete with it (the owner, 2026-11-21: on a slow phone the other tabs'
 * scripts started while Home's feed was being drawn).
 */
export function afterFirstContent(fallbackMs = 8000): Promise<void> {
  return Promise.race([firstContent, new Promise<void>((done) => setTimeout(done, fallbackMs))]);
}

export function cardsShown(): void {
  firstShown?.();
  firstShown = null;
  const visit = current;
  if (!visit || visit.done || visit.path !== window.location.pathname) return;
  visit.done = true;
  const finish = () => {
    debugCards(visit.path, performance.now() - visit.at);
    if (visit.opened) openedContentAt = performance.now();
    if (visit.hidden || document.visibilityState === 'hidden') return;
    const readyMs = performance.now() - visit.at;
    notifyTrialScreenReady(visit.path, readyMs);
    if (visit === current) logContent(performance.now());
    push({
      kind: 'load',
      screen: screenOf(visit.path),
      metric: visit.opened ? 'cards-after-open' : 'cards-after-tap',
      ms: readyMs,
      ok: true,
    });
  };
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      requestAnimationFrame(finish);
    });
  } else finish();
}

/** For tests. */
export function resetPageSpeed(): void {
  stopFlushListeners?.();
  stopFlushListeners = null;
  sender = null;
  queue = [];
  screenOpens = [];
  openedContentAt = null;
  requestsSeen = 0;
  skipped = false;
  current = null;
  touched = false;
  lastInput = null;
}
