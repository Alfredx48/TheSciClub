import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { Activity, lazy, Suspense } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePauseTrialReplay, useTrialCollecting } from '@/lib/posthog';
import {
  getTrialAuthSession,
  notifyTrialAuth,
  notifyTrialScreenReady,
  resetTrialAuthBridge,
  subscribeTrialAuth,
} from '@/lib/posthog/auth-bridge';
import {
  getTrialConsent,
  resetTrialConsent,
  setAnalyticsConsent,
  setReplayConsent,
} from '@/lib/posthog/consent';
import {
  TrialConsentBanner,
  TrialRecordingIndicator,
  TrialSettingsCard,
} from '@/lib/posthog/consent-ui';
import { type HeatmapSnapshot, TrialHeatmapCollector } from '@/lib/posthog/heatmap';
import { TrialErrorBoundary } from '@/lib/posthog/mount';
import {
  captureGeometryBlocks,
  hasSensitiveOverlay,
  REPLAY_IDLE_MS,
  scrollMetrics,
  TrialGeometryRecorder,
} from '@/lib/posthog/replay';
import { startTrialClient, stopTrialClient } from '@/lib/posthog/runtime';
import {
  classifyReferrer,
  classifyTrialScreen,
  isHeatmapScreen,
  isReplayScreen,
  isTrackedScreen,
  sanitizeSourceFrame,
} from '@/lib/posthog/screens';
import { TrialSessionClock, uuidv4, uuidv7 } from '@/lib/posthog/session';
import {
  buildTrialContext,
  sendTrialBatch,
  sendTrialReplay,
  setTrialBaseOverride,
  splitTrialBatches,
  splitTrialReplayChunks,
} from '@/lib/posthog/transport';
import {
  TRIAL_MAX_BATCH_BYTES,
  TRIAL_MAX_BATCH_EVENTS,
  TRIAL_MAX_REPLAY_BYTES,
  TRIAL_SESSION_IDLE_MS,
  TRIAL_SESSION_MAX_MS,
  type TrialBatch,
  type TrialEvent,
  type TrialPoint,
  type TrialReplay,
  trialScreens,
} from '@/lib/trial-contract';

const MEMBER_ID = `m_${'a'.repeat(64)}` as const;
const OTHER_MEMBER_ID = `m_${'b'.repeat(64)}` as const;
const MEMBER_PROOF = 'signed.analytics.proof';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('trial screen classification and sanitization', () => {
  it('maps only safe broad screens and routes sensitive paths to /other', () => {
    expect(classifyTrialScreen('/home')).toBe('/home');
    expect(classifyTrialScreen('/events')).toBe('/events');
    expect(classifyTrialScreen('/events/abc-123')).toBe('/events/:id');
    expect(classifyTrialScreen('/e/short-id')).toBe('/events/:id');
    expect(classifyTrialScreen('/events/organizations/org-42')).toBe('/organizations');
    expect(classifyTrialScreen('/peers')).toBe('/peers');
    expect(classifyTrialScreen('/wheelie-points')).toBe('/wheelie-points');

    for (const sensitive of [
      '/join',
      '/app-sign-in',
      '/auth/confirm.html',
      '/reset-password',
      '/request-invite',
      '/chat',
      '/chat/t/thread-1',
      '/chat/rooms/bowel',
      '/peers/member-uuid',
      '/profile',
      '/profile/details',
      '/profile/answers',
      '/events/new',
      '/events/invites',
      '/events/abc/edit',
      '/events/abc/guests',
      '/events/abc/check-in',
      '/events/abc/check-ins',
      '/events/organizations/org-42/edit',
      '/events/organizations/org-42/review',
      '/organizations/manage',
      '/me/qr',
      '/admin',
      '/strikes/flag/123',
      '/anonymous',
      '/stop/token',
      '/t/short',
      '/delete-account',
    ]) {
      expect(classifyTrialScreen(sensitive), sensitive).toBe('/other');
      expect(isTrackedScreen(classifyTrialScreen(sensitive))).toBe(false);
    }

    // Written out, so a screen added to either list has to be decided here too.
    const replayed = ['/home', '/events', '/events/:id'];
    const heatmapped = [
      ...replayed,
      '/about',
      '/terms',
      '/privacy',
      '/organizations',
      '/wheelie-points',
    ];
    expect(trialScreens.filter(isReplayScreen)).toEqual([...replayed, '/organizations']);
    expect(trialScreens.filter(isHeatmapScreen)).toEqual(heatmapped);
    for (const path of ['/about/member-1', '/wheelie-points/leaderboard', '/child-safety']) {
      expect(classifyTrialScreen(path), path).toBe('/other');
    }
  });

  it('classifies referrers broadly and strips non-bundle error frames', () => {
    expect(classifyReferrer('', 'https://tests.thesciclub.com')).toBe('direct');
    expect(
      classifyReferrer('https://tests.thesciclub.com/events', 'https://tests.thesciclub.com'),
    ).toBe('internal');
    expect(
      classifyReferrer('https://www.google.com/search?q=secret', 'https://tests.thesciclub.com'),
    ).toBe('search');
    expect(sanitizeSourceFrame('assets/app-Ab12_cd.js:42:17')).toBe('assets/app-Ab12_cd.js:42:17');
    expect(sanitizeSourceFrame('https://tests.thesciclub.com/secret?token=1')).toBeUndefined();
    expect(sanitizeSourceFrame('TypeError: private email')).toBeUndefined();
  });
});

describe('session clock and UUIDv7 rotation', () => {
  it('generates valid UUIDv7 sessions and rotates on 30m idle and before 24h', () => {
    const clock = new TrialSessionClock();
    const t0 = Date.UTC(2026, 11, 29, 12, 0, 0);
    const anon = clock.getAnonymousId();
    expect(anon).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const s0 = clock.current(t0);
    expect(s0.sessionId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(uuidv4()).not.toBe(uuidv7(t0));

    // Active within 30m keeps session.
    expect(clock.touchActivity(t0 + 10 * 60_000)).toBe(false);
    expect(clock.current(t0 + 10 * 60_000).sessionId).toBe(s0.sessionId);

    // Idle >= 30m rotates.
    expect(clock.touchActivity(t0 + 10 * 60_000 + TRIAL_SESSION_IDLE_MS)).toBe(true);
    const s1 = clock.current(t0 + 10 * 60_000 + TRIAL_SESSION_IDLE_MS);
    expect(s1.sessionId).not.toBe(s0.sessionId);

    // Continuous activity nearing 24h rotates before 24h limit.
    let now = s1.sessionStartMs;
    let rotatedForMax = false;
    for (let i = 0; i < 60; i += 1) {
      now += 25 * 60_000;
      if (clock.touchActivity(now)) {
        rotatedForMax = true;
        break;
      }
    }
    expect(rotatedForMax).toBe(true);
    expect(now - s1.sessionStartMs).toBeLessThan(TRIAL_SESSION_MAX_MS + 25 * 60_000);
  });
});

describe('transport batching and single retry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('splits batches by 25 events, 32 KiB, identity, and session and retries at most once with same event_id', async () => {
    const baseMs = Date.UTC(2026, 11, 29, 12, 0, 0);
    const sid = uuidv7(baseMs);
    const makeEv = (i: number, distinctId = MEMBER_ID): TrialEvent => ({
      distinct_id: distinctId,
      session_id: sid,
      platform: 'web',
      device: 'phone',
      viewport_band: 'sm',
      release: '2026-12-29T18:30',
      app_version: null,
      event_id: uuidv7(baseMs + i),
      occurred_at: new Date(baseMs + i).toISOString(),
      screen: '/other',
      event: 'message_sent',
      properties: {},
    });

    const events = Array.from({ length: TRIAL_MAX_BATCH_EVENTS + 3 }, (_, i) => makeEv(i));
    const batches = splitTrialBatches(events);
    expect(batches).toHaveLength(2);
    expect(batches[0]?.events).toHaveLength(TRIAL_MAX_BATCH_EVENTS);
    expect(batches[1]?.events).toHaveLength(3);
    for (const b of batches) {
      expect(new TextEncoder().encode(JSON.stringify(b)).byteLength).toBeLessThanOrEqual(
        TRIAL_MAX_BATCH_BYTES,
      );
    }

    // Mixed distinct_id splits into separate batches.
    const mixed = splitTrialBatches([makeEv(1, MEMBER_ID), makeEv(2, OTHER_MEMBER_ID)]);
    expect(mixed).toHaveLength(2);

    // Transient 500 retries once with identical event_id and occurred_at; 400 never retries.
    const sentBodies: string[] = [];
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce((_url, init) => {
        sentBodies.push(typeof init?.body === 'string' ? init.body : '');
        return Promise.resolve(new Response(null, { status: 503 }));
      })
      .mockImplementationOnce((_url, init) => {
        sentBodies.push(typeof init?.body === 'string' ? init.body : '');
        return Promise.resolve(new Response(null, { status: 204 }));
      })
      .mockImplementationOnce(() => Promise.resolve(new Response(null, { status: 400 })));

    const singleBatch: TrialBatch = { events: [makeEv(99)] };
    // Refuse m_ batch without proof.
    expect(await sendTrialBatch('', singleBatch, false, null)).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(await sendTrialBatch('', singleBatch, false, MEMBER_PROOF)).toBe(true);
    expect(sentBodies).toHaveLength(2);
    expect(sentBodies[0]).toBe(sentBodies[1]);

    expect(await sendTrialBatch('', singleBatch, false, MEMBER_PROOF)).toBe(false);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it('clips replay cards at both edges of the feed, leaving fixed navigation clear', () => {
    const host = document.createElement('main');
    const feed = document.createElement('div');
    feed.className = 'flex-1 overflow-y-auto';
    Object.defineProperty(feed, 'clientHeight', { value: 600 });
    feed.getBoundingClientRect = () => new DOMRect(0, 60, 390, 600);
    host.append(feed);
    document.body.append(host);
    try {
      for (const top of [-120, 20, 610, 680]) {
        const card = document.createElement('article');
        card.getBoundingClientRect = () => new DOMRect(0, top, 390, 100);
        feed.append(card);
      }
      expect(captureGeometryBlocks(host).map(({ y, height }) => [y, height])).toEqual([
        [60, 60],
        [610, 50],
      ]);
    } finally {
      host.remove();
    }
  });

  it('captures the visible end of a long feed without storing distant rows', () => {
    const host = document.createElement('main');
    document.body.append(host);
    try {
      for (let i = 0; i < 900; i++) {
        const row = document.createElement('p');
        row.getBoundingClientRect = () => new DOMRect(0, (i - 880) * 20, 300, 18);
        host.append(row);
      }
      const blocks = captureGeometryBlocks(host);
      expect(blocks.filter((b) => b.y >= 0)).toHaveLength(20);
      expect(blocks.every((b) => b.y + b.height >= -window.innerHeight)).toBe(true);
    } finally {
      host.remove();
    }
  });

  it('enforces byte-aware snapshot bound, delivers 2 of 2 snapshots for 900/1200/1500 blocks in order under 96 KiB with bounded geometry, fails if only viewport delivered, aborts on withdrawal/identity change, and stops capture+indicator on client refusals', async () => {
    expect(TRIAL_MAX_REPLAY_BYTES).toBe(96 * 1024);

    // 1. captureGeometryBlocks enforces both 600-block AND 48 KiB byte-aware bounds.
    const host = document.createElement('main');
    for (let i = 0; i < 900; i += 1) {
      const p = document.createElement('p');
      vi.spyOn(p, 'getBoundingClientRect').mockReturnValue({
        left: -999_999,
        top: 0,
        width: 999_999,
        height: 999_999,
        right: 0,
        bottom: 999_999,
        x: -999_999,
        y: 0,
        toJSON: () => ({}),
      });
      host.append(p);
    }
    document.body.append(host);
    const captured = captureGeometryBlocks(host);
    host.remove();
    expect(captured.length).toBeGreaterThan(0);
    expect(captured.length).toBeLessThanOrEqual(600);
    expect(new TextEncoder().encode(JSON.stringify(captured)).byteLength).toBeLessThanOrEqual(
      48 * 1024,
    );

    const makeBlocks = (count: number) =>
      Array.from({ length: count }, (_, i) => ({
        id: i + 1,
        kind: 'panel' as const,
        x: 10,
        y: i * 12,
        width: 120,
        height: 12,
      }));
    const now = Date.now();
    const sid = uuidv7(now);
    const baseReplay: Omit<TrialReplay, 'frames'> = {
      distinct_id: MEMBER_ID,
      session_id: sid,
      platform: 'web',
      device: 'phone',
      viewport_band: 'sm',
      release: null,
      app_version: null,
      screen: '/home',
      window_id: sid,
    };

    // 2. Opus repro: [viewport, snap1, snap2] with 900, 1200, and 1500 blocks delivers 2 of 2 snapshots
    // in chronological order under 96 KiB without silently dropping the tail.
    for (const blockCount of [900, 1200, 1500]) {
      const replay: TrialReplay = {
        ...baseReplay,
        frames: [
          { type: 4, timestamp: now, data: { width: 390, height: 844 } },
          {
            type: 2,
            timestamp: now + 100,
            data: { blocks: makeBlocks(blockCount), scrollY: 0, documentHeight: blockCount * 12 },
          },
          {
            type: 2,
            timestamp: now + 200,
            data: { blocks: makeBlocks(blockCount), scrollY: 50, documentHeight: blockCount * 12 },
          },
        ],
      };
      const deliveredChunks: TrialReplay[] = [];
      const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
        const body = typeof init?.body === 'string' ? init.body : '';
        expect(new TextEncoder().encode(body).byteLength).toBeLessThanOrEqual(
          TRIAL_MAX_REPLAY_BYTES,
        );
        deliveredChunks.push(JSON.parse(body) as TrialReplay);
        return Promise.resolve(new Response(null, { status: 204 }));
      });
      expect(await sendTrialReplay('', replay, MEMBER_PROOF)).toBe(true);
      const deliveredFrames = deliveredChunks.flatMap((c) => c.frames);
      expect(deliveredFrames.map((f) => f.timestamp)).toEqual([now, now + 100, now + 200]);
      expect(deliveredFrames.filter((f) => f.type === 2)).toHaveLength(2);
      spy.mockRestore();
    }

    // 3. Multi-frame burst (6 large frames) chunks ALL 6 in order without silently dropping tail.
    const sixLargeFrames: TrialReplay = {
      ...baseReplay,
      frames: Array.from({ length: 6 }, (_, idx) => ({
        type: 2 as const,
        timestamp: now + idx * 100,
        data: { blocks: makeBlocks(900), scrollY: idx * 50, documentHeight: 12000 },
      })),
    };
    const allChunks = splitTrialReplayChunks(sixLargeFrames);
    expect(allChunks).toHaveLength(6);
    expect(allChunks.flatMap((c) => c.frames).map((f) => f.timestamp)).toEqual(
      sixLargeFrames.frames.map((f) => f.timestamp),
    );
    for (const chunk of allChunks) {
      expect(new TextEncoder().encode(JSON.stringify(chunk)).byteLength).toBeLessThanOrEqual(
        TRIAL_MAX_REPLAY_BYTES,
      );
    }

    // 4. Do NOT report success if only viewport was delivered (snapshot chunk fails with 503).
    const viewportThenSnap: TrialReplay = {
      ...baseReplay,
      frames: [
        { type: 4, timestamp: now, data: { width: 390, height: 844 } },
        {
          type: 2,
          timestamp: now + 100,
          data: { blocks: makeBlocks(1500), scrollY: 0, documentHeight: 18000 },
        },
      ],
    };
    const partialSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    expect(await sendTrialReplay('', viewportThenSnap, MEMBER_PROOF)).toBe(false);
    partialSpy.mockRestore();

    // 5. Abort remaining chunks on withdrawal (AbortController) OR changed identity (shouldContinue=false).
    const twoChunkReplay: TrialReplay = {
      ...baseReplay,
      frames: [
        {
          type: 2,
          timestamp: now,
          data: { blocks: makeBlocks(900), scrollY: 0, documentHeight: 12000 },
        },
        {
          type: 2,
          timestamp: now + 100,
          data: { blocks: makeBlocks(900), scrollY: 50, documentHeight: 12000 },
        },
      ],
    };
    const abortCtrl = new AbortController();
    const withdrawSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      abortCtrl.abort();
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    expect(
      await sendTrialReplay('', twoChunkReplay, MEMBER_PROOF, { signal: abortCtrl.signal }),
    ).toBe(false);
    expect(withdrawSpy).toHaveBeenCalledTimes(1);
    withdrawSpy.mockRestore();

    let identityStillSame = true;
    const identitySpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      identityStillSame = false;
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    expect(
      await sendTrialReplay('', twoChunkReplay, MEMBER_PROOF, {
        shouldContinue: () => identityStillSame,
      }),
    ).toBe(false);
    expect(identitySpy).toHaveBeenCalledTimes(1);
    identitySpy.mockRestore();

    // 6. Runtime stops capture + indicator for the visit on a client refusal without repeated uploads.
    vi.useFakeTimers();
    try {
      for (const status of [400, 403, 404, 413, 429, 500, 502] as const) {
        localStorage.clear();
        sessionStorage.clear();
        resetTrialConsent();
        resetTrialAuthBridge();
        setTrialBaseOverride('');

        const { container } = render(
          <main>
            <article>
              <p>Box</p>
            </article>
          </main>,
        );
        let boxH = 40;
        for (const el of container.querySelectorAll('*')) {
          vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => ({
            left: 10,
            top: 20,
            width: 120,
            height: boxH,
            right: 130,
            bottom: 20 + boxH,
            x: 10,
            y: 20,
            toJSON: () => ({}),
          }));
        }

        const exp = Math.floor(Date.now() / 1000) + 3600;
        const b64 = (obj: unknown) =>
          btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
        const proof = `${b64({ alg: 'HS256' })}.${b64({ sub: MEMBER_ID, exp })}.sig`;
        let replayPosts = 0;

        vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
          const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
          if (url.endsWith('/analytics/identity')) {
            return Promise.resolve(jsonResponse({ id: MEMBER_ID, proof }));
          }
          if (url.endsWith('/analytics/flags')) {
            return Promise.resolve(
              jsonResponse({
                flag: false,
                variant: null,
                survey: false,
                kill_switch: false,
                replay_allowed: true,
              }),
            );
          }
          if (url.endsWith('/analytics/replay')) {
            replayPosts += 1;
            return Promise.resolve(new Response(null, { status }));
          }
          return Promise.resolve(new Response(null, { status: 204 }));
        });

        const unsub = subscribeTrialAuth(() => undefined);
        notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-1' });
        unsub();
        setAnalyticsConsent('granted');
        setReplayConsent(true, 'user-1');

        const client = startTrialClient('/home');
        client.setRecordingControlMounted(true);
        await vi.advanceTimersByTimeAsync(10);
        expect(client.getUiStatus().recordingActive).toBe(true);

        // Client refusals stop immediately. Temporary failures get two more
        // chances to capture a fresh picture before the visit stops recording.
        const allowedAttempts = status >= 500 ? 3 : 1;
        await vi.advanceTimersByTimeAsync(allowedAttempts * 3000 + 100);
        expect(replayPosts).toBe(allowedAttempts);
        expect(client.getUiStatus().recordingActive).toBe(false);
        expect(client.getUiStatus().replayServerAllowed).toBe(false);

        // Subsequent user activity, DOM mutations, route moves, and timer ticks make ZERO more uploads.
        boxH = 80;
        document.dispatchEvent(new Event('pointerdown'));
        client.onRouteChange('/events');
        client.onRouteChange('/home');
        await vi.advanceTimersByTimeAsync(30_000);
        expect(replayPosts).toBe(allowedAttempts);
        expect(client.getUiStatus().recordingActive).toBe(false);

        stopTrialClient();
        cleanup();
        vi.restoreAllMocks();
      }
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('consent-gated runtime, privacy invariants, and geometry-only replay', () => {
  const originalDnt = Object.getOwnPropertyDescriptor(navigator, 'doNotTrack');
  const originalGpc = Object.getOwnPropertyDescriptor(navigator, 'globalPrivacyControl');

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetTrialConsent();
    resetTrialAuthBridge();
    setTrialBaseOverride('');
  });

  afterEach(() => {
    stopTrialClient();
    cleanup();
    resetTrialConsent();
    resetTrialAuthBridge();
    setTrialBaseOverride(undefined);
    vi.restoreAllMocks();
    if (originalDnt) Object.defineProperty(navigator, 'doNotTrack', originalDnt);
    else delete (navigator as unknown as Record<string, unknown>).doNotTrack;
    if (originalGpc) Object.defineProperty(navigator, 'globalPrivacyControl', originalGpc);
    else delete (navigator as unknown as Record<string, unknown>).globalPrivacyControl;
  });

  it('sends nothing before consent and honors DNT/GPC even after consent', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 204 }));
    const client = startTrialClient('/home');
    client.trackAction('post_opened');
    await client.flush(false);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Grant consent while GPC is active -> still blocks all sends (including flags).
    Object.defineProperty(navigator, 'globalPrivacyControl', { value: true, configurable: true });
    setAnalyticsConsent('granted');
    expect(getTrialConsent().analyticsAllowed).toBe(false);
    client.trackAction('post_opened');
    await client.flush(false);
    expect(fetchSpy).not.toHaveBeenCalled();

    // Missing/invalid flags response drops pending capture and disables instrumentation.
    delete (navigator as unknown as Record<string, unknown>).globalPrivacyControl;
    const failSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('not json', { status: 500 }));
    stopTrialClient();
    const client2 = startTrialClient('/home');
    client2.trackAction('post_opened');
    await vi.waitFor(() => {
      expect(client2.getUiStatus().killSwitch).toBe(true);
    });
    const callsAfterFail = failSpy.mock.calls.length;
    await client2.flush(false);
    expect(failSpy.mock.calls.length).toBe(callsAfterFail);
  });

  it.each([false, true])(
    'waits for the stop decision without duplicating requests after a failure: %s',
    async (failed) => {
      vi.useFakeTimers();
      try {
        const requests: string[] = [];
        let release!: (response: Response) => void;
        const pending = new Promise<Response>((done) => {
          release = done;
        });
        vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
          requests.push(
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
          );
          if (failed && requests.length === 1)
            return Promise.resolve(new Response(null, { status: 503 }));
          return pending;
        });
        setAnalyticsConsent('granted');
        const client = startTrialClient('/home');
        await vi.advanceTimersByTimeAsync(20);
        if (failed) vi.setSystemTime(Date.now() + 65000);
        for (let i = 0; i < 20; i++) client.onRouteChange(i % 2 ? '/home' : '/events');
        const flush = client.flush();
        release(
          jsonResponse({
            kill_switch: true,
            flag: false,
            variant: null,
            survey: false,
            replay_allowed: false,
          }),
        );
        await vi.advanceTimersByTimeAsync(10);
        await flush;
        expect(requests).toEqual(
          failed ? ['/analytics/flags', '/analytics/flags'] : ['/analytics/flags'],
        );
        expect(client.getUiStatus().killSwitch).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it.each(['/join', '/home'])(
    'updates an unanswered consent card across sign-in on %s',
    (pathname) => {
      render(<TrialConsentBanner pathname={pathname} />);
      expect(screen.getByText(/covers signed-out activity/)).toBeInTheDocument();
      act(() => {
        notifyTrialAuth({ userId: 'member-fixture', accessToken: 'fixture-token' });
      });
      expect(screen.queryByText(/covers signed-out activity/)).toBeNull();
      expect(screen.getByText(/coded ID connects your visits across devices/)).toBeInTheDocument();
      expect(getTrialConsent().analyticsChoice).toBe('unset');
      act(() => {
        notifyTrialAuth(null);
      });
      expect(screen.getByText(/covers signed-out activity/)).toBeInTheDocument();
      expect(screen.queryByText(/coded ID connects your visits across devices/)).toBeNull();
    },
  );

  it('drops a fast Join when the anonymous flag decision is pending at sign-in', async () => {
    let resolve!: (value: Response) => void;
    const pending = new Promise<Response>((done) => {
      resolve = done;
    });
    const requests: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      requests.push(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      return pending;
    });
    setAnalyticsConsent('granted');
    const client = startTrialClient('/join');
    client.trackAction('join_started');
    notifyTrialAuth({ userId: 'new-account', accessToken: 'fixture-token' });
    resolve(
      jsonResponse({
        flag: true,
        variant: null,
        survey: false,
        kill_switch: false,
        replay_allowed: false,
      }),
    );
    await new Promise((done) => setTimeout(done, 10));
    await client.flush();
    expect(getTrialConsent().analyticsAllowed).toBe(false);
    expect(requests).toEqual(['/analytics/flags']);
  });

  it('supports pre-login anonymous consent, action screen defaults, pageleave pairing, and member pseudonym without merging', async () => {
    const calls: { url: string; headers: Headers; body: unknown; redirect?: RequestRedirect }[] =
      [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers);
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      calls.push({ url, headers, body, ...(init?.redirect ? { redirect: init.redirect } : {}) });
      if (url.endsWith('/analytics/identity')) {
        return Promise.resolve(jsonResponse({ id: MEMBER_ID, proof: MEMBER_PROOF }));
      }
      if (url.endsWith('/analytics/flags')) {
        return Promise.resolve(
          jsonResponse({
            flag: true,
            variant: 'variant',
            survey: true,
            kill_switch: false,
            replay_allowed: true,
          }),
        );
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    const client = startTrialClient('/join');
    // Pre-login consent banner renders on /join with no credentials.
    render(<TrialConsentBanner pathname="/join" />);
    fireEvent.click(screen.getByRole('button', { name: 'Allow test analytics' }));

    // Categorical login action on /join uses /other; zero $pageview emitted for /join.
    client.trackAction('login_started');
    await client.flush(false);

    const firstEventCall = calls.find((c) => c.url === '/analytics/events');
    expect(firstEventCall).toBeDefined();
    const firstBatch = firstEventCall?.body as TrialBatch;
    expect(firstBatch.events).toHaveLength(1);
    expect(firstBatch.events[0]).toMatchObject({
      event: 'login_started',
      screen: '/other',
      properties: {},
    });
    const anonId = firstBatch.events[0]?.distinct_id;
    expect(anonId).toMatch(/^[0-9a-f-]+$/);
    expect(anonId?.startsWith('m_')).toBe(false);

    // Navigate to /home -> emits $pageview; navigate to /events -> emits $pageleave with matching pageview_id.
    client.onRouteChange('/home');
    client.trackAction('message_sent'); // Defaults to /other even on /home per 04e62f3e
    client.trackAction('event_opened'); // Context action keeps /home
    client.onRouteChange('/events');
    await client.flush(false);

    const allEvents = calls
      .filter((c) => c.url === '/analytics/events')
      .flatMap((c) => (c.body as TrialBatch).events);

    const homeView = allEvents.find((e) => e.event === '$pageview' && e.screen === '/home');
    const homeLeave = allEvents.find((e) => e.event === '$pageleave' && e.screen === '/home');
    expect(homeView).toBeDefined();
    expect(homeLeave).toBeDefined();
    if (homeLeave?.event === '$pageleave') {
      expect(homeLeave.properties.pageview_id).toBe(homeView?.event_id);
      expect(homeLeave.properties.scroll_depth_pct).toBeGreaterThanOrEqual(0);
      expect(homeLeave.properties.scroll_depth_pct).toBeLessThanOrEqual(100);
      expect(homeLeave.properties.max_content_px).toBeGreaterThanOrEqual(0);
    }

    const msgAction = allEvents.find((e) => e.event === 'message_sent');
    const evAction = allEvents.find((e) => e.event === 'event_opened');
    expect(msgAction?.screen).toBe('/other');
    expect(evAction?.screen).toBe('/home');

    // Expose A/B variant once (second call is deduplicated).
    client.trialExposed();
    client.trialExposed();
    await client.flush(false);
    const exposures = calls
      .filter((c) => c.url === '/analytics/events')
      .flatMap((c) => (c.body as TrialBatch).events)
      .filter((e) => e.event === '$feature_flag_called');
    expect(exposures).toHaveLength(1);

    // Sign-in hands in-memory token to /analytics/identity ONLY; never elsewhere.
    // X-Trial-Proof is sent only for the matching member, never for anonymous calls.
    notifyTrialAuth({ userId: 'user-1', accessToken: 'secret-jwt-token' });
    expect(getTrialConsent().analyticsAllowed).toBe(false);
    setAnalyticsConsent('granted');
    expect(getTrialAuthSession()).toEqual({ userId: 'user-1', accessToken: 'secret-jwt-token' });
    await vi.waitFor(() => {
      expect(calls.some((c) => c.url === '/analytics/identity')).toBe(true);
      expect(
        calls.some(
          (c) => c.url === '/analytics/flags' && c.headers.get('X-Trial-Proof') === MEMBER_PROOF,
        ),
      ).toBe(true);
    });
    client.trackAction('post_opened');
    await client.flush(false);
    const memberEventCall = calls.find(
      (c) => c.url === '/analytics/events' && c.headers.get('X-Trial-Proof') === MEMBER_PROOF,
    );
    expect(memberEventCall).toBeDefined();
    expect(firstEventCall?.headers.get('X-Trial-Proof')).toBeNull();
    for (const c of calls) {
      expect(c.redirect).toBe('error');
      if (c.url === '/analytics/identity') {
        expect(c.headers.get('Authorization')).toBe('Bearer secret-jwt-token');
      } else {
        expect(c.headers.get('Authorization')).toBeNull();
        expect(JSON.stringify(c.body)).not.toContain('secret-jwt-token');
        expect(JSON.stringify(c.body)).not.toContain('user-1');
      }
    }

    // Login funnel continuity: login_started was tracked before sign-in, so
    // login_completed was emitted under the anonymous ID before flushing & rotating.
    const allPostedEvents = calls
      .filter((c) => c.url === '/analytics/events')
      .flatMap((c) => (c.body as TrialBatch).events);
    const loginCompleted = allPostedEvents.find((e) => e.event === 'login_completed');
    expect(loginCompleted).toBeDefined();
    expect(loginCompleted?.screen).toBe('/other');
    expect(loginCompleted?.distinct_id).toBe(anonId);

    // Sign out clears session AND member consent on shared devices; the next
    // signed-out tester must opt in again before join_started -> join_completed tracks.
    notifyTrialAuth(null);
    expect(getTrialAuthSession()).toBeNull();
    expect(getTrialConsent().analyticsAllowed).toBe(false);
    expect(getTrialConsent().analyticsChoice).toBe('unset');
    setAnalyticsConsent('granted');
    await vi.waitFor(() => {
      expect(client.getTools().flag).toBe(true);
    });
    client.trackAction('join_started');
    notifyTrialAuth({ userId: 'user-2', accessToken: 'secret-jwt-2' });
    await vi.waitFor(() => {
      const evs = calls
        .filter((c) => c.url === '/analytics/events')
        .flatMap((c) => (c.body as TrialBatch).events);
      expect(evs.some((e) => e.event === 'join_completed')).toBe(true);
    });
    const postSignOutEvents = calls
      .filter((c) => c.url === '/analytics/events')
      .flatMap((c) => (c.body as TrialBatch).events);
    const joinStarted = postSignOutEvents.find((e) => e.event === 'join_started');
    const joinCompleted = postSignOutEvents.find((e) => e.event === 'join_completed');
    expect(joinCompleted?.screen).toBe('/other');
    expect(joinCompleted?.distinct_id).toBe(joinStarted?.distinct_id);
    expect(joinCompleted?.distinct_id).not.toBe(anonId);
    expect(joinCompleted?.distinct_id).not.toBe(MEMBER_ID);
  });

  it('only captures fixed labels and geometry, excluding private text, badges and URLs, and stops on sensitive overlay', () => {
    const { container } = render(
      <>
        <nav aria-label="Main">
          <a href="/me" data-trial-control="me">
            <span>CANARY_BADGE</span>
          </a>
        </nav>
        <main>
          <article>
            <h1>CANARY_MEMBER_NAME</h1>
            <p>CANARY_PRIVATE_MESSAGE</p>
            <button type="button" data-trial-control="open_post" aria-label="CANARY_ARIA">
              CANARY_BUTTON
            </button>
            <img alt="CANARY_ALT" src="https://supabase.co/storage/CANARY_PHOTO.jpg" />
            <a href="https://tests.thesciclub.com/chat/t/CANARY_THREAD">CANARY_LINK</a>
          </article>
        </main>
      </>,
    );
    // Give elements deterministic boxes in jsdom.
    for (const el of container.querySelectorAll('*')) {
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
        left: 10,
        top: 20,
        width: 120,
        height: 30,
        right: 130,
        bottom: 50,
        x: 10,
        y: 20,
        toJSON: () => ({}),
      });
    }

    const blocks = captureGeometryBlocks(container.querySelector('main'));
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.some((b) => b.label === 'open_post')).toBe(true);
    expect(blocks.filter((b) => b.label === 'me')).toHaveLength(1);
    expect(blocks).toHaveLength(7);
    const serialized = JSON.stringify(blocks);
    for (const canary of [
      'CANARY_BADGE',
      'CANARY_MEMBER_NAME',
      'CANARY_ARIA',
      'CANARY_PRIVATE_MESSAGE',
      'CANARY_ALT',
      'CANARY_PHOTO',
      'CANARY_THREAD',
      'CANARY_LINK',
    ]) {
      expect(serialized).not.toContain(canary);
    }

    // Recorder stops and discards frames when sensitive overlay appears.
    const flushed: TrialReplay['frames'][] = [];
    const recorder = new TrialGeometryRecorder({
      getTimestamp: () => Date.now(),
      isAllowed: () => true,
      onFlush: (_screen, frames) => {
        flushed.push(frames);
        return true;
      },
      onActiveChange: () => undefined,
    });
    recorder.start('/home');
    expect(recorder.isActive()).toBe(true);

    const sensitive = document.createElement('div');
    sensitive.setAttribute('data-trial-sensitive', '');
    document.body.append(sensitive);
    expect(hasSensitiveOverlay()).toBe(true);
    recorder.flush();
    expect(flushed).toHaveLength(0);
    sensitive.remove();
    recorder.stop(true);
  });

  it('renders Settings switches and stops masked playback via indicator Stop button', () => {
    const unsub = subscribeTrialAuth(() => undefined);
    notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-1' });
    unsub();
    setAnalyticsConsent('granted');
    setReplayConsent(true, 'user-1');
    render(
      <>
        <TrialSettingsCard />
        <TrialRecordingIndicator />
      </>,
    );
    expect(screen.getByRole('switch', { name: 'Test site analytics' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByRole('switch', { name: 'Masked test recording' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Test site analytics' }));
    expect(getTrialConsent().analyticsAllowed).toBe(false);
    expect(getTrialConsent().replayAllowed).toBe(false);
  });

  it('captures only allowlisted data-trial-control clicks, sanitizes error frames, honors kill_switch, and never retries replay', async () => {
    const eventsSent: TrialEvent[] = [];
    let replayAttempts = 0;
    let killSwitch = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/analytics/flags')) {
        return Promise.resolve(
          jsonResponse({
            flag: false,
            variant: null,
            survey: false,
            kill_switch: killSwitch,
            replay_allowed: true,
          }),
        );
      }
      if (url.endsWith('/analytics/events')) {
        const batch = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as TrialBatch;
        eventsSent.push(...batch.events);
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      if (url.endsWith('/analytics/replay')) {
        replayAttempts += 1;
        return Promise.resolve(new Response(null, { status: 503 }));
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    setAnalyticsConsent('granted');
    const client = startTrialClient('/home');
    render(
      <main>
        <button type="button" data-trial-control="rsvp">
          Secret Event Name
        </button>
        <button type="button" data-trial-control="unlisted_control">
          Ignore Me
        </button>
      </main>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Secret Event Name' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ignore Me' }));
    client.trackErrorCode('network', 'assets/app-Ab12.js:12:4');
    client.trackErrorCode('render', 'https://private.example/token=secret');
    await client.flush(false);

    const clicks = eventsSent.filter((e) => e.event === '$autocapture');
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.properties).toEqual({ control_id: 'rsvp' });
    expect(JSON.stringify(eventsSent)).not.toContain('Secret Event Name');
    expect(JSON.stringify(eventsSent)).not.toContain('unlisted_control');

    const errors = eventsSent.filter((e) => e.event === '$exception');
    expect(errors).toHaveLength(2);
    expect(errors[0]?.properties).toEqual({ code: 'network', frame: 'assets/app-Ab12.js:12:4' });
    expect(errors[1]?.properties).toEqual({ code: 'render' });

    // Replay never retries on 503, and refuses m_ without proof.
    const { sendTrialReplay } = await import('@/lib/posthog/transport');
    const sid = uuidv7();
    const sampleReplay = {
      distinct_id: MEMBER_ID,
      session_id: sid,
      platform: 'web' as const,
      device: 'phone' as const,
      viewport_band: 'sm' as const,
      release: null,
      app_version: null,
      screen: '/home' as const,
      window_id: sid,
      frames: [{ type: 4 as const, timestamp: Date.now(), data: { width: 390, height: 844 } }],
    };
    expect(await sendTrialReplay('', sampleReplay, null)).toBe(false);
    expect(replayAttempts).toBe(0);
    const ok = await sendTrialReplay('', sampleReplay, MEMBER_PROOF);
    expect(ok).toBe(false);
    expect(replayAttempts).toBe(1);

    // Server kill_switch stops capture cleanly.
    killSwitch = true;
    notifyTrialAuth({ userId: 'u2', accessToken: 'tok' });
    expect(getTrialConsent().analyticsAllowed).toBe(false);
    setAnalyticsConsent('granted');
    await vi.waitFor(() => {
      expect(client.getUiStatus().killSwitch).toBe(true);
    });
    const before = eventsSent.length;
    client.trackAction('post_opened');
    await client.flush(false);
    expect(eventsSent.length).toBe(before);
  });

  it('re-exchanges proof on same-user token refresh, ignores stale token responses, and falls back to anonymous on proof expiry or 401', async () => {
    const makeJwtProof = (expSec: number, tag: string) => {
      const b64 = (obj: unknown) =>
        btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
      return `${b64({ alg: 'HS256', typ: 'trial+jwt' })}.${b64({ sub: MEMBER_ID, exp: expSec, tag })}.sig`;
    };

    const nowSec = Math.floor(Date.now() / 1000);
    const proof1 = makeJwtProof(nowSec + 300, 'p1');
    const proof2 = makeJwtProof(nowSec + 3600, 'p2');
    const proof3 = makeJwtProof(nowSec + 3600, 'p3');

    const identityResolvers = new Map<string, (res: Response) => void>();
    const sentProofs: (string | null)[] = [];
    const sentDistinctIds: string[] = [];
    let rejectProof2With401 = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers);
      if (url.endsWith('/analytics/identity')) {
        const auth = headers.get('Authorization') ?? '';
        if (auth === 'Bearer tok-1') {
          return Promise.resolve(jsonResponse({ id: MEMBER_ID, proof: proof1 }));
        }
        return new Promise<Response>((resolve) => {
          identityResolvers.set(auth, resolve);
        });
      }
      if (url.endsWith('/analytics/flags')) {
        return Promise.resolve(
          jsonResponse({
            flag: true,
            variant: 'control',
            survey: false,
            kill_switch: false,
            replay_allowed: false,
          }),
        );
      }
      if (url.endsWith('/analytics/events')) {
        const proof = headers.get('X-Trial-Proof');
        const batch = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as TrialBatch;
        if (rejectProof2With401 && proof === proof2) {
          return Promise.resolve(new Response(null, { status: 401 }));
        }
        sentProofs.push(proof);
        for (const ev of batch.events) sentDistinctIds.push(ev.distinct_id);
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    setAnalyticsConsent('granted');
    const client = startTrialClient('/home');
    notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-1' });
    expect(getTrialConsent().analyticsAllowed).toBe(false);
    setAnalyticsConsent('granted');

    await vi.waitFor(() => {
      expect(sentProofs.length).toBeGreaterThanOrEqual(0);
      expect(client.getTools().flag).toBe(true);
    });
    // Wait until initial member identity + member flags have settled.
    await vi.waitFor(async () => {
      client.trackAction('post_opened');
      await client.flush(false);
      expect(sentProofs.at(-1)).toBe(proof1);
    });

    // Trigger two rapid same-user refreshes: tok-stale starts first, tok-fresh arrives second.
    notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-stale' });
    notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-fresh' });
    await vi.waitFor(() => {
      expect(identityResolvers.has('Bearer tok-stale')).toBe(true);
      expect(identityResolvers.has('Bearer tok-fresh')).toBe(true);
    });

    // Resolve tok-fresh first with proof2, then resolve tok-stale late with proof3 -> proof3 MUST be ignored.
    identityResolvers.get('Bearer tok-fresh')?.(jsonResponse({ id: MEMBER_ID, proof: proof2 }));
    await new Promise((r) => setTimeout(r, 10));
    identityResolvers.get('Bearer tok-stale')?.(jsonResponse({ id: MEMBER_ID, proof: proof3 }));
    await new Promise((r) => setTimeout(r, 10));

    client.trackAction('post_opened');
    await client.flush(false);
    expect(sentProofs.at(-1)).toBe(proof2);

    // Simulate server 401 on proof2 -> falls back to anonymous without extra identity loop until next refresh.
    rejectProof2With401 = true;
    const identityCallsBefore401 = identityResolvers.size;
    client.trackAction('post_opened');
    await client.flush(false);

    // Next action must be emitted under anonymous UUID (no X-Trial-Proof) and no extra /identity call for tok-fresh.
    client.trackAction('event_opened');
    await client.flush(false);
    expect(sentProofs.at(-1)).toBeNull();
    expect(sentDistinctIds.at(-1)?.startsWith('m_')).toBe(false);
    expect(identityResolvers.size).toBe(identityCallsBefore401);

    // Proactive local expiry guard: already-expired proof from identity falls back to anonymous immediately.
    const expiredProof = makeJwtProof(nowSec - 60, 'expired');
    notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-expired' });
    await vi.waitFor(() => {
      expect(identityResolvers.has('Bearer tok-expired')).toBe(true);
    });
    identityResolvers.get('Bearer tok-expired')?.(
      jsonResponse({ id: MEMBER_ID, proof: expiredProof }),
    );
    await new Promise((r) => setTimeout(r, 10));
    client.trackAction('post_opened');
    await client.flush(false);
    expect(sentProofs.at(-1)).toBeNull();
    expect(sentDistinctIds.at(-1)?.startsWith('m_')).toBe(false);
  });

  it('guards flag races across same-user signout/relogin and revoke/regrant, and stops unsent batches and retries on revocation', async () => {
    const flagResolvers: ((res: Response) => void)[] = [];
    const eventAttempts: { batchIndex: number; aborted: boolean }[] = [];
    let failFirstBatchWith503 = false;
    const batchResolvers: (() => void)[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/analytics/identity')) {
        return Promise.resolve(jsonResponse({ id: MEMBER_ID, proof: MEMBER_PROOF }));
      }
      if (url.endsWith('/analytics/flags')) {
        return new Promise<Response>((resolve) => {
          flagResolvers.push(resolve);
        });
      }
      if (url.endsWith('/analytics/events')) {
        const idx = eventAttempts.length;
        const record = { batchIndex: idx, aborted: false };
        eventAttempts.push(record);
        init?.signal?.addEventListener('abort', () => {
          record.aborted = true;
        });
        if (failFirstBatchWith503 && idx === 0) {
          return Promise.resolve(new Response(null, { status: 503 }));
        }
        return new Promise<Response>((resolve) => {
          batchResolvers.push(() => {
            resolve(new Response(null, { status: 204 }));
          });
        });
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    // Race 1: same-user signout -> relogin while old flags request is still in flight.
    setAnalyticsConsent('granted');
    const client = startTrialClient('/home');
    notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-a' });
    expect(getTrialConsent().analyticsAllowed).toBe(false);
    setAnalyticsConsent('granted');
    await vi.waitFor(() => {
      expect(flagResolvers.length).toBeGreaterThanOrEqual(2);
    });
    const staleSignInFlags = flagResolvers.at(-1);

    // Same user signs out (which clears member consent on shared devices), signs back in,
    // and opts in again before stale flags resolve.
    notifyTrialAuth(null);
    notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-b' });
    setAnalyticsConsent('granted');
    await vi.waitFor(() => {
      expect(flagResolvers.length).toBeGreaterThanOrEqual(3);
    });
    const freshSignInFlags = flagResolvers.at(-1);

    // Resolve the old in-flight flags response with flag=true, replay_allowed=true -> MUST NOT reactivate.
    staleSignInFlags?.(
      jsonResponse({
        flag: true,
        variant: 'variant',
        survey: true,
        kill_switch: false,
        replay_allowed: true,
      }),
    );
    await Promise.resolve();
    expect(client.getTools()).toEqual({ flag: false, variant: null, survey: false });
    expect(client.getUiStatus().replayServerAllowed).toBe(false);

    // Resolve fresh flags response -> only this one applies.
    freshSignInFlags?.(
      jsonResponse({
        flag: false,
        variant: 'control',
        survey: false,
        kill_switch: false,
        replay_allowed: false,
      }),
    );
    await vi.waitFor(() => {
      expect(client.getTools().variant).toBe('control');
    });

    // Race 2: revoke -> regrant while old flags response is in flight -> old response must not reactivate.
    const countBeforeRevokeRace = flagResolvers.length;
    setAnalyticsConsent('declined');
    setAnalyticsConsent('granted');
    await vi.waitFor(() => {
      expect(flagResolvers.length).toBeGreaterThanOrEqual(countBeforeRevokeRace + 1);
    });
    const preRevokeFlags = flagResolvers.at(-1);
    setAnalyticsConsent('declined');
    setAnalyticsConsent('granted');
    await vi.waitFor(() => {
      expect(flagResolvers.length).toBeGreaterThanOrEqual(countBeforeRevokeRace + 2);
    });
    preRevokeFlags?.(
      jsonResponse({
        flag: true,
        variant: 'variant',
        survey: true,
        kill_switch: false,
        replay_allowed: true,
      }),
    );
    await Promise.resolve();
    expect(client.getTools()).toEqual({ flag: false, variant: null, survey: false });
    expect(client.getUiStatus().replayServerAllowed).toBe(false);

    // Resolve current flags so we can queue a 2-batch flush (different session_ids via 31m idle).
    flagResolvers.at(-1)?.(
      jsonResponse({
        flag: false,
        variant: null,
        survey: false,
        kill_switch: false,
        replay_allowed: false,
      }),
    );
    await new Promise((r) => setTimeout(r, 10));

    // Race 3a: revocation stops unsent batches in a multi-batch flush and aborts in-flight fetch.
    eventAttempts.length = 0;
    const baseNow = Date.now();
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(baseNow);
    client.trackAction('post_opened');
    nowSpy.mockReturnValue(baseNow + TRIAL_SESSION_IDLE_MS + 60_000);
    client.trackAction('event_opened');
    nowSpy.mockRestore();

    const flushPromise = client.flush(false);
    await vi.waitFor(() => {
      expect(eventAttempts.length).toBe(1);
    });
    setAnalyticsConsent('declined');
    batchResolvers.at(-1)?.();
    await flushPromise;
    expect(eventAttempts).toHaveLength(1);
    expect(eventAttempts[0]?.aborted).toBe(true);

    // Race 3b: revocation during 503 retry backoff cancels retry attempt.
    const countBeforeRetry = flagResolvers.length;
    setAnalyticsConsent('granted');
    await vi.waitFor(() => {
      expect(flagResolvers.length).toBeGreaterThanOrEqual(countBeforeRetry + 1);
    });
    flagResolvers.at(-1)?.(
      jsonResponse({
        flag: false,
        variant: null,
        survey: false,
        kill_switch: false,
        replay_allowed: false,
      }),
    );
    await new Promise((r) => setTimeout(r, 10));
    eventAttempts.length = 0;
    failFirstBatchWith503 = true;
    client.trackAction('post_opened');
    const retryFlush = client.flush(false);
    await vi.waitFor(() => {
      expect(eventAttempts.length).toBe(1);
    });
    // Revoke immediately during the 400ms retry sleep.
    setAnalyticsConsent('declined');
    await retryFlush;
    expect(eventAttempts).toHaveLength(1);
  });

  it('reports final single LCP, spec session-window CLS once on hide, and omits inaccurate INP', async () => {
    const callbacks = new Map<string, (list: { getEntries: () => unknown[] }) => void>();
    const observedTypes: string[] = [];
    const OrigPO = globalThis.PerformanceObserver;
    class FakePerformanceObserver {
      private readonly cb: (list: { getEntries: () => unknown[] }) => void;
      constructor(cb: (list: { getEntries: () => unknown[] }) => void) {
        this.cb = cb;
      }
      observe(opts: { type: string }) {
        observedTypes.push(opts.type);
        callbacks.set(opts.type, this.cb);
      }
      disconnect() {
        // noop
      }
    }
    vi.stubGlobal('PerformanceObserver', FakePerformanceObserver);

    const eventsSent: TrialEvent[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/analytics/flags')) {
        return Promise.resolve(
          jsonResponse({
            flag: false,
            variant: null,
            survey: false,
            kill_switch: false,
            replay_allowed: false,
          }),
        );
      }
      if (url.endsWith('/analytics/events')) {
        const batch = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as TrialBatch;
        eventsSent.push(...batch.events);
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    try {
      setAnalyticsConsent('granted');
      const client = startTrialClient('/home');

      // 'event' observer (inaccurate INP) must NOT be registered.
      expect(observedTypes).not.toContain('event');

      // Multiple LCP candidates must NOT emit until finalized (single final candidate only).
      callbacks.get('largest-contentful-paint')?.({
        getEntries: () => [{ startTime: 400 }, { startTime: 1100 }],
      });
      callbacks.get('largest-contentful-paint')?.({
        getEntries: () => [{ startTime: 1850 }],
      });
      await client.flush(false);
      expect(eventsSent.filter((e) => e.event === '$web_vitals')).toHaveLength(0);

      // Layout shifts across two separate session windows + one hadRecentInput shift:
      // Window 1: 0.05 + 0.04 = 0.09; gap >= 1s; Window 2: 0.06 + 0.07 = 0.13 (max);
      // hadRecentInput=true (0.50) ignored; Window 3 after 5s span split: 0.02.
      callbacks.get('layout-shift')?.({
        getEntries: () => [
          { startTime: 100, value: 0.05, hadRecentInput: false },
          { startTime: 600, value: 0.04, hadRecentInput: false },
          { startTime: 2000, value: 0.06, hadRecentInput: false },
          { startTime: 2500, value: 0.07, hadRecentInput: false },
          { startTime: 2600, value: 0.5, hadRecentInput: true },
          { startTime: 7200, value: 0.02, hadRecentInput: false },
        ],
      });

      // Transition to hidden finalizes LCP (1850) and CLS (0.13) once each.
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      // A second hidden event must NOT duplicate LCP or CLS.
      document.dispatchEvent(new Event('visibilitychange'));
      await client.flush(false);

      const vitals = eventsSent
        .filter(
          (e): e is Extract<TrialEvent, { event: '$web_vitals' }> => e.event === '$web_vitals',
        )
        .map((e) => e.properties);
      expect(vitals).toEqual([
        { metric: 'LCP', value: 1850 },
        { metric: 'CLS', value: 0.13 },
      ]);
      expect(vitals.some((v) => v.metric === 'INP')).toBe(false);
    } finally {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      vi.stubGlobal('PerformanceObserver', OrigPO);
    }
  });

  it('heatmap uses inner scroller offsets, preserves fixed coords, flushes on resize, clears rage across screens, preserves clicks, and uses real no-response deadclick', async () => {
    vi.useFakeTimers();
    const snapshots: HeatmapSnapshot[] = [];
    const origWidth = window.innerWidth;
    const origHeight = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });

    const collector = new TrialHeatmapCollector(
      (snap) => {
        snapshots.push(snap);
      },
      () => false,
    );

    try {
      const { container } = render(
        <main>
          <div className="flex-1 overflow-y-auto" data-testid="scroller">
            <article>
              <button type="button" data-testid="feed-btn">
                Item
              </button>
              <div data-testid="dead-card">Static Card</div>
            </article>
          </div>
          <nav style={{ position: 'fixed', bottom: 0 }} data-testid="fixed-nav">
            <button type="button" data-testid="fixed-btn">
              Tab
            </button>
          </nav>
        </main>,
      );

      const scroller = container.querySelector<HTMLElement>('[data-testid="scroller"]');
      const feedBtn = container.querySelector<HTMLElement>('[data-testid="feed-btn"]');
      const deadCard = container.querySelector<HTMLElement>('[data-testid="dead-card"]');
      const fixedBtn = container.querySelector<HTMLElement>('[data-testid="fixed-btn"]');
      expect(scroller && feedBtn && deadCard && fixedBtn).toBeTruthy();
      if (!scroller || !feedBtn || !deadCard || !fixedBtn) return;

      // Simulate inner overflow-y-auto scroll of 420px (while window.scrollY stays 0).
      scroller.scrollTop = 420;
      collector.start('/home');

      // Click inside scrolled container -> y includes ancestor scrollTop (180 + 420 = 600).
      fireEvent.click(feedBtn, { clientX: 120, clientY: 180 });
      // Mutate DOM right after feedBtn click -> must NOT produce a false deadclick.
      feedBtn.setAttribute('data-clicked', '1');
      // Fixed nav click ignores inner scrollTop and preserves viewport coords.
      fireEvent.click(fixedBtn, { clientX: 60, clientY: 800 });
      fixedBtn.setAttribute('data-clicked', '1');

      // Resize flushes buffered points with pre-resize viewport dimensions (390x844).
      Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true });
      Object.defineProperty(window, 'innerHeight', { value: 768, configurable: true });
      window.dispatchEvent(new Event('resize'));
      expect(snapshots).toHaveLength(1);
      expect(snapshots[0]?.width).toBe(390);
      expect(snapshots[0]?.height).toBe(844);
      expect(snapshots[0]?.points).toEqual([
        { x: 120, y: 600, type: 'click', target_fixed: false },
        { x: 60, y: 800, type: 'click', target_fixed: true },
      ]);

      // 3 rapid clicks on same spot -> preserves regular 'click' on every click AND emits 'rageclick' on 3rd.
      fireEvent.click(feedBtn, { clientX: 120, clientY: 180 });
      fireEvent.click(feedBtn, { clientX: 122, clientY: 181 });
      fireEvent.click(feedBtn, { clientX: 121, clientY: 179 });
      feedBtn.setAttribute('data-clicked', '2');
      collector.flush();
      const rageSnap = snapshots.at(-1);
      expect(rageSnap?.width).toBe(1024);
      expect(rageSnap?.points.map((p) => p.type)).toEqual(['click', 'click', 'click', 'rageclick']);

      // Rage state must clear when switching screens (2 clicks on /home + 1 click on /events != rage).
      fireEvent.click(feedBtn, { clientX: 50, clientY: 50 });
      fireEvent.click(feedBtn, { clientX: 50, clientY: 50 });
      collector.start('/events');
      fireEvent.click(feedBtn, { clientX: 50, clientY: 50 });
      feedBtn.setAttribute('data-clicked', '3');
      // Let MutationObserver deliver the DOM mutation before advancing timers.
      await Promise.resolve();
      collector.flush();
      expect(snapshots.at(-1)?.screen).toBe('/events');
      expect(snapshots.at(-1)?.points.map((p) => p.type)).toEqual(['click']);

      // Real no-response deadclick: click deadCard with zero DOM mutation/navigation/scroll ->
      // regular click immediately + deadclick after 1000ms.
      fireEvent.click(deadCard, { clientX: 90, clientY: 140 });
      await vi.advanceTimersByTimeAsync(1050);
      collector.flush();
      expect(snapshots.at(-1)?.points).toEqual([
        { x: 90, y: 560, type: 'click', target_fixed: false },
        { x: 90, y: 560, type: 'deadclick', target_fixed: false },
      ]);
    } finally {
      collector.stop(true);
      Object.defineProperty(window, 'innerWidth', { value: origWidth, configurable: true });
      Object.defineProperty(window, 'innerHeight', { value: origHeight, configurable: true });
      vi.useRealTimers();
    }
  });

  it('catches rejected lazy consent-ui imports inside TrialErrorBoundary without taking down the app or leaving an empty Settings heading', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const BrokenLazy = lazy(() => Promise.reject(new Error('Blocked by content blocker')));
    render(
      <div>
        <p>App stays alive</p>
        <TrialErrorBoundary>
          <Suspense fallback={null}>
            <BrokenLazy />
          </Suspense>
        </TrialErrorBoundary>
      </div>,
    );
    await vi.waitFor(() => {
      expect(screen.getByText('App stays alive')).toBeInTheDocument();
    });

    // When consent-ui chunk is blocked under VITE_POSTHOG_TRIAL=1, TrialSettingsSection
    // must not leave an orphaned "Test site trial" heading behind.
    vi.stubEnv('VITE_POSTHOG_TRIAL', '1');
    vi.resetModules();
    vi.doMock('@/lib/posthog/consent-ui', () => {
      throw new Error('Blocked by content blocker');
    });
    try {
      const { TrialSettingsSection } = await import('@/lib/posthog/mount');
      render(<TrialSettingsSection />);
      await new Promise((r) => setTimeout(r, 30));
      expect(screen.queryByRole('heading', { name: 'Test site trial' })).toBeNull();
    } finally {
      vi.doUnmock('@/lib/posthog/consent-ui');
      vi.unstubAllEnvs();
    }
    consoleSpy.mockRestore();
  });

  it('guards modals, sheets, textarea, contenteditable, and pauses synchronously on sensitive route pushState', () => {
    for (const html of [
      '<div role="dialog">Sheet</div>',
      '<div role="alertdialog">Alert</div>',
      '<div aria-modal="true">Modal</div>',
      '<dialog open>Native Dialog</dialog>',
      '<textarea>Private draft</textarea>',
      '<div contenteditable="true">Rich draft</div>',
      '<input type="text" value="secret" />',
      '<input type="search" value="query" />',
    ]) {
      const host = document.createElement('div');
      host.innerHTML = html;
      document.body.append(host);
      expect(hasSensitiveOverlay(), html).toBe(true);
      host.remove();
    }

    // Safe non-text controls and hidden dialogs do not trigger false positives.
    const safeHost = document.createElement('div');
    safeHost.innerHTML =
      '<input type="checkbox" /><div contenteditable="false">Readonly</div><div role="dialog" hidden>Closed</div>';
    document.body.append(safeHost);
    expect(hasSensitiveOverlay()).toBe(false);
    safeHost.remove();

    // Navigating via pushState onto a sensitive route blocks replay/heatmap before onRouteChange runs.
    const origPath = window.location.pathname;
    try {
      window.history.replaceState({}, '', '/home');
      setAnalyticsConsent('granted');
      const client = startTrialClient('/home');
      const flushed: TrialReplay['frames'][] = [];
      const recorder = new TrialGeometryRecorder({
        getTimestamp: () => Date.now(),
        isAllowed: () =>
          !client.getUiStatus().killSwitch &&
          isHeatmapScreen(classifyTrialScreen(window.location.pathname)),
        onFlush: (_s, f) => {
          flushed.push(f);
          return true;
        },
        onActiveChange: () => undefined,
      });
      recorder.start('/home');
      expect(recorder.isActive()).toBe(true);

      window.history.pushState({}, '', '/chat/t/private-thread');
      recorder.flush();
      expect(flushed).toHaveLength(0);
      recorder.stop(true);
    } finally {
      window.history.replaceState({}, '', origPath);
    }
  });

  it('wipes pre-consent and revoked queues across tabs via storage events including coalesced revoke/regrant', async () => {
    const eventsSent: TrialEvent[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/analytics/flags')) {
        return Promise.resolve(
          jsonResponse({
            flag: false,
            variant: null,
            survey: false,
            kill_switch: false,
            replay_allowed: false,
          }),
        );
      }
      if (url.endsWith('/analytics/events')) {
        const batch = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as TrialBatch;
        eventsSent.push(...batch.events);
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    setAnalyticsConsent('granted');
    const client = startTrialClient('/home');
    client.trackAction('post_opened');

    // Tab B revokes consent -> Tab A receives storage event and immediately drops queued events.
    localStorage.setItem(
      'thesciclub.trial-consent.v1',
      JSON.stringify({ choice: 'declined', at: Date.now() }),
    );
    window.dispatchEvent(new StorageEvent('storage', { key: 'thesciclub.trial-consent.v1' }));
    await client.flush(false);
    expect(eventsSent).toHaveLength(0);

    // Re-grant, queue an event, then simulate another tab doing revoke + regrant with a newer timestamp.
    setAnalyticsConsent('granted');
    client.trackAction('event_opened');
    localStorage.setItem(
      'thesciclub.trial-consent.v1',
      JSON.stringify({ choice: 'granted', at: Date.now() + 5000 }),
    );
    window.dispatchEvent(new StorageEvent('storage', { key: 'thesciclub.trial-consent.v1' }));
    await client.flush(false);
    // The pre-revocation 'event_opened' action must not survive cross-tab revoke+regrant.
    expect(eventsSent.some((e) => e.event === 'event_opened')).toBe(false);
  });

  it('emits complete $pageleave scroll geometry, samples before clearing activeView, avoids false 100% on short loading skeleton, and uses 1s rage threshold', async () => {
    const eventsSent: TrialEvent[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/analytics/flags')) {
        return Promise.resolve(
          jsonResponse({
            flag: false,
            variant: null,
            survey: false,
            kill_switch: false,
            replay_allowed: false,
          }),
        );
      }
      if (url.endsWith('/analytics/events')) {
        const batch = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as TrialBatch;
        eventsSent.push(...batch.events);
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    const origW = window.innerWidth;
    const origH = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 844, configurable: true });

    try {
      // Mount a Home shell with a short loading skeleton first.
      const { container } = render(
        <main>
          <div className="flex-1 overflow-y-auto" data-testid="inner-scroller">
            <div aria-busy="true" className="animate-pulse">
              Loading
            </div>
          </div>
        </main>,
      );
      const scroller = container.querySelector<HTMLElement>('[data-testid="inner-scroller"]');
      expect(scroller).toBeTruthy();
      if (!scroller) return;

      // Short skeleton: scroller clientHeight=700, scrollHeight=700.
      const clientH = 700;
      let scrollH = 700;
      Object.defineProperty(scroller, 'clientHeight', {
        get: () => clientH,
        configurable: true,
      });
      Object.defineProperty(scroller, 'scrollHeight', {
        get: () => scrollH,
        configurable: true,
      });

      setAnalyticsConsent('granted');
      const client = startTrialClient('/home');

      // Case 1: Leaving while STILL on a short loading skeleton must report 0%, NOT false 100%.
      client.onRouteChange('/events');
      await client.flush(false);
      const skeletonLeave = eventsSent.find(
        (e): e is Extract<TrialEvent, { event: '$pageleave' }> =>
          e.event === '$pageleave' && e.screen === '/home',
      );
      expect(skeletonLeave?.properties).toMatchObject({
        scroll_depth_pct: 0,
        max_content_px: 0,
        max_scroll_px: 0,
        viewport_width: 390,
        viewport_height: 844,
      });

      // Case 2: Skeleton clears and 2000px feed loads; user scrolls to 500 on /events, then DOM mutates
      // to a NEW non-sensitive screen (/home, scrollTop=2500) BEFORE useLayoutEffect runs onRouteChange('/home').
      // /events $pageleave MUST report the last safe metrics captured on /events (500/1200/60%) and NEVER 2500.
      scroller.innerHTML = '<div>Loaded content</div>';
      scrollH = 2000;
      scroller.scrollTop = 500;
      scroller.dispatchEvent(new Event('scroll'));
      // Simulate React committing /home's new DOM before onRouteChange('/home') runs.
      scrollH = 5000;
      scroller.scrollTop = 2500;
      client.onRouteChange('/home');
      await client.flush(false);
      const eventsLeave = eventsSent.find(
        (e): e is Extract<TrialEvent, { event: '$pageleave' }> =>
          e.event === '$pageleave' && e.screen === '/events',
      );
      expect(eventsLeave?.properties).toMatchObject({
        max_scroll_px: 500,
        max_content_px: 1200, // 500 + actual scroller clientHeight (700), not window.innerHeight (844)
        scroll_depth_pct: 60, // 1200 / 2000 = 60%
        viewport_width: 390,
        viewport_height: 844,
      });

      // Case 2b (Astra repro): Navigate from /events/:id (own scrollTop=120) to sensitive
      // /chat/PRIVATE-CANARY where Chat's new scroller already mounted with scrollTop=4321
      // BEFORE onRouteChange runs -> MUST report 120 and NEVER leak 4321.
      scrollH = 2000;
      scroller.scrollTop = 120;
      client.onRouteChange('/events/event-123');
      scrollH = 6000;
      scroller.scrollTop = 4321;
      client.onRouteChange('/chat/PRIVATE-CANARY');
      await client.flush(false);
      const allLeaves = eventsSent.filter(
        (e): e is Extract<TrialEvent, { event: '$pageleave' }> => e.event === '$pageleave',
      );
      expect(allLeaves.map((e) => e.properties.max_scroll_px)).not.toContain(4321);
      expect(allLeaves.find((e) => e.screen === '/events/:id')?.properties.max_scroll_px).toBe(120);

      // Case 2c: Same-document pagehide while STILL on an eligible screen DOES sample final safe metrics,
      // but pagehide while a sensitive overlay is open does NOT sample DOM.
      scrollH = 2000;
      scroller.scrollTop = 0;
      client.onRouteChange('/about');
      scroller.scrollTop = 600;
      window.dispatchEvent(new Event('pagehide'));
      await client.flush(false);
      const aboutLeave = eventsSent.find(
        (e): e is Extract<TrialEvent, { event: '$pageleave' }> =>
          e.event === '$pageleave' && e.screen === '/about',
      );
      expect(aboutLeave?.properties).toMatchObject({
        max_scroll_px: 600,
        max_content_px: 1300,
        scroll_depth_pct: 65,
      });

      // Sensitive overlay blocks final DOM sampling on pagehide.
      scrollH = 2000;
      scroller.scrollTop = 0;
      client.onRouteChange('/me');
      const modal = document.createElement('div');
      modal.setAttribute('role', 'dialog');
      document.body.append(modal);
      scroller.scrollTop = 999;
      window.dispatchEvent(new Event('pagehide'));
      modal.remove();
      await client.flush(false);
      const meLeave = eventsSent.find(
        (e): e is Extract<TrialEvent, { event: '$pageleave' }> =>
          e.event === '$pageleave' && e.screen === '/me',
      );
      expect(meLeave?.properties.max_scroll_px).toBe(0);

      // Case 2d: Replay cannot sample the next route's DOM or scrollTop after pushState (sensitive OR non-sensitive).
      const origPath = window.location.pathname;
      try {
        window.history.replaceState({}, '', '/home');
        const replayFlushed: TrialReplay['frames'][] = [];
        let activeRoute: '/home' | '/events' = '/home';
        const guardedRecorder = new TrialGeometryRecorder({
          getTimestamp: () => Date.now(),
          isAllowed: (s) =>
            activeRoute === s && classifyTrialScreen(window.location.pathname) === s,
          onFlush: (_s, f) => {
            replayFlushed.push(f);
            return true;
          },
          onActiveChange: () => undefined,
        });
        guardedRecorder.start('/home');
        expect(guardedRecorder.isActive()).toBe(true);
        // pushState to /events (non-sensitive) before onRouteChange -> scroll MUST NOT capture 3333 under /home.
        window.history.pushState({}, '', '/events');
        scroller.scrollTop = 3333;
        scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
        expect(guardedRecorder.isActive()).toBe(false);
        expect(JSON.stringify(replayFlushed)).not.toContain('3333');
        activeRoute = '/events';
        guardedRecorder.stop(true);
      } finally {
        window.history.replaceState({}, '', origPath);
      }

      // Case 3: 1s rage click threshold triggers on 3 clicks 400ms apart (total span 800ms <= 1000ms).
      vi.useFakeTimers();
      try {
        const snaps: HeatmapSnapshot[] = [];
        const collector = new TrialHeatmapCollector(
          (snap) => {
            snaps.push(snap);
          },
          () => false,
        );
        collector.start('/home');
        const btn = document.createElement('button');
        scroller.append(btn);
        fireEvent.click(btn, { clientX: 50, clientY: 50 });
        vi.advanceTimersByTime(400);
        fireEvent.click(btn, { clientX: 52, clientY: 51 });
        vi.advanceTimersByTime(400);
        fireEvent.click(btn, { clientX: 51, clientY: 49 });
        collector.flush();
        expect(snaps.at(-1)?.points.map((p) => p.type)).toEqual([
          'click',
          'click',
          'click',
          'rageclick',
        ]);
        collector.stop(true);
      } finally {
        vi.useRealTimers();
      }
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: origW, configurable: true });
      Object.defineProperty(window, 'innerHeight', { value: origH, configurable: true });
    }
  });

  it('tracks reactive collecting state across startup, consent, flags/kill_switch, revocation, and stop', async () => {
    // Public hook returns false when VITE_POSTHOG_TRIAL is not enabled.
    const { result } = renderHook(() => useTrialCollecting());
    expect(result.current).toBe(false);

    let killSwitch = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/analytics/flags')) {
        return Promise.resolve(
          jsonResponse({
            flag: false,
            variant: null,
            survey: false,
            kill_switch: killSwitch,
            replay_allowed: false,
          }),
        );
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    const states: boolean[] = [];
    const client = startTrialClient('/join');
    expect(client.isCollecting()).toBe(false);
    const unsub = client.subscribeCollecting(() => {
      states.push(client.isCollecting());
    });

    // Granting consent notifies true immediately (allows visible login/signup screen to count).
    setAnalyticsConsent('granted');
    expect(client.isCollecting()).toBe(true);
    expect(states).toEqual([true]);

    // Revoking consent notifies false immediately.
    setAnalyticsConsent('declined');
    expect(client.isCollecting()).toBe(false);
    expect(states).toEqual([true, false]);

    // Re-granting with server kill_switch=true transitions true -> false once flags arrive.
    killSwitch = true;
    setAnalyticsConsent('granted');
    expect(client.isCollecting()).toBe(true);
    await vi.waitFor(() => {
      expect(client.isCollecting()).toBe(false);
    });
    expect(states).toEqual([true, false, true, false]);

    // Re-granting cleanly then calling stopTrialClient() transitions true -> false.
    killSwitch = false;
    setAnalyticsConsent('declined');
    setAnalyticsConsent('granted');
    expect(client.isCollecting()).toBe(true);
    stopTrialClient();
    expect(client.isCollecting()).toBe(false);
    expect(states).toEqual([true, false, true, false, true, false]);
    unsub();
  });

  it('restricts document vitals to eligible consented initial navigation, never assigns to later SPA screens, drops on account switch or withdrawal, and counts zero CLS only when supported and observable', async () => {
    const OrigPO = globalThis.PerformanceObserver;
    const eventsSent: TrialEvent[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/analytics/identity')) {
        const exp = Math.floor(Date.now() / 1000) + 3600;
        const b64 = (obj: unknown) =>
          btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
        const proof = `${b64({ alg: 'HS256' })}.${b64({ sub: MEMBER_ID, exp })}.sig`;
        return Promise.resolve(jsonResponse({ id: MEMBER_ID, proof }));
      }
      if (url.endsWith('/analytics/flags')) {
        return Promise.resolve(
          jsonResponse({
            flag: false,
            variant: null,
            survey: false,
            kill_switch: false,
            replay_allowed: false,
          }),
        );
      }
      if (url.endsWith('/analytics/events')) {
        const batch = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as TrialBatch;
        eventsSent.push(...batch.events);
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    const makeFakePO = (supportedEntryTypes?: readonly string[]) => {
      const callbacks = new Map<string, (list: { getEntries: () => unknown[] }) => void>();
      const observedTypes: string[] = [];
      let disconnected = 0;
      class FakePO {
        static supportedEntryTypes = supportedEntryTypes;
        private readonly cb: (list: { getEntries: () => unknown[] }) => void;
        constructor(cb: (list: { getEntries: () => unknown[] }) => void) {
          this.cb = cb;
        }
        observe(opts: { type: string }) {
          observedTypes.push(opts.type);
          callbacks.set(opts.type, this.cb);
        }
        disconnect() {
          disconnected += 1;
        }
      }
      return {
        FakePO,
        callbacks,
        observedTypes,
        getDisconnected: () => disconnected,
      };
    };

    try {
      // 1. Pre-consent load on /home: zero observers attached and granting consent later does not emit pre-consent vitals.
      const preConsent = makeFakePO(['paint', 'largest-contentful-paint', 'layout-shift']);
      vi.stubGlobal('PerformanceObserver', preConsent.FakePO);
      const c1 = startTrialClient('/home');
      expect(preConsent.observedTypes).toHaveLength(0);
      setAnalyticsConsent('granted');
      expect(preConsent.observedTypes).toHaveLength(0);
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      await c1.flush(false);
      expect(eventsSent.filter((e) => e.event === '$web_vitals')).toHaveLength(0);
      stopTrialClient();
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      eventsSent.length = 0;

      // 2. Sensitive initial screen (/join) and deferred start after sensitive initial nav: zero observers and zero vitals.
      const sensitive = makeFakePO(['paint', 'largest-contentful-paint', 'layout-shift']);
      vi.stubGlobal('PerformanceObserver', sensitive.FakePO);
      setAnalyticsConsent('granted');
      const c2 = startTrialClient('/join');
      expect(sensitive.observedTypes).toHaveLength(0);
      c2.onRouteChange('/home');
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      await c2.flush(false);
      expect(eventsSent.filter((e) => e.event === '$web_vitals')).toHaveLength(0);
      stopTrialClient();
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });

      // Also guard when navigation entry reveals initial document was sensitive (/join) before deferred start on /home.
      const navSpy = vi
        .spyOn(performance, 'getEntriesByType')
        .mockImplementation((type) =>
          type === 'navigation'
            ? ([
                { name: 'https://tests.thesciclub.com/join', responseStart: 80 },
              ] as unknown as PerformanceEntryList)
            : [],
        );
      const deferredSensitive = makeFakePO(['paint', 'largest-contentful-paint', 'layout-shift']);
      vi.stubGlobal('PerformanceObserver', deferredSensitive.FakePO);
      startTrialClient('/home');
      expect(deferredSensitive.observedTypes).toHaveLength(0);
      stopTrialClient();
      navSpy.mockRestore();
      eventsSent.length = 0;

      // 3. SPA navigation from /home -> /events never assigns document vitals to /events; uses screen_ready for SPA.
      const spa = makeFakePO(['paint', 'largest-contentful-paint', 'layout-shift']);
      vi.stubGlobal('PerformanceObserver', spa.FakePO);
      const c3 = startTrialClient('/home');
      spa.callbacks.get('largest-contentful-paint')?.({ getEntries: () => [{ startTime: 1200 }] });
      spa.callbacks.get('layout-shift')?.({
        getEntries: () => [{ startTime: 300, value: 0.04, hadRecentInput: false }],
      });
      c3.onRouteChange('/events');
      expect(spa.getDisconnected()).toBeGreaterThanOrEqual(3);
      // Late observer callbacks after SPA navigation are ignored.
      spa.callbacks.get('largest-contentful-paint')?.({ getEntries: () => [{ startTime: 2900 }] });
      spa.callbacks.get('layout-shift')?.({
        getEntries: () => [{ startTime: 1500, value: 0.5, hadRecentInput: false }],
      });
      notifyTrialScreenReady('/events', 240);
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      await c3.flush(false);
      const spaVitals = eventsSent.filter(
        (e): e is Extract<TrialEvent, { event: '$web_vitals' }> => e.event === '$web_vitals',
      );
      expect(spaVitals.map((e) => ({ screen: e.screen, ...e.properties }))).toEqual([
        { screen: '/home', metric: 'LCP', value: 1200 },
        { screen: '/home', metric: 'CLS', value: 0.04 },
      ]);
      const spaReady = eventsSent.filter(
        (e): e is Extract<TrialEvent, { event: 'screen_ready' }> => e.event === 'screen_ready',
      );
      expect(spaReady.map((e) => ({ screen: e.screen, ...e.properties }))).toEqual([
        { screen: '/events', ms: 240 },
      ]);
      stopTrialClient();
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      eventsSent.length = 0;

      // 4a. Account switch drops pending document vitals (never emitted under old or new account).
      const acct = makeFakePO(['paint', 'largest-contentful-paint', 'layout-shift']);
      vi.stubGlobal('PerformanceObserver', acct.FakePO);
      const c4 = startTrialClient('/home');
      acct.callbacks.get('largest-contentful-paint')?.({ getEntries: () => [{ startTime: 1400 }] });
      acct.callbacks.get('layout-shift')?.({
        getEntries: () => [{ startTime: 200, value: 0.08, hadRecentInput: false }],
      });
      notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-1' });
      expect(acct.getDisconnected()).toBeGreaterThanOrEqual(3);
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      await c4.flush(false);
      expect(eventsSent.filter((e) => e.event === '$web_vitals')).toHaveLength(0);
      stopTrialClient();
      resetTrialAuthBridge();
      setAnalyticsConsent('granted');
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      eventsSent.length = 0;

      // 4b. Consent withdrawal drops pending document vitals even if consent is re-granted later.
      const withdraw = makeFakePO(['paint', 'largest-contentful-paint', 'layout-shift']);
      vi.stubGlobal('PerformanceObserver', withdraw.FakePO);
      const c5 = startTrialClient('/home');
      withdraw.callbacks.get('largest-contentful-paint')?.({
        getEntries: () => [{ startTime: 1500 }],
      });
      withdraw.callbacks.get('layout-shift')?.({
        getEntries: () => [{ startTime: 200, value: 0.09, hadRecentInput: false }],
      });
      setAnalyticsConsent('declined');
      expect(withdraw.getDisconnected()).toBeGreaterThanOrEqual(3);
      setAnalyticsConsent('granted');
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      await c5.flush(false);
      expect(eventsSent.filter((e) => e.event === '$web_vitals')).toHaveLength(0);
      stopTrialClient();
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      eventsSent.length = 0;

      // 4c. Cross-tab revoke+regrant (newer grantedAt) drops pending document vitals.
      const crossTab = makeFakePO(['paint', 'largest-contentful-paint', 'layout-shift']);
      vi.stubGlobal('PerformanceObserver', crossTab.FakePO);
      const c5b = startTrialClient('/home');
      crossTab.callbacks.get('largest-contentful-paint')?.({
        getEntries: () => [{ startTime: 1600 }],
      });
      localStorage.setItem(
        'thesciclub.trial-consent.v1',
        JSON.stringify({ choice: 'granted', at: Date.now() + 5000 }),
      );
      window.dispatchEvent(new StorageEvent('storage', { key: 'thesciclub.trial-consent.v1' }));
      expect(crossTab.getDisconnected()).toBeGreaterThanOrEqual(3);
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      await c5b.flush(false);
      expect(eventsSent.filter((e) => e.event === '$web_vitals')).toHaveLength(0);
      stopTrialClient();
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      eventsSent.length = 0;

      // 5a. Valid zero CLS IS reported when layout-shift is supported and observable:
      // both when zero layout-shift callbacks ever fire (real browser zero-shift) and on hadRecentInput only.
      const pureZeroCls = makeFakePO(['paint', 'largest-contentful-paint', 'layout-shift']);
      vi.stubGlobal('PerformanceObserver', pureZeroCls.FakePO);
      const c6a = startTrialClient('/home');
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      await c6a.flush(false);
      expect(
        eventsSent
          .filter(
            (e): e is Extract<TrialEvent, { event: '$web_vitals' }> => e.event === '$web_vitals',
          )
          .map((e) => ({ screen: e.screen, ...e.properties })),
      ).toEqual([{ screen: '/home', metric: 'CLS', value: 0 }]);
      stopTrialClient();
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      eventsSent.length = 0;

      const inputOnlyCls = makeFakePO(['paint', 'largest-contentful-paint', 'layout-shift']);
      vi.stubGlobal('PerformanceObserver', inputOnlyCls.FakePO);
      const c6b = startTrialClient('/home');
      inputOnlyCls.callbacks.get('layout-shift')?.({
        getEntries: () => [{ startTime: 150, value: 0.2, hadRecentInput: true }],
      });
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      await c6b.flush(false);
      expect(
        eventsSent
          .filter(
            (e): e is Extract<TrialEvent, { event: '$web_vitals' }> => e.event === '$web_vitals',
          )
          .map((e) => ({ screen: e.screen, ...e.properties })),
      ).toEqual([{ screen: '/home', metric: 'CLS', value: 0 }]);
      stopTrialClient();
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      eventsSent.length = 0;

      // 5b. Unsupported browser (no layout-shift in supportedEntryTypes, or missing supportedEntryTypes) MUST NOT emit fake zero CLS.
      const unsupportedCls = makeFakePO(['paint', 'largest-contentful-paint']);
      vi.stubGlobal('PerformanceObserver', unsupportedCls.FakePO);
      const c7 = startTrialClient('/home');
      expect(unsupportedCls.observedTypes).not.toContain('layout-shift');
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      await c7.flush(false);
      expect(eventsSent.filter((e) => e.event === '$web_vitals')).toHaveLength(0);
      stopTrialClient();
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      eventsSent.length = 0;

      const unknownSupportCls = makeFakePO(undefined);
      vi.stubGlobal('PerformanceObserver', unknownSupportCls.FakePO);
      const c7b = startTrialClient('/home');
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      await c7b.flush(false);
      expect(eventsSent.filter((e) => e.event === '$web_vitals')).toHaveLength(0);
      stopTrialClient();
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      eventsSent.length = 0;

      // 5c. Unobservable initial load (loaded hidden) attaches zero observers and MUST NOT emit fake zero CLS.
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      const hiddenLoad = makeFakePO(['paint', 'largest-contentful-paint', 'layout-shift']);
      vi.stubGlobal('PerformanceObserver', hiddenLoad.FakePO);
      const c8 = startTrialClient('/home');
      expect(hiddenLoad.observedTypes).toHaveLength(0);
      document.dispatchEvent(new Event('visibilitychange'));
      await c8.flush(false);
      expect(eventsSent.filter((e) => e.event === '$web_vitals')).toHaveLength(0);
    } finally {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      vi.stubGlobal('PerformanceObserver', OrigPO);
    }
  });

  it('stops replay timers and uploads when hidden or idle, skips unchanged 3s snapshots, and resumes only on visible safe eligible activity with current consent', async () => {
    vi.useFakeTimers();
    const origVis = Object.getOwnPropertyDescriptor(document, 'visibilityState');
    const replayUploads: TrialReplay[] = [];
    let boxHeight = 40;

    const { container } = render(
      <main>
        <article>
          <h1>Feed</h1>
          <p data-testid="card">Card body</p>
        </article>
      </main>,
    );
    for (const el of container.querySelectorAll('*')) {
      vi.spyOn(el, 'getBoundingClientRect').mockImplementation(() => ({
        left: 10,
        top: 20,
        width: 120,
        height: boxHeight,
        right: 130,
        bottom: 20 + boxHeight,
        x: 10,
        y: 20,
        toJSON: () => ({}),
      }));
    }

    const exp = Math.floor(Date.now() / 1000) + 3600;
    const b64 = (obj: unknown) =>
      btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    const proof = `${b64({ alg: 'HS256' })}.${b64({ sub: MEMBER_ID, exp })}.sig`;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/analytics/identity')) {
        return Promise.resolve(jsonResponse({ id: MEMBER_ID, proof }));
      }
      if (url.endsWith('/analytics/flags')) {
        return Promise.resolve(
          jsonResponse({
            flag: false,
            variant: null,
            survey: false,
            kill_switch: false,
            replay_allowed: true,
          }),
        );
      }
      if (url.endsWith('/analytics/replay')) {
        replayUploads.push(
          JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as TrialReplay,
        );
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    try {
      const unsub = subscribeTrialAuth(() => undefined);
      notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-1' });
      unsub();
      setAnalyticsConsent('granted');
      setReplayConsent(true, 'user-1');

      const client = startTrialClient('/home');
      client.setRecordingControlMounted(true);
      // Let identity + flags promises settle cleanly under fake timers.
      await vi.advanceTimersByTimeAsync(10);
      expect(client.getUiStatus().recordingActive).toBe(true);

      // Flush initial viewport + initial snapshot at 3s.
      await vi.advanceTimersByTimeAsync(3000);
      expect(replayUploads).toHaveLength(1);
      expect(replayUploads[0]?.frames.filter((f) => f.type === 2)).toHaveLength(1);

      // Unchanged DOM across several 3s intervals must NOT resend duplicate snapshots.
      await vi.advanceTimersByTimeAsync(12_000);
      expect(replayUploads).toHaveLength(1);

      // Mutating layout geometry DOES emit a single fresh snapshot at the next flush.
      boxHeight = 80;
      await vi.advanceTimersByTimeAsync(4500);
      expect(replayUploads).toHaveLength(2);
      expect(replayUploads[1]?.frames.filter((f) => f.type === 2)).toHaveLength(1);

      // Inactivity timeout stops replay timers and uploads completely.
      await vi.advanceTimersByTimeAsync(REPLAY_IDLE_MS + 30_000);
      expect(client.getUiStatus().recordingActive).toBe(false);
      const countAfterIdle = replayUploads.length;
      boxHeight = 120;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(replayUploads.length).toBe(countAfterIdle);

      // Visible safe eligible activity resumes replay.
      document.dispatchEvent(new Event('pointerdown'));
      expect(client.getUiStatus().recordingActive).toBe(true);
      await vi.advanceTimersByTimeAsync(3000);
      expect(replayUploads.length).toBe(countAfterIdle + 1);

      // Hidden tab stops replay timers and uploads immediately.
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(client.getUiStatus().recordingActive).toBe(false);
      const countAfterHidden = replayUploads.length;
      boxHeight = 160;
      await vi.advanceTimersByTimeAsync(120_000);
      expect(replayUploads.length).toBe(countAfterHidden);

      // Returning to visible WITHOUT activity does NOT auto-resume replay.
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(client.getUiStatus().recordingActive).toBe(false);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(replayUploads.length).toBe(countAfterHidden);

      // Activity while a sensitive overlay is present does NOT resume replay.
      const modal = document.createElement('div');
      modal.setAttribute('role', 'dialog');
      document.body.append(modal);
      document.dispatchEvent(new Event('pointerdown'));
      expect(client.getUiStatus().recordingActive).toBe(false);
      modal.remove();

      // Activity after cross-tab consent revocation does NOT resume replay.
      localStorage.setItem(
        'thesciclub.trial-consent.v1',
        JSON.stringify({ choice: 'declined', at: Date.now(), owner: 'anon' }),
      );
      document.dispatchEvent(new Event('pointerdown'));
      expect(client.getUiStatus().recordingActive).toBe(false);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(replayUploads.length).toBe(countAfterHidden);
    } finally {
      if (origVis) Object.defineProperty(document, 'visibilityState', origVis);
      else
        Object.defineProperty(document, 'visibilityState', {
          value: 'visible',
          configurable: true,
        });
      vi.useRealTimers();
    }
  });

  it('isolates member analytics consent on shared devices, avoids duplicate anonymous pageview when already signed in, and allows withdrawal on /join and during flag failures', async () => {
    const eventsSent: TrialEvent[] = [];
    let failFlags = false;
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const b64 = (obj: unknown) =>
      btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    const proofA = `${b64({ alg: 'HS256' })}.${b64({ sub: MEMBER_ID, exp })}.sig`;
    const proofB = `${b64({ alg: 'HS256' })}.${b64({ sub: OTHER_MEMBER_ID, exp })}.sig`;

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const headers = new Headers(init?.headers);
      if (url.endsWith('/analytics/identity')) {
        const auth = headers.get('Authorization');
        if (auth === 'Bearer tok-b') {
          return Promise.resolve(jsonResponse({ id: OTHER_MEMBER_ID, proof: proofB }));
        }
        return Promise.resolve(jsonResponse({ id: MEMBER_ID, proof: proofA }));
      }
      if (url.endsWith('/analytics/flags')) {
        if (failFlags) return Promise.resolve(new Response('fail', { status: 500 }));
        return Promise.resolve(
          jsonResponse({
            flag: false,
            variant: null,
            survey: false,
            kill_switch: false,
            replay_allowed: false,
          }),
        );
      }
      if (url.endsWith('/analytics/events')) {
        const batch = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as TrialBatch;
        eventsSent.push(...batch.events);
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    // 1. Signed-out tester on /join gets both opt-in AND an accessible withdraw control,
    // even when /analytics/flags fails.
    failFlags = true;
    const joinClient = startTrialClient('/join');
    const { rerender } = render(<TrialConsentBanner pathname="/join" />);
    fireEvent.click(screen.getByRole('button', { name: 'Allow test analytics' }));
    await vi.waitFor(() => {
      expect(joinClient.getUiStatus().killSwitch).toBe(true);
    });
    expect(getTrialConsent().analyticsChoice).toBe('granted');
    const withdrawBtn = screen.getByRole('button', { name: 'Turn off test analytics' });
    fireEvent.click(withdrawBtn);
    expect(getTrialConsent().analyticsChoice).toBe('declined');
    expect(getTrialConsent().analyticsAllowed).toBe(false);
    expect(screen.queryByRole('button', { name: 'Turn off test analytics' })).toBeNull();
    rerender(<div />);
    stopTrialClient();
    failFlags = false;
    eventsSent.length = 0;

    // 2. Already signed-in member reloads /home: emits ONLY ONE member $pageview (zero duplicate anonymous $pageview),
    // never writes raw userId to localStorage, and still allows withdrawal in Settings on flag failure.
    const unsub = subscribeTrialAuth(() => undefined);
    notifyTrialAuth({ userId: 'secret-member-a', accessToken: 'tok-a' });
    unsub();
    setAnalyticsConsent('granted');
    expect(localStorage.getItem('thesciclub.trial-consent.v1')).not.toContain('secret-member-a');

    const memberClient = startTrialClient('/home');
    await vi.waitFor(async () => {
      await memberClient.flush(false);
      expect(eventsSent.some((e) => e.event === '$pageview' && e.distinct_id === MEMBER_ID)).toBe(
        true,
      );
    });
    const pageviews = eventsSent.filter((e) => e.event === '$pageview');
    expect(pageviews).toHaveLength(1);
    expect(pageviews[0]?.distinct_id).toBe(MEMBER_ID);
    expect(eventsSent.some((e) => !e.distinct_id.startsWith('m_'))).toBe(false);

    // 3. Shared device isolation: switching from Member A -> Member B (directly OR after reload)
    // NEVER carries Member A's consent to Member B and clears stale queues.
    memberClient.trackAction('post_opened');
    notifyTrialAuth({ userId: 'secret-member-b', accessToken: 'tok-b' });
    expect(getTrialConsent().analyticsAllowed).toBe(false);
    expect(getTrialConsent().analyticsChoice).toBe('unset');
    eventsSent.length = 0;
    memberClient.trackAction('event_opened');
    await memberClient.flush(false);
    expect(eventsSent).toHaveLength(0);

    // Cold-start isolation: Member A's consent in localStorage MUST NOT apply to Member B on reload.
    stopTrialClient();
    resetTrialAuthBridge();
    const unsubA = subscribeTrialAuth(() => undefined);
    notifyTrialAuth({ userId: 'secret-member-a', accessToken: 'tok-a' });
    unsubA();
    setAnalyticsConsent('granted');
    const unsubB = subscribeTrialAuth(() => undefined);
    notifyTrialAuth({ userId: 'secret-member-b', accessToken: 'tok-b' });
    unsubB();
    expect(getTrialConsent().analyticsAllowed).toBe(false);
    const coldMemberB = startTrialClient('/home');
    coldMemberB.trackAction('post_opened');
    await coldMemberB.flush(false);
    expect(eventsSent).toHaveLength(0);
    stopTrialClient();

    // 4. Signed-in Settings switch remains enabled for withdrawal even when /analytics/flags fails.
    failFlags = true;
    const unsubS = subscribeTrialAuth(() => undefined);
    notifyTrialAuth({ userId: 'secret-member-a', accessToken: 'tok-a' });
    unsubS();
    setAnalyticsConsent('granted');
    const failClient = startTrialClient('/me');
    await vi.waitFor(() => {
      expect(failClient.getUiStatus().killSwitch).toBe(true);
    });
    render(<TrialSettingsCard />);
    const analyticsSwitch = screen.getByRole('switch', { name: 'Test site analytics' });
    expect(analyticsSwitch).not.toBeDisabled();
    expect(analyticsSwitch).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(analyticsSwitch);
    expect(getTrialConsent().analyticsAllowed).toBe(false);
    expect(getTrialConsent().analyticsChoice).toBe('declined');
    expect(analyticsSwitch).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: 'Masked test recording' })).toBeDisabled();
  });

  it('never leaks member pageview_id, session, clicks, replay geometry, or prev_screen across expired-proof boundaries on route change, sign-out, pagehide, or after failed refresh', async () => {
    vi.useFakeTimers();
    const baseMs = Date.UTC(2026, 11, 30, 12, 0, 0);
    vi.setSystemTime(baseMs);

    const makeJwt = (expSec: number) => {
      const b64 = (obj: unknown) =>
        btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
      return `${b64({ alg: 'HS256', typ: 'trial+jwt' })}.${b64({ sub: MEMBER_ID, exp: expSec })}.sig`;
    };

    const runScenario = async (
      trigger: 'route' | 'signout' | 'pagehide',
      withFailedRefresh: boolean,
    ) => {
      vi.setSystemTime(baseMs);
      localStorage.clear();
      sessionStorage.clear();
      resetTrialConsent();
      resetTrialAuthBridge();
      setTrialBaseOverride('');

      const eventsSent: TrialEvent[] = [];
      const replaysSent: TrialReplay[] = [];
      let failRefresh = false;
      const shortProof = makeJwt(Math.floor(baseMs / 1000) + 120);

      const { container } = render(
        <main>
          <article>
            <button type="button" data-testid="card-btn">
              Card
            </button>
          </article>
        </main>,
      );
      for (const el of container.querySelectorAll('*')) {
        vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
          left: 10,
          top: 20,
          width: 120,
          height: 40,
          right: 130,
          bottom: 60,
          x: 10,
          y: 20,
          toJSON: () => ({}),
        });
      }

      vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith('/analytics/identity')) {
          if (failRefresh) return Promise.resolve(new Response(null, { status: 503 }));
          return Promise.resolve(jsonResponse({ id: MEMBER_ID, proof: shortProof }));
        }
        if (url.endsWith('/analytics/flags')) {
          return Promise.resolve(
            jsonResponse({
              flag: false,
              variant: null,
              survey: false,
              kill_switch: false,
              replay_allowed: true,
            }),
          );
        }
        if (url.endsWith('/analytics/events')) {
          const batch = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as TrialBatch;
          eventsSent.push(...batch.events);
        }
        if (url.endsWith('/analytics/replay')) {
          replaysSent.push(
            JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as TrialReplay,
          );
        }
        return Promise.resolve(new Response(null, { status: 204 }));
      });

      const unsub = subscribeTrialAuth(() => undefined);
      notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-1' });
      unsub();
      setAnalyticsConsent('granted');
      setReplayConsent(true, 'user-1');

      const client = startTrialClient('/home');
      client.setRecordingControlMounted(true);
      await vi.advanceTimersByTimeAsync(10);
      await client.flush(false);

      const memberPageview = eventsSent.find(
        (e) => e.event === '$pageview' && e.distinct_id === MEMBER_ID,
      );
      expect(memberPageview).toBeDefined();
      const memberPvId = memberPageview?.event_id ?? '';
      const memberSessionId = memberPageview?.session_id ?? '';
      expect(memberPvId).not.toBe('');

      // Queue a member click (pending heatmap + deadclick) and keep replay active.
      const btn = container.querySelector<HTMLElement>('[data-testid="card-btn"]');
      expect(btn).toBeTruthy();
      if (btn) fireEvent.click(btn, { clientX: 50, clientY: 50 });

      if (withFailedRefresh) {
        failRefresh = true;
        notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-2-failed' });
        await vi.advanceTimersByTimeAsync(10);
      }

      // Advance past proof expiry (120s) without flushing the pending click/replay first.
      vi.setSystemTime(baseMs + 130_000);
      const eventsBeforeExpiryAction = eventsSent.length;
      const replaysBeforeExpiryAction = replaysSent.length;

      if (trigger === 'route') {
        client.onRouteChange('/events');
      } else if (trigger === 'signout') {
        notifyTrialAuth(null);
      } else {
        window.dispatchEvent(new Event('pagehide'));
      }
      await vi.advanceTimersByTimeAsync(1500);
      await client.flush(false);

      const postEvents = eventsSent.slice(eventsBeforeExpiryAction);
      const postReplays = replaysSent.slice(replaysBeforeExpiryAction);

      // NEVER emit any anonymous $pageleave carrying the member's pageview_id.
      const leakedPageleave = postEvents.find(
        (e) =>
          e.event === '$pageleave' &&
          (!e.distinct_id.startsWith('m_') || e.properties.pageview_id === memberPvId),
      );
      expect(leakedPageleave, `${trigger} leaked $pageleave`).toBeUndefined();

      // NEVER carry member session_id, pending clicks ($$heatmap), or replay geometry across boundary.
      expect(postEvents.some((e) => e.session_id === memberSessionId)).toBe(false);
      expect(postEvents.some((e) => e.event === '$$heatmap')).toBe(false);
      expect(postReplays).toHaveLength(0);

      if (trigger === 'route') {
        // New anonymous /events view must have prev_screen: null (never member's '/home').
        const nextView = postEvents.find(
          (e): e is Extract<TrialEvent, { event: '$pageview' }> =>
            e.event === '$pageview' && e.screen === '/events',
        );
        expect(nextView).toBeDefined();
        expect(nextView?.distinct_id.startsWith('m_')).toBe(false);
        expect(nextView?.properties.prev_screen).toBeNull();
      } else {
        // Sign-out and pagehide with expired proof must not emit any bogus anonymous $pageview.
        expect(postEvents.filter((e) => e.event === '$pageview')).toHaveLength(0);
      }

      stopTrialClient();
      cleanup();
      vi.restoreAllMocks();
    };

    try {
      await runScenario('route', false);
      await runScenario('route', true);
      await runScenario('signout', false);
      await runScenario('signout', true);
      await runScenario('pagehide', false);
      await runScenario('pagehide', true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers from transient flag and identity failures on a later eligible session with bounded retries and no auth calls', async () => {
    vi.useFakeTimers();
    const baseMs = Date.UTC(2026, 11, 30, 14, 0, 0);
    vi.setSystemTime(baseMs);

    const makeJwt = (expSec: number) => {
      const b64 = (obj: unknown) =>
        btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
      return `${b64({ alg: 'HS256', typ: 'trial+jwt' })}.${b64({ sub: MEMBER_ID, exp: expSec })}.sig`;
    };

    let identityStatus = 503;
    let flagsStatus = 503;
    let identityCalls = 0;
    let flagCalls = 0;
    const eventsSent: TrialEvent[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/analytics/identity')) {
        identityCalls += 1;
        if (identityStatus !== 200)
          return Promise.resolve(new Response(null, { status: identityStatus }));
        return Promise.resolve(
          jsonResponse({ id: MEMBER_ID, proof: makeJwt(Math.floor(Date.now() / 1000) + 3600) }),
        );
      }
      if (url.endsWith('/analytics/flags')) {
        flagCalls += 1;
        if (flagsStatus !== 200)
          return Promise.resolve(new Response(null, { status: flagsStatus }));
        return Promise.resolve(
          jsonResponse({
            flag: true,
            variant: 'control',
            survey: false,
            kill_switch: false,
            replay_allowed: false,
          }),
        );
      }
      if (url.endsWith('/analytics/events')) {
        const batch = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as TrialBatch;
        eventsSent.push(...batch.events);
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    try {
      const unsub = subscribeTrialAuth(() => undefined);
      notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-1' });
      unsub();
      setAnalyticsConsent('granted');

      const client = startTrialClient('/home');
      await vi.advanceTimersByTimeAsync(10);

      // Both identity and flags failed transiently (503) -> failed closed, bounded (1 call each so far).
      expect(identityCalls).toBe(1);
      expect(flagCalls).toBe(1);
      expect(client.isCollecting()).toBe(false);
      expect(client.getUiStatus().killSwitch).toBe(true);

      // Immediate route changes before 60s backoff do NOT spam retries.
      client.onRouteChange('/events');
      client.onRouteChange('/home');
      await vi.advanceTimersByTimeAsync(10);
      expect(identityCalls).toBe(1);
      expect(flagCalls).toBe(1);

      // Exhaust bounded retries (3 total) in this session while still 503.
      vi.setSystemTime(baseMs + 65_000);
      client.onRouteChange('/events');
      await vi.advanceTimersByTimeAsync(10);
      expect(identityCalls).toBe(2);
      expect(flagCalls).toBe(2);

      vi.setSystemTime(baseMs + 200_000);
      client.onRouteChange('/home');
      await vi.advanceTimersByTimeAsync(10);
      expect(identityCalls).toBe(3);
      expect(flagCalls).toBe(3);

      // 4th attempt in the same session is blocked by the 3-retry cap.
      vi.setSystemTime(baseMs + 600_000);
      client.onRouteChange('/events');
      await vi.advanceTimersByTimeAsync(10);
      expect(identityCalls).toBe(3);
      expect(flagCalls).toBe(3);

      // Later eligible session (after 30m idle rotation): backend recovers -> both identity and flags recover!
      identityStatus = 200;
      flagsStatus = 200;
      vi.setSystemTime(baseMs + 600_000 + TRIAL_SESSION_IDLE_MS + 60_000);
      document.dispatchEvent(new Event('pointerdown'));
      await vi.advanceTimersByTimeAsync(50);

      expect(identityCalls).toBe(4);
      expect(flagCalls).toBe(4);
      expect(client.isCollecting()).toBe(true);
      expect(client.getUiStatus().killSwitch).toBe(false);
      expect(client.getTools().flag).toBe(true);

      client.trackAction('post_opened');
      await client.flush(false);
      expect(eventsSent.some((e) => e.event === 'post_opened' && e.distinct_id === MEMBER_ID)).toBe(
        true,
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('captures Home with idle collapsed QuickAsk, excludes editor geometry/interactions, pauses on focus/draft/unknown editors, and captures Events after Home with hidden mounted Activity tabs', async () => {
    const eventsSent: TrialEvent[] = [];
    const replaysSent: TrialReplay[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/analytics/identity')) {
        return Promise.resolve(jsonResponse({ id: MEMBER_ID, proof: MEMBER_PROOF }));
      }
      if (url.endsWith('/analytics/flags')) {
        return Promise.resolve(
          jsonResponse({
            flag: false,
            variant: null,
            survey: false,
            kill_switch: false,
            replay_allowed: true,
          }),
        );
      }
      if (url.endsWith('/analytics/events')) {
        const batch = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as TrialBatch;
        eventsSent.push(...batch.events);
      }
      if (url.endsWith('/analytics/replay')) {
        const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as TrialReplay;
        replaysSent.push(body);
      }
      return Promise.resolve(new Response(null, { status: 204 }));
    });

    function KeptTabsFixture({
      activeTab,
      quickAskExpanded,
      quickAskDraft,
    }: {
      activeTab: 'home' | 'events';
      quickAskExpanded: boolean;
      quickAskDraft: string;
    }) {
      const idle = !quickAskExpanded && quickAskDraft.length === 0;
      return (
        <main id="main">
          <Activity mode={activeTab === 'home' ? 'visible' : 'hidden'}>
            <div data-testid="home-tab" className="flex flex-1 flex-col overflow-hidden">
              <div
                data-testid="home-scroller"
                className="flex-1 overflow-y-auto px-4 pt-3.5 pb-[18px]"
              >
                <form data-trial-no-capture="true" data-testid="quick-ask-form">
                  <label htmlFor="qa-box">Ask or post to the club</label>
                  <textarea
                    id="qa-box"
                    data-testid="quick-ask-textarea"
                    data-trial-idle-editor={idle ? 'true' : undefined}
                    value={quickAskDraft}
                    readOnly
                  />
                </form>
                <article data-testid="home-card">
                  <h2>Home topic</h2>
                  <button type="button" data-testid="home-feed-btn">
                    Open topic
                  </button>
                </article>
              </div>
            </div>
          </Activity>
          <Activity mode={activeTab === 'events' ? 'visible' : 'hidden'}>
            <div data-testid="events-tab" className="flex flex-1 flex-col overflow-hidden">
              <div
                data-testid="events-scroller"
                className="flex-1 overflow-y-auto px-4 pt-3.5 pb-[88px]"
              >
                <article data-testid="event-card">
                  <h2>Wheelchair basketball</h2>
                  <button type="button" data-testid="event-card-btn">
                    View event
                  </button>
                </article>
              </div>
            </div>
          </Activity>
        </main>
      );
    }

    const { rerender } = render(
      <KeptTabsFixture activeTab="home" quickAskExpanded={false} quickAskDraft="" />,
    );

    const mockRect = (el: Element, left: number, top: number, width: number, height: number) => {
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
        x: left,
        y: top,
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
        toJSON: () => ({}),
      });
    };

    const homeScroller = screen.getByTestId('home-scroller');
    const eventsScroller = screen.getByTestId('events-scroller');
    Object.defineProperties(homeScroller, {
      clientHeight: { value: 700, configurable: true },
      scrollHeight: { value: 5000, configurable: true },
      scrollTop: { value: 1800, configurable: true },
    });
    Object.defineProperties(eventsScroller, {
      clientHeight: { value: 650, configurable: true },
      scrollHeight: { value: 2400, configurable: true },
      scrollTop: { value: 320, configurable: true },
    });

    // Give both QuickAsk (inside [data-trial-no-capture]) and feed cards distinct rects.
    mockRect(screen.getByTestId('quick-ask-textarea'), 10, 10, 300, 44);
    mockRect(screen.getByTestId('home-card'), 12, 120, 340, 180);
    mockRect(screen.getByTestId('home-feed-btn'), 20, 200, 120, 44);
    mockRect(screen.getByTestId('event-card'), 16, 140, 340, 160);
    mockRect(screen.getByTestId('event-card-btn'), 24, 220, 130, 44);

    // 1. On Home with idle collapsed empty QuickAsk: NOT blocked, Home scroller active,
    //    and QuickAsk geometry is completely excluded from captureGeometryBlocks().
    expect(hasSensitiveOverlay()).toBe(false);
    expect(scrollMetrics()).toMatchObject({ scrollY: 1800, documentHeight: 5000 });
    const homeBlocks = captureGeometryBlocks();
    expect(homeBlocks.some((b) => b.x === 12 && b.y === 120)).toBe(true);
    expect(homeBlocks.some((b) => b.x === 10 && b.y === 10)).toBe(false);
    expect(homeBlocks.some((b) => b.x === 16 && b.y === 140)).toBe(false);

    const client = startTrialClient('/home');
    client.setRecordingControlMounted(true);
    notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-1' });
    setAnalyticsConsent('granted', 'user-1');
    setReplayConsent(true, 'user-1');
    await vi.waitFor(() => {
      expect(client.getUiStatus().recordingActive).toBe(true);
    });

    // Click inside collapsed QuickAsk MUST NOT record heatmap points.
    fireEvent.click(screen.getByTestId('quick-ask-textarea'), { clientX: 50, clientY: 25 });
    // Click on Home feed button MUST record heatmap point with Home scroller offset (210 + 1800).
    fireEvent.click(screen.getByTestId('home-feed-btn'), { clientX: 60, clientY: 210 });
    window.dispatchEvent(new Event('resize'));
    await client.flush(false);

    const homeHeatmaps = eventsSent.filter(
      (e): e is Extract<TrialEvent, { event: '$$heatmap' }> =>
        e.event === '$$heatmap' && e.screen === '/home',
    );
    expect(homeHeatmaps).toHaveLength(1);
    expect(homeHeatmaps[0]?.properties.points).toEqual([
      { x: 60, y: 2010, type: 'click', target_fixed: false },
    ]);

    // 2. Focusing QuickAsk pauses capture synchronously before any text is typed.
    const qaBox = screen.getByTestId('quick-ask-textarea');
    qaBox.focus();
    fireEvent.focusIn(qaBox);
    expect(hasSensitiveOverlay()).toBe(true);
    expect(client.getUiStatus().recordingActive).toBe(false);

    // 3. Expanded QuickAsk with a draft stays paused even if unfocused.
    qaBox.blur();
    rerender(
      <KeptTabsFixture activeTab="home" quickAskExpanded={true} quickAskDraft="Private draft" />,
    );
    expect(hasSensitiveOverlay()).toBe(true);
    expect(client.getUiStatus().recordingActive).toBe(false);

    // 4. Switch to Events while Home stays mounted inside hidden <Activity mode="hidden">
    //    with its draft-filled QuickAsk AND scrolled container (scrollTop=1800).
    eventsSent.length = 0;
    replaysSent.length = 0;
    rerender(
      <KeptTabsFixture activeTab="events" quickAskExpanded={true} quickAskDraft="Private draft" />,
    );
    client.onRouteChange('/events');
    await new Promise((r) => setTimeout(r, 30));

    // Hidden Home tab's draft textarea MUST NOT block Events!
    expect(hasSensitiveOverlay()).toBe(false);
    expect(client.getUiStatus().recordingActive).toBe(true);

    // Active scroller MUST belong to visible Events screen (320 / 2400), NOT hidden Home (1800 / 5000).
    expect(scrollMetrics()).toMatchObject({
      scrollY: 320,
      documentHeight: 2400,
      visibleHeight: 650,
    });

    // Geometry capture MUST include only visible Events blocks and ZERO hidden Home blocks.
    const eventBlocks = captureGeometryBlocks();
    expect(eventBlocks.some((b) => b.x === 16 && b.y === 140)).toBe(true);
    expect(eventBlocks.some((b) => b.x === 12 && b.y === 120)).toBe(false);

    // Click on Events card records with Events scroller offset (230 + 320 = 550) and pageleave reports 320.
    fireEvent.click(screen.getByTestId('event-card-btn'), { clientX: 70, clientY: 230 });
    client.onRouteChange('/me');
    await client.flush(false);

    const eventsHeatmap = eventsSent.find(
      (e): e is Extract<TrialEvent, { event: '$$heatmap' }> =>
        e.event === '$$heatmap' && e.screen === '/events',
    );
    expect(eventsHeatmap?.properties.points).toEqual([
      { x: 70, y: 550, type: 'click', target_fixed: false },
    ]);
    const eventsLeave = eventsSent.find(
      (e): e is Extract<TrialEvent, { event: '$pageleave' }> =>
        e.event === '$pageleave' && e.screen === '/events',
    );
    expect(eventsLeave?.properties.max_scroll_px).toBe(320);

    // 5. Conservative defaults on unknown editors, credential/contact inputs, dialogs, and ancestor CSS hiding.
    const host = document.createElement('div');
    document.body.appendChild(host);
    try {
      // Unknown empty textarea (without data-trial-idle-editor) ALWAYS pauses.
      host.innerHTML = '<textarea></textarea>';
      expect(hasSensitiveOverlay()).toBe(true);

      // Credential/contact inputs ALWAYS pause even if someone sets data-trial-idle-editor="true".
      for (const type of ['text', 'email', 'password', 'tel', 'search']) {
        host.innerHTML = `<input type="${type}" data-trial-idle-editor="true" value="" />`;
        expect(hasSensitiveOverlay(), `input[type=${type}] must pause`).toBe(true);
      }

      // Unknown contenteditable ALWAYS pauses even with data-trial-idle-editor="true".
      host.innerHTML = '<div contenteditable="true" data-trial-idle-editor="true"></div>';
      expect(hasSensitiveOverlay()).toBe(true);

      // Visible private dialog and marked sensitive region ALWAYS pause.
      host.innerHTML = '<div role="dialog">Private</div>';
      expect(hasSensitiveOverlay()).toBe(true);
      host.innerHTML = '<div data-trial-sensitive="true">Private</div>';
      expect(hasSensitiveOverlay()).toBe(true);

      // Ancestor CSS display:none or visibility:hidden excludes hidden mounted elements.
      host.innerHTML =
        '<div style="display: none"><textarea>Hidden</textarea><div role="dialog">Hidden</div></div>';
      expect(hasSensitiveOverlay()).toBe(false);
      host.innerHTML = '<div style="visibility: hidden"><input type="email" /></div>';
      expect(hasSensitiveOverlay()).toBe(false);
    } finally {
      host.remove();
    }
  });

  it('records again once a sheet has left the page, though no focus moved, and not before', async () => {
    let replays = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/analytics/identity'))
        return Promise.resolve(jsonResponse({ id: MEMBER_ID, proof: MEMBER_PROOF }));
      if (url.endsWith('/analytics/flags'))
        return Promise.resolve(
          jsonResponse({
            flag: false,
            variant: null,
            survey: false,
            kill_switch: false,
            replay_allowed: true,
          }),
        );
      if (url.endsWith('/analytics/replay')) replays += 1;
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    // As useDialogFocus does it: the pause ends before React takes the sheet away.
    function Sheet({ pauses }: { pauses: boolean }) {
      usePauseTrialReplay(pauses);
      return <div role="dialog">Private</div>;
    }
    function Screen({ sheets, pauses = true }: { sheets: number; pauses?: boolean }) {
      return (
        <main>
          <p>Card</p>
          {sheets > 0 ? <Sheet pauses={pauses} /> : null}
          {sheets > 1 ? <Sheet pauses={pauses} /> : null}
        </main>
      );
    }
    const { rerender } = render(<Screen sheets={0} />);
    const client = startTrialClient('/events');
    window.history.replaceState({}, '', '/events');
    client.onRouteChange('/events');
    notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-1' });
    setAnalyticsConsent('granted', 'user-1');
    setReplayConsent(true, 'user-1');
    const recording = () => client.getUiStatus().recordingActive;
    await vi.waitFor(() => {
      expect(client.getUiStatus().replayServerAllowed).toBe(true);
    });
    expect(recording()).toBe(false);
    const indicator = render(<TrialRecordingIndicator />);
    expect(screen.getByRole('button', { name: 'Stop' })).toBeVisible();
    indicator.unmount();
    expect(recording()).toBe(false);
    render(<TrialRecordingIndicator />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(recording()).toBe(false);
    expect(getTrialConsent().replayAllowed).toBe(false);
    setReplayConsent(true, 'user-1');
    await vi.waitFor(() => {
      expect(recording()).toBe(true);
    });
    // Mutation observers run after the task that changed the page.
    const settle = () => new Promise((r) => setTimeout(r, 0));

    for (const pauses of [true, false]) {
      rerender(<Screen sheets={2} pauses={pauses} />);
      await settle();
      expect(recording(), `open, ${String(pauses)}`).toBe(false);
      rerender(<Screen sheets={1} pauses={pauses} />);
      await settle();
      expect(recording(), `one still open, ${String(pauses)}`).toBe(false);
      rerender(<Screen sheets={0} pauses={pauses} />);
      await settle();
      expect(recording(), `closed, ${String(pauses)}`).toBe(true);
    }

    // Closing one never starts what was stopped in the meantime.
    rerender(<Screen sheets={1} />);
    await settle();
    client.stopReplayByUser();
    rerender(<Screen sheets={0} />);
    await settle();
    expect(recording()).toBe(false);
    setReplayConsent(true, 'user-1');
    expect(recording()).toBe(true);
    rerender(<Screen sheets={1} />);
    await settle();
    setAnalyticsConsent('declined', 'user-1');
    const sent = replays;
    rerender(<Screen sheets={0} />);
    await settle();
    expect(recording()).toBe(false);
    expect(replays).toBe(sent);
  });

  it('never records or uploads replay on a heatmap-only screen, and drops what was waiting on the way there', async () => {
    const events: TrialEvent[] = [];
    const replays: TrialReplay[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      if (url.endsWith('/analytics/identity'))
        return Promise.resolve(jsonResponse({ id: MEMBER_ID, proof: MEMBER_PROOF }));
      if (url.endsWith('/analytics/flags'))
        return Promise.resolve(
          jsonResponse({
            flag: false,
            variant: null,
            survey: false,
            kill_switch: false,
            replay_allowed: true,
          }),
        );
      if (url.endsWith('/analytics/replay')) replays.push(body as TrialReplay);
      if (url.endsWith('/analytics/events')) events.push(...(body as TrialBatch).events);
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    render(
      <main>
        <button type="button">Card</button>
      </main>,
    );
    const card = screen.getByRole('button', { name: 'Card' });
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect');
    rect.mockReturnValue(new DOMRect(10, 20, 100, 40));
    window.history.replaceState({}, '', '/home');
    const client = startTrialClient('/home');
    client.setRecordingControlMounted(true);
    notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-1' });
    setAnalyticsConsent('granted', 'user-1');
    setReplayConsent(true, 'user-1');
    const recording = () => client.getUiStatus().recordingActive;

    for (const [path, name] of [
      ['/about', '/about'],
      ['/terms', '/terms'],
      ['/privacy', '/privacy'],
      ['/wheelie-points', '/wheelie-points'],
    ] as const) {
      window.history.pushState({}, '', '/home');
      client.onRouteChange('/home');
      await vi.waitFor(() => {
        expect(recording()).toBe(true);
      });
      const before = replays.length;
      window.history.pushState({}, '', path);
      // The page has moved on and the route change is not handled yet: this press
      // belongs to neither screen.
      fireEvent.click(card, { clientX: 7, clientY: 7 });
      client.onRouteChange(path);
      expect(recording(), path).toBe(false);
      fireEvent.pointerDown(card);
      fireEvent.click(card, { clientX: 50, clientY: 30 });
      expect(recording(), path).toBe(false);
      window.dispatchEvent(new Event('pagehide'));
      await client.flush(false);
      expect(replays.length, path).toBe(before);
      const maps = events.filter((e) => e.event === '$$heatmap');
      expect(maps.at(-1)).toMatchObject({
        screen: name,
        properties: { points: [{ x: 50, y: 30, type: 'click', target_fixed: false }] },
      });
      expect(JSON.stringify(maps)).not.toContain('"x":7');
    }
    expect(replays.every((r) => r.screen === '/home')).toBe(true);
    rect.mockRestore();
    window.history.replaceState({}, '', '/');
  });

  it('maps only clicks in the marked parts of Peers and joining, never replays them, and sends no depth for Peers', async () => {
    const events: TrialEvent[] = [];
    let replays = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      if (url.endsWith('/analytics/identity'))
        return Promise.resolve(jsonResponse({ id: MEMBER_ID, proof: MEMBER_PROOF }));
      if (url.endsWith('/analytics/flags'))
        return Promise.resolve(
          jsonResponse({
            flag: false,
            variant: null,
            survey: false,
            kill_switch: false,
            replay_allowed: true,
          }),
        );
      if (url.endsWith('/analytics/replay')) replays += 1;
      if (url.endsWith('/analytics/events')) events.push(...(body as TrialBatch).events);
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    function Page({ map, sheet = false }: { map?: string | undefined; sheet?: boolean }) {
      return (
        <main>
          <header data-trial-map={map}>
            <button type="button">Marked</button>
          </header>
          <button type="button">Member card</button>
          <label>
            <input type="radio" /> An injury
          </label>
          {sheet ? <div role="dialog">Filters</div> : null}
          {/* The bar to turn it off stays on every joining screen. */}
          <TrialConsentBanner pathname={window.location.pathname} />
        </main>
      );
    }
    const { rerender } = render(<Page />);
    const marked = screen.getByRole('button', { name: 'Marked' });
    window.history.replaceState({}, '', '/peers');
    const client = startTrialClient('/peers');
    client.setRecordingControlMounted(true);
    notifyTrialAuth({ userId: 'user-1', accessToken: 'tok-1' });
    setAnalyticsConsent('granted', 'user-1');
    setReplayConsent(true, 'user-1');
    await vi.waitFor(() => {
      expect(client.getUiStatus().replayServerAllowed).toBe(true);
    });
    const go = (path: string) => {
      window.history.pushState({}, '', path);
      client.onRouteChange(path);
    };
    // Every press but the marked one is at 7,7, which must never be sent.
    const pressTheRest = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Member card' }), {
        clientX: 7,
        clientY: 7,
      });
      fireEvent.click(screen.getByRole('radio'), { clientX: 7, clientY: 7 });
      const bar = screen.queryByText(/Test analytics is on/);
      expect(bar !== null).toBe(window.location.pathname === '/join');
      if (bar) fireEvent.click(bar, { clientX: 7, clientY: 7 });
      fireEvent.mouseMove(marked, { clientX: 7, clientY: 7 });
      expect(client.getUiStatus().recordingActive).toBe(false);
    };

    for (const [path, part] of [
      ['/peers', '/peers/header'],
      ['/join', '/join/welcome'],
      ['/join', '/join/agree'],
    ] as const) {
      go(path);
      rerender(<Page map={part} />);
      fireEvent.click(marked, { clientX: 50, clientY: 30 });
      pressTheRest();
      // Not marked (a filter is on, an invitation, another step), covered, or
      // naming a part of some other address.
      rerender(<Page />);
      fireEvent.click(marked, { clientX: 7, clientY: 7 });
      rerender(<Page map={part} sheet />);
      fireEvent.click(marked, { clientX: 7, clientY: 7 });
      rerender(<Page map={path === '/peers' ? '/join/agree' : '/peers/header'} />);
      fireEvent.click(marked, { clientX: 7, clientY: 7 });
      // On its way to a private screen, which has no heatmap whatever it says.
      rerender(<Page map={part} />);
      window.history.pushState({}, '', '/chat');
      fireEvent.click(marked, { clientX: 7, clientY: 7 });
      client.onRouteChange('/chat');
      fireEvent.click(marked, { clientX: 7, clientY: 7 });
      await client.flush(false);
      const maps = events.filter((e) => e.event === '$$heatmap');
      expect(maps.at(-1)?.screen).toBe(part);
      expect(maps.at(-1)?.properties).toMatchObject({
        points: [{ x: 50, y: 30, type: 'click', target_fixed: false }],
      });
    }
    const maps = events.filter((e) => e.event === '$$heatmap');
    expect(maps).toHaveLength(3);
    expect(JSON.stringify(maps)).not.toContain('"x":7');
    expect(replays).toBe(0);
    const leave = events.find((e) => e.event === '$pageleave' && e.screen === '/peers');
    expect(Object.keys(leave?.properties ?? {}).sort()).toEqual(['pageview_id', 'visible_ms']);
    window.history.replaceState({}, '', '/');
  });

  it('places heatmap points on the page, and reports one rage click a burst and only unanswered clicks as dead', async () => {
    vi.useFakeTimers();
    const batches: TrialPoint[][] = [];
    const collector = new TrialHeatmapCollector(
      (snap) => batches.push(snap.points),
      () => false,
    );
    const taken = () => {
      collector.flush();
      return batches.splice(0).flat();
    };
    const kinds = () => taken().map((p) => p.type);
    render(
      <>
        <main>
          <div className="flex-1 overflow-y-auto" data-testid="page">
            <div data-testid="carousel">
              <button type="button">Photo</button>
            </div>
            <div data-testid="words">Words</div>
            <label>
              Remind me <input type="checkbox" />
            </label>
            <a href="https://example.org" target="_blank" rel="noreferrer">
              Their site
            </a>
          </div>
        </main>
        <nav>
          <button type="button">Tab</button>
        </nav>
      </>,
    );
    const page = screen.getByTestId('page');
    const carousel = screen.getByTestId('carousel');
    const words = screen.getByTestId('words');
    const photo = screen.getByRole('button', { name: 'Photo' });
    Object.defineProperty(page, 'clientHeight', { value: 700 });
    Object.defineProperty(page, 'scrollHeight', { value: 3000 });
    page.scrollTop = 400;
    carousel.scrollLeft = 900;
    carousel.scrollTop = 50;
    const wait = (ms = 1050) => vi.advanceTimersByTimeAsync(ms);
    try {
      collector.start('/home');

      // A sideways carousel does not push a point off the page, nor does the page
      // move the tab bar beside it.
      fireEvent.click(photo, { clientX: 100, clientY: 200 });
      fireEvent.click(screen.getByRole('button', { name: 'Tab' }), { clientX: 40, clientY: 800 });
      photo.setAttribute('data-answer', '1');
      await wait();
      expect(taken()).toEqual([
        { x: 100, y: 600, type: 'click', target_fixed: false },
        { x: 40, y: 800, type: 'click', target_fixed: true },
      ]);

      // Pressed from the keyboard: the control's middle, not the page's corner.
      photo.getBoundingClientRect = () => new DOMRect(10, 20, 100, 40);
      photo.click();
      photo.setAttribute('data-answer', '2');
      await wait();
      expect(taken()).toEqual([{ x: 60, y: 440, type: 'click', target_fixed: false }]);

      // A label and the checkbox it presses are one click, so two presses are not rage.
      const label = screen.getByText('Remind me');
      fireEvent.click(label, { clientX: 30, clientY: 90 });
      fireEvent.click(label, { clientX: 30, clientY: 90 });
      await wait();
      expect(kinds()).toEqual(['click', 'click']);

      // Five quick presses on something dead: one rage click and one dead click;
      // a second burst later is reported again.
      for (let burst = 0; burst < 2; burst += 1) {
        for (let i = 0; i < 5; i += 1) {
          fireEvent.click(words, { clientX: 20, clientY: 60 });
          await wait(150);
        }
        await wait(1500);
        const seen = kinds();
        expect(seen.filter((k) => k === 'click')).toHaveLength(5);
        expect(seen.filter((k) => k === 'rageclick')).toHaveLength(1);
        expect(seen.filter((k) => k === 'deadclick')).toHaveLength(1);
      }

      // Answered by new words alone, by a scroll, by another window, or outside the page.
      const text = words.firstChild;
      for (const answer of [
        () => {
          if (text) text.nodeValue = 'Saved';
        },
        () => page.dispatchEvent(new Event('scroll')),
        () => window.dispatchEvent(new Event('blur')),
      ]) {
        fireEvent.click(words, { clientX: 20, clientY: 60 });
        answer();
        await wait();
        expect(kinds()).toEqual(['click']);
      }
      fireEvent.click(screen.getByRole('link'), { clientX: 20, clientY: 300 });
      await wait();
      expect(kinds()).toEqual(['click']);
    } finally {
      collector.stop(true);
      vi.useRealTimers();
    }
  });

  it('keeps the largest heatmap batch under the size a batch may be, so none is dropped whole', () => {
    const snapshots: HeatmapSnapshot[] = [];
    const collector = new TrialHeatmapCollector(
      (snap) => snapshots.push(snap),
      () => false,
    );
    render(<button type="button">Far down</button>);
    const button = screen.getByRole('button');
    collector.start('/home');
    for (let i = 0; i < 500; i += 1) {
      fireEvent.click(button, { clientX: 1_000_000 - (i % 2) * 100, clientY: 1_000_000 });
    }
    collector.stop(true);
    const [first] = snapshots;
    expect(first).toBeDefined();
    if (!first) return;
    const longest = first.points.map((p) => ({ ...p, type: 'rageclick' as const }));
    const event: TrialEvent = {
      ...buildTrialContext(MEMBER_ID, uuidv7(), null),
      event_id: uuidv7(),
      occurred_at: new Date().toISOString(),
      screen: '/events/:id',
      event: '$$heatmap',
      properties: { points: longest, width: 16_384, height: 16_384 },
    };
    expect(splitTrialBatches([event])).toHaveLength(1);
  });
});
