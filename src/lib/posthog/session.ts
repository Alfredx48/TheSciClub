import { TRIAL_SESSION_IDLE_MS, TRIAL_SESSION_MAX_MS } from '@/lib/trial-contract';

/**
 * Session & ID management:
 * - session_id and event_id are RFC 9562 UUIDv7 (timestamp <= first event).
 * - anonymous distinct_id is UUIDv4.
 * - session rotates at 30 minutes of foreground idle (independent of timers),
 *   before 24 hours max age, or on any identity/consent boundary.
 */

const ANON_KEY = 'thesciclub.trial-anon.v1';
const ROTATE_BEFORE_MAX_MS = TRIAL_SESSION_MAX_MS - 60_000;

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

/** Generate a valid lowercase RFC 9562 UUIDv7 for the given UTC millisecond timestamp. */
export function uuidv7(ms: number = Date.now()): string {
  const clamped = Math.max(0, Math.floor(ms));
  const bytes = randomBytes(16);
  // 48-bit big-endian Unix timestamp in milliseconds
  bytes[0] = Math.floor(clamped / 0x1_00_00_00_00_00) & 0xff;
  bytes[1] = Math.floor(clamped / 0x1_00_00_00_00) & 0xff;
  bytes[2] = (clamped >>> 24) & 0xff;
  bytes[3] = (clamped >>> 16) & 0xff;
  bytes[4] = (clamped >>> 8) & 0xff;
  bytes[5] = clamped & 0xff;
  // Version 7 (0111xxxx)
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  // RFC 4122/9562 variant (10xxxxxx)
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = toHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Generate a valid lowercase UUIDv4. */
export function uuidv4(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().toLowerCase();
  }
  const bytes = randomBytes(16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = toHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface TrialSessionState {
  sessionId: string;
  sessionStartMs: number;
  lastActivityMs: number;
  windowId: string;
}

export class TrialSessionClock {
  private anonId: string | null = null;
  private state: TrialSessionState | null = null;
  private lastEventMs = 0;

  getAnonymousId(): string {
    if (this.anonId) return this.anonId;
    try {
      const stored = sessionStorage.getItem(ANON_KEY);
      if (stored && V4_RE.test(stored)) {
        this.anonId = stored;
        return stored;
      }
      const fresh = uuidv4();
      sessionStorage.setItem(ANON_KEY, fresh);
      this.anonId = fresh;
      return fresh;
    } catch {
      this.anonId = uuidv4();
      return this.anonId;
    }
  }

  rotateAnonymousId(): string {
    const fresh = uuidv4();
    this.anonId = fresh;
    try {
      sessionStorage.setItem(ANON_KEY, fresh);
    } catch {
      // Storage unavailable.
    }
    return fresh;
  }

  /** Record genuine foreground user activity (never called by background timers). */
  touchActivity(now: number = Date.now()): boolean {
    const rotated = this.ensureSession(now);
    if (this.state) this.state.lastActivityMs = now;
    return rotated;
  }

  /** Ensure a valid active session for `now`. Returns true if a new session started. */
  ensureSession(now: number = Date.now()): boolean {
    if (
      !this.state ||
      now < this.state.sessionStartMs ||
      now - this.state.lastActivityMs >= TRIAL_SESSION_IDLE_MS ||
      now - this.state.sessionStartMs >= ROTATE_BEFORE_MAX_MS
    ) {
      this.startFresh(now);
      return true;
    }
    return false;
  }

  /** Force rotation at an identity or consent boundary. */
  rotate(now: number = Date.now()): TrialSessionState {
    return this.startFresh(now);
  }

  /** Allocate a monotonic timestamp >= sessionStartMs and >= previous event timestamp. */
  nextEventTime(now: number = Date.now()): { ms: number; iso: string; eventId: string } {
    this.ensureSession(now);
    const start = this.state?.sessionStartMs ?? now;
    const ms = Math.max(now, start, this.lastEventMs);
    this.lastEventMs = ms;
    return {
      ms,
      iso: new Date(ms).toISOString(),
      eventId: uuidv7(ms),
    };
  }

  current(now: number = Date.now()): TrialSessionState {
    this.ensureSession(now);
    if (!this.state) return this.startFresh(now);
    return this.state;
  }

  reset(): void {
    this.state = null;
    this.lastEventMs = 0;
    this.anonId = null;
    try {
      sessionStorage.removeItem(ANON_KEY);
    } catch {
      // Storage unavailable.
    }
  }

  private startFresh(now: number): TrialSessionState {
    const ts = Math.floor(now);
    this.state = {
      sessionId: uuidv7(ts),
      sessionStartMs: ts,
      lastActivityMs: ts,
      windowId: uuidv7(ts),
    };
    this.lastEventMs = ts;
    return this.state;
  }
}
