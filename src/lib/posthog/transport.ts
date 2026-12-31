import { Capacitor } from '@capacitor/core';
import { RELEASE } from '@/lib/installed-app';
import { LIVE_ANALYTICS, TRIAL_ENABLED } from '@/lib/posthog';
import { isNative, isStandalone } from '@/lib/standalone';
import {
  TRIAL_MAX_BATCH_BYTES,
  TRIAL_MAX_BATCH_EVENTS,
  TRIAL_MAX_REPLAY_BYTES,
  TRIAL_MAX_RETRIES,
  type TrialBatch,
  type TrialContext,
  type TrialEvent,
  type TrialFlags,
  type TrialIdentity,
  type TrialReplay,
  type TrialReplayFrame,
} from '@/lib/trial-contract';

const TESTS_ORIGIN = 'https://tests.thesciclub.com';
const MEMBER_ID_RE = /^m_[0-9a-f]{64}$/;
const RELEASE_RE = /^20\d\d-\d\d-\d\dT\d\d:\d\d$/;
const VERSION_RE = /^\d{1,3}(?:\.\d{1,3}){1,3} \(\d{1,9}\)$/;

const encoder = new TextEncoder();

let baseOverride: string | null | undefined;

/** For tests: override the resolved API base ('' for same-origin, null to disable). */
export function setTrialBaseOverride(next: string | null | undefined): void {
  baseOverride = next;
}

export function utf8ByteLength(text: string): number {
  return encoder.encode(text).byteLength;
}

/**
 * Determine the transport base URL. Returns null outside the corresponding deployment.
 * The live pilot is web only and never sends a credential to a different host.
 */
export function resolveTrialApiBase(): string | null {
  if (baseOverride !== undefined) return baseOverride;
  if (!TRIAL_ENABLED) return null;
  if (LIVE_ANALYTICS) {
    return !isNative() &&
      typeof location !== 'undefined' &&
      location.origin === 'https://thesciclub.com'
      ? ''
      : null;
  }
  if (isNative()) {
    const expected = import.meta.env.VITE_TRIAL_TEST_URL;
    const actual: unknown = import.meta.env.VITE_SUPABASE_URL;
    if (!expected || !actual || actual !== expected) return null;
    return TESTS_ORIGIN;
  }
  if (typeof location !== 'undefined' && location.origin === TESTS_ORIGIN) {
    return '';
  }
  return null;
}

function detectPlatform(): TrialContext['platform'] {
  if (isNative()) {
    return Capacitor.getPlatform() === 'android' ? 'android_native' : 'ios_native';
  }
  return isStandalone() ? 'pwa' : 'web';
}

function detectDevice(width: number): TrialContext['device'] {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/iPad/i.test(ua) || (width >= 704 && width < 1024)) return 'tablet';
  if (/iPhone|iPod|Android/i.test(ua) && width < 704) return 'phone';
  if (width < 704) return 'phone';
  return 'desktop';
}

function detectViewportBand(width: number): TrialContext['viewport_band'] {
  if (width < 400) return 'xs';
  if (width < 704) return 'sm';
  if (width < 1100) return 'md';
  return 'lg';
}

export function buildTrialContext(
  distinctId: string,
  sessionId: string,
  appVersion: string | null,
): TrialContext {
  const width =
    typeof window !== 'undefined' && Number.isFinite(window.innerWidth) ? window.innerWidth : 390;
  return {
    distinct_id: distinctId,
    session_id: sessionId,
    platform: detectPlatform(),
    device: detectDevice(width),
    viewport_band: detectViewportBand(width),
    release: RELEASE && RELEASE_RE.test(RELEASE) ? RELEASE : null,
    app_version: appVersion && VERSION_RE.test(appVersion) ? appVersion : null,
  };
}

// A removed binding or exhausted budget must not generate a stream of retries.
let denied: ((status: number) => void) | undefined;
export function onGatewayDenied(callback: (status: number) => void) {
  denied = callback;
}
let pilotStopped = false;
async function gatewayFetch(url: string, init: RequestInit): Promise<Response> {
  if (
    LIVE_ANALYTICS &&
    (pilotStopped || !url.startsWith('/analytics/') || resolveTrialApiBase() !== '')
  ) {
    return new Response(null, { status: 404 });
  }
  const result = await fetch(url, init);
  if (!init.signal?.aborted && (result.status === 403 || result.status === 503))
    denied?.(result.status);
  if (LIVE_ANALYTICS && [404, 405, 429, 503].includes(result.status)) pilotStopped = true;
  return result;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<Response> {
  if (externalSignal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const controller = new AbortController();
  const onExternalAbort = () => {
    controller.abort();
  };
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = globalThis.setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    return await gatewayFetch(url, { ...init, redirect: 'error', signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      resolve(false);
    };
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

const DEFAULT_PROOF_TTL_MS = 59 * 60_000;

/**
 * Read the unverified `exp` claim from an in-memory analytics proof JWT so the
 * client stops sending it before expiry and falls back cleanly without auth calls.
 */
export function parseProofExpMs(proof: string, now = Date.now()): number {
  const parts = proof.split('.');
  if (parts.length !== 3 || !parts[1]) return now + DEFAULT_PROOF_TTL_MS;
  try {
    const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    const json = globalThis.atob(normalized + pad);
    const parsed: unknown = JSON.parse(json);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      typeof (parsed as { exp?: unknown }).exp === 'number' &&
      Number.isFinite((parsed as { exp: number }).exp) &&
      (parsed as { exp: number }).exp > 0
    ) {
      return (parsed as { exp: number }).exp * 1000;
    }
  } catch {
    // Non-JWT fixture string in tests; apply conservative <= 1h TTL.
  }
  return now + DEFAULT_PROOF_TTL_MS;
}

export interface VerifiedTrialIdentity {
  id: TrialIdentity['id'];
  proof: string;
}

export type TrialIdentityResult =
  | { kind: 'ok'; identity: VerifiedTrialIdentity }
  | { kind: 'rejected' }
  | { kind: 'transient' };

export interface TrialRequestOptions {
  signal?: AbortSignal;
  onUnauthorized?: () => void;
  onRejected?: (status: number) => void;
  shouldContinue?: () => boolean;
}

/**
 * Exchange the existing in-memory Bearer token with the club Worker for a
 * keyed member pseudonym plus short-lived analytics proof, distinguishing
 * permanent auth rejection (4xx/malformed) from transient server/network errors.
 */
export async function fetchTrialIdentityResult(
  base: string,
  accessToken: string,
  signal?: AbortSignal,
): Promise<TrialIdentityResult> {
  try {
    const response = await fetchWithTimeout(
      `${base}/analytics/identity`,
      {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: '{}',
      },
      3000,
      signal,
    );
    if (!response.ok) {
      if (response.status === 429 || response.status >= 500) return { kind: 'transient' };
      return { kind: 'rejected' };
    }
    const data: unknown = await response.json().catch(() => null);
    if (
      typeof data === 'object' &&
      data !== null &&
      typeof (data as { id?: unknown }).id === 'string' &&
      MEMBER_ID_RE.test((data as { id: string }).id) &&
      typeof (data as { proof?: unknown }).proof === 'string' &&
      (data as { proof: string }).proof.length > 0 &&
      (data as { proof: string }).proof.length <= 1024
    ) {
      return {
        kind: 'ok',
        identity: {
          id: (data as TrialIdentity).id,
          proof: (data as { proof: string }).proof,
        },
      };
    }
    return { kind: 'rejected' };
  } catch {
    return signal?.aborted ? { kind: 'rejected' } : { kind: 'transient' };
  }
}

/**
 * Exchange the existing in-memory Bearer token with the club Worker for a
 * keyed member pseudonym plus short-lived analytics proof. Refuse any m_
 * identity without a proof. Never forwards credentials to PostHog or persists
 * the token/proof.
 */
export async function fetchTrialIdentity(
  base: string,
  accessToken: string,
  signal?: AbortSignal,
): Promise<VerifiedTrialIdentity | null> {
  const result = await fetchTrialIdentityResult(base, accessToken, signal);
  return result.kind === 'ok' ? result.identity : null;
}

/** Fetch sanitized server-side switches via POST /analytics/flags (no club credentials). */
export async function fetchTrialFlags(
  base: string,
  ctx: TrialContext,
  proof: string | null = null,
  options?: TrialRequestOptions,
): Promise<TrialFlags | null> {
  if (options?.signal?.aborted) return null;
  const isMember = MEMBER_ID_RE.test(ctx.distinct_id);
  if (TRIAL_ENABLED && !LIVE_ANALYTICS && !isMember) return null;
  if (isMember && !proof) return null;
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (isMember && proof) headers['X-Trial-Proof'] = proof;
    const response = await fetchWithTimeout(
      `${base}/analytics/flags`,
      {
        method: 'POST',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        headers,
        body: JSON.stringify(ctx),
      },
      2500,
      options?.signal,
    );
    if (response.status === 401 && isMember && proof) {
      options?.onUnauthorized?.();
      return null;
    }
    if (!response.ok) return null;
    const raw: unknown = await response.json();
    if (typeof raw !== 'object' || raw === null) return null;
    const f = raw as Record<string, unknown>;
    if (
      typeof f.flag !== 'boolean' ||
      (f.variant !== 'control' && f.variant !== 'variant' && f.variant !== null) ||
      typeof f.survey !== 'boolean' ||
      typeof f.kill_switch !== 'boolean' ||
      typeof f.replay_allowed !== 'boolean'
    ) {
      return null;
    }
    return {
      flag: !LIVE_ANALYTICS && f.flag,
      variant: LIVE_ANALYTICS ? null : f.variant,
      survey: !LIVE_ANALYTICS && f.survey,
      kill_switch: f.kill_switch,
      replay_allowed: f.replay_allowed,
    };
  } catch {
    return null;
  }
}

/**
 * Split ordered events into valid TrialBatch payloads honoring:
 * - uniform distinct_id and session_id per batch
 * - monotonic occurred_at
 * - <= TRIAL_MAX_BATCH_EVENTS (25)
 * - <= TRIAL_MAX_BATCH_BYTES (32 KiB UTF-8)
 */
export function splitTrialBatches(events: readonly TrialEvent[]): TrialBatch[] {
  const batches: TrialBatch[] = [];
  let current: TrialEvent[] = [];
  const flushCurrent = () => {
    if (current.length > 0) {
      batches.push({ events: current });
      current = [];
    }
  };

  for (const ev of events) {
    const singleBytes = utf8ByteLength(JSON.stringify({ events: [ev] }));
    if (singleBytes > TRIAL_MAX_BATCH_BYTES) continue;

    const prev = current[current.length - 1];
    if (
      prev &&
      (prev.distinct_id !== ev.distinct_id ||
        prev.session_id !== ev.session_id ||
        ev.occurred_at < prev.occurred_at ||
        current.length >= TRIAL_MAX_BATCH_EVENTS)
    ) {
      flushCurrent();
    }

    const candidate = [...current, ev];
    if (utf8ByteLength(JSON.stringify({ events: candidate })) > TRIAL_MAX_BATCH_BYTES) {
      flushCurrent();
      current = [ev];
    } else {
      current = candidate;
    }
  }
  flushCurrent();
  return batches;
}

/**
 * POST a single validated TrialBatch with at most TRIAL_MAX_RETRIES (1) retry
 * on transient network/5xx failure, preserving exact event_id and occurred_at.
 */
export async function sendTrialBatch(
  base: string,
  batch: TrialBatch,
  keepalive = false,
  proof: string | null = null,
  options?: TrialRequestOptions,
): Promise<boolean> {
  if (batch.events.length === 0) return true;
  if (options?.signal?.aborted) return false;
  const distinctId = batch.events[0]?.distinct_id ?? '';
  const isMember = MEMBER_ID_RE.test(distinctId);
  if (TRIAL_ENABLED && !LIVE_ANALYTICS && !isMember) return false;
  if (isMember && !proof) return false;
  const body = JSON.stringify(batch);
  if (utf8ByteLength(body) > TRIAL_MAX_BATCH_BYTES) return false;

  const url = `${base}/analytics/events`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (isMember && proof) headers['X-Trial-Proof'] = proof;
  const maxAttempts = keepalive ? 1 : 1 + TRIAL_MAX_RETRIES;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (options?.signal?.aborted) return false;
    try {
      const init: RequestInit = {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers,
        body,
        ...(keepalive
          ? { keepalive: true, ...(options?.signal ? { signal: options.signal } : {}) }
          : {}),
      };
      const response = keepalive
        ? await gatewayFetch(url, init)
        : await fetchWithTimeout(url, init, 5000, options?.signal);
      if (response.ok) return true;
      if (response.status === 401 && isMember && proof) {
        options?.onUnauthorized?.();
        return false;
      }
      // Never retry client/quota/rejection responses (4xx).
      if (response.status >= 400 && response.status < 500) return false;
    } catch {
      // Aborted or transient network error/timeout: never retry if aborted.
      if (options?.signal?.aborted) return false;
    }
    if (attempt + 1 < maxAttempts) {
      if (!(await sleepAbortable(400, options?.signal))) return false;
    }
  }
  return false;
}

function prioritizeBlocksForViewport(
  blocks: Extract<TrialReplayFrame, { type: 2 }>['data']['blocks'],
  scrollY: number,
  viewportHeight: number,
) {
  const vh = Math.max(1, viewportHeight);
  const hasNegativeY = blocks.some((b) => b.y < 0);
  const bandTop = !hasNegativeY && scrollY > 0 && blocks.some((b) => b.y >= scrollY) ? scrollY : 0;
  const bandBottom = bandTop + vh;
  return blocks
    .map((block, index) => {
      const vGap =
        block.y + block.height < bandTop
          ? bandTop - (block.y + block.height)
          : block.y > bandBottom
            ? block.y - bandBottom
            : 0;
      const tier = vGap === 0 ? 0 : vGap <= vh ? 1 : 2;
      return { block, tier, vGap, index };
    })
    .sort((a, b) => a.tier - b.tier || a.vGap - b.vGap || a.index - b.index)
    .map((item) => item.block);
}

function fitReplayFrame(
  envelope: Omit<TrialReplay, 'frames'>,
  frame: TrialReplayFrame,
  viewportHeight: number,
): TrialReplayFrame | null {
  const singleBytes = utf8ByteLength(JSON.stringify({ ...envelope, frames: [frame] }));
  if (singleBytes <= TRIAL_MAX_REPLAY_BYTES) return frame;
  if (frame.type !== 2 || frame.data.blocks.length <= 1) return null;

  // Prioritize visible and near-viewport blocks before truncating far offscreen geometry.
  const orderedBlocks = prioritizeBlocksForViewport(
    frame.data.blocks,
    frame.data.scrollY,
    viewportHeight,
  );

  // Binary-search the largest metadata-free block prefix that fits under TRIAL_MAX_REPLAY_BYTES.
  let lo = 1;
  let hi = orderedBlocks.length - 1;
  let best = 0;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate: TrialReplayFrame = {
      type: 2,
      timestamp: frame.timestamp,
      data: {
        blocks: orderedBlocks.slice(0, mid),
        scrollY: frame.data.scrollY,
        documentHeight: frame.data.documentHeight,
      },
    };
    if (
      utf8ByteLength(JSON.stringify({ ...envelope, frames: [candidate] })) <= TRIAL_MAX_REPLAY_BYTES
    ) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best < 1) return null;
  return {
    type: 2,
    timestamp: frame.timestamp,
    data: {
      blocks: orderedBlocks.slice(0, best),
      scrollY: frame.data.scrollY,
      documentHeight: frame.data.documentHeight,
    },
  };
}

/**
 * Split a TrialReplay into bounded chunks in chronological order, each
 * <= TRIAL_MAX_REPLAY_BYTES (96 KiB). Oversized geometry snapshots prioritize
 * visible/near-viewport blocks and truncate far-offscreen geometry to fit,
 * preserving tail frames in subsequent chunks rather than silently dropping them.
 */
export function splitTrialReplayChunks(replay: TrialReplay): TrialReplay[] {
  if (replay.frames.length === 0) return [];
  const { frames: rawFrames, ...envelope } = replay;
  const chunks: TrialReplay[] = [];
  let current: TrialReplayFrame[] = [];
  let activeViewportHeight = 844;

  const flushCurrent = () => {
    if (current.length > 0) {
      chunks.push({ ...envelope, frames: current });
      current = [];
    }
  };

  for (const rawFrame of rawFrames) {
    if (rawFrame.type === 4) {
      activeViewportHeight = Math.max(1, rawFrame.data.height);
    }
    const fitted = fitReplayFrame(envelope, rawFrame, activeViewportHeight);
    if (!fitted) continue;

    if (current.length > 0) {
      const candidate = [...current, fitted];
      if (
        candidate.length > 2000 ||
        utf8ByteLength(JSON.stringify({ ...envelope, frames: candidate })) > TRIAL_MAX_REPLAY_BYTES
      ) {
        flushCurrent();
      }
    }
    current.push(fitted);
  }
  flushCurrent();
  return chunks;
}

/** POST uncompressed JSON geometry replay chunk(s) (each <= TRIAL_MAX_REPLAY_BYTES, 0 retries). */
export async function sendTrialReplay(
  base: string,
  replay: TrialReplay,
  proof: string | null = null,
  options?: TrialRequestOptions,
): Promise<boolean> {
  if (replay.frames.length === 0) return true;
  if (options?.signal?.aborted) return false;
  if (options?.shouldContinue && !options.shouldContinue()) return false;
  const isMember = MEMBER_ID_RE.test(replay.distinct_id);
  if (TRIAL_ENABLED && !LIVE_ANALYTICS && !isMember) return false;
  if (isMember && !proof) return false;
  const expectedSnapshots = replay.frames.filter((f) => f.type === 2).length;
  const chunks = splitTrialReplayChunks(replay);
  if (chunks.length === 0) return false;
  const chunkedFrames = chunks.reduce((sum, c) => sum + c.frames.length, 0);
  const chunkedSnapshots = chunks.reduce(
    (sum, c) => sum + c.frames.filter((f) => f.type === 2).length,
    0,
  );
  // Never report success if frames were dropped or snapshots disappeared leaving only viewport.
  if (chunkedFrames < replay.frames.length || chunkedSnapshots < expectedSnapshots) {
    return false;
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (isMember && proof) headers['X-Trial-Proof'] = proof;

  let deliveredSnapshots = 0;
  for (const chunk of chunks) {
    if (options?.signal?.aborted) return false;
    if (options?.shouldContinue && !options.shouldContinue()) return false;
    const body = JSON.stringify(chunk);
    if (utf8ByteLength(body) > TRIAL_MAX_REPLAY_BYTES) return false;
    try {
      const response = await fetchWithTimeout(
        `${base}/analytics/replay`,
        {
          method: 'POST',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          headers,
          body,
        },
        5000,
        options?.signal,
      );
      if (response.status === 401 && isMember && proof) {
        options?.onUnauthorized?.();
        return false;
      }
      if (response.status >= 400 && response.status < 500 && response.status !== 401) {
        options?.onRejected?.(response.status);
        return false;
      }
      if (!response.ok) return false;
      deliveredSnapshots += chunk.frames.filter((f) => f.type === 2).length;
    } catch {
      return false;
    }
  }
  if (expectedSnapshots > 0 && deliveredSnapshots < expectedSnapshots) return false;
  return true;
}
