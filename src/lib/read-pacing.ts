/**
 * How the app's reads behave when the server is struggling, in one place, so
 * that a slow database is not handed more work exactly when it has least room
 * for it (a retry storm).
 *
 * - A failure keeps its kind (`failureKind`): a missing function, a busy or
 *   timed-out server, no connection, a refusal, an abort. Callers decide on the
 *   kind, never on "it failed".
 * - After a busy server or a lost connection, the same read waits before it
 *   is asked again: 2 s doubling to 30 s, each somewhere in its upper half, so
 *   members who failed together do not all come back together. The wait is
 *   per read (`key`), never a queue: each caller waits on its own, aborting
 *   ends its wait at once, and nothing waits more than MAX_WAIT_MS.
 * - Reads only. Nothing here repeats a request on its own, and writes (a
 *   post, a reply, a vote) never go through it: a write that failed is shown
 *   as failed and left to the member to send again.
 * - Nothing is kept but counts and times, per key in this tab's memory; no
 *   rows, no member ids.
 */

import { type Failure, NO_ANSWER_FAILURE } from '@/lib/describe-error';
import { onForgetSharedReads } from '@/lib/shared-reads';
import { backgroundRead, cancelBackgroundReads } from './background-reads';

export type FailureKind =
  /** The caller gave up (a screen closed, another choice made). */
  | 'aborted'
  /** The function or table is not there: an older or newer database. */
  | 'missing'
  /** The server answered too slowly or said it was busy. */
  | 'busy'
  /** No answer at all: offline, or the connection dropped. */
  | 'offline'
  /** Sent, and nothing came back in time (read-limit.ts). */
  | 'silent'
  /** The session or a policy refused it. */
  | 'refused'
  | 'other';

/** PostgREST and Postgres codes for "too much on right now". */
const BUSY_CODES = new Set([
  '57014', // statement timeout / cancelled
  '53300', // too many connections
  '53400', // configuration limit exceeded
  '55P03', // lock not available
  '40001', // serialization failure
  '40P01', // deadlock
  'PGRST000', // could not connect to the database
  'PGRST001', // database connection error
  'PGRST002', // schema cache not ready
  'PGRST003', // timed out waiting for a pool connection
]);
const MISSING_CODES = new Set(['PGRST202', 'PGRST205', '42883', '42P01']);
const REFUSED_CODES = new Set(['42501', 'PGRST301', 'PGRST302', 'PGRST303']);
const OFFLINE =
  /Failed to fetch|NetworkError|Load failed|network request failed|ERR_INTERNET_DISCONNECTED/i;
const ABORTED = /^AbortError\b|user aborted a request|signal is aborted/i;

/**
 * What kind of failure this was: a supabase-js error, something thrown, or an
 * HTTP status (index.html's early reads reject with one).
 */
export function failureKind(failure: unknown, signal?: AbortSignal): FailureKind {
  if (signal?.aborted) return 'aborted';
  if (typeof failure === 'number') return kindOfStatus(failure);
  if (!failure || typeof failure !== 'object') return 'other';
  const { code, message, name } = failure as Partial<Failure> & { status?: unknown };
  const status = (failure as { status?: unknown }).status;
  if (name === 'AbortError' || (message && ABORTED.test(message))) return 'aborted';
  const text = typeof code === 'string' ? code : '';
  if (MISSING_CODES.has(text)) return 'missing';
  if (BUSY_CODES.has(text)) return 'busy';
  if (REFUSED_CODES.has(text)) return 'refused';
  if (typeof status === 'number' && status > 0) return kindOfStatus(status);
  // supabase-js turns a dropped connection into an error with no code.
  if (message && OFFLINE.test(message)) return 'offline';
  if (message?.includes(NO_ANSWER_FAILURE)) return 'silent';
  return 'other';
}

function kindOfStatus(status: number): FailureKind {
  if (status === 0) return 'offline';
  if (status === 429 || status === 408 || status >= 500) return 'busy';
  if (status === 401 || status === 403) return 'refused';
  if (status === 404) return 'missing';
  return 'other';
}

/** Whether waiting before asking again is called for. */
export function backsOff(kind: FailureKind): boolean {
  return kind === 'busy' || kind === 'offline' || kind === 'silent';
}

/** The most any read waits, however many failures came before it. */
export const MAX_WAIT_MS = 30_000;

/**
 * How long to wait after the `failures`th failure in a row: 2 s doubling to
 * MAX_WAIT_MS, each somewhere in its upper half.
 */
export function pacedDelay(failures: number, random: () => number = Math.random): number {
  const ceiling = Math.min(MAX_WAIT_MS, 2_000 * 2 ** Math.max(0, failures - 1));
  return Math.round(ceiling / 2 + (random() * ceiling) / 2);
}

interface Pace {
  failures: number;
  notBefore: number;
}

const paces = new Map<string, Pace>();

/** How long `key` should still wait, in ms; 0 when it may go now. */
export function waitLeft(key: string, now: number = Date.now()): number {
  const pace = paces.get(key);
  return pace ? Math.max(0, Math.min(MAX_WAIT_MS, pace.notBefore - now)) : 0;
}

/**
 * Resolves when `key` may be read: at once, or after the wait its last
 * failures earned. Resolves early, without reading, when `signal` aborts;
 * the caller checks `signal.aborted` as it would after any await.
 */
export function paced(key: string, signal: AbortSignal, minimum = 0): Promise<void> {
  const ms = Math.max(minimum, waitLeft(key));
  if (ms === 0 || signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

/**
 * Records how a read of `key` ended. A success clears its wait; a busy server
 * or a lost connection lengthens it; anything else leaves it as it was.
 */
export function notePace(key: string, outcome: 'ok' | FailureKind): void {
  if (outcome === 'ok') {
    paces.delete(key);
    return;
  }
  if (!backsOff(outcome)) return;
  // Concurrent siblings that failed together count as one outage.
  if (waitLeft(key) > 0) return;
  const failures = (paces.get(key)?.failures ?? 0) + 1;
  paces.set(key, { failures, notBefore: Date.now() + pacedDelay(failures) });
}

let generation = 0;
/** Discard waits when the signed-in session changes. */
export function forgetPaces(): void {
  generation++;
  cancelBackgroundReads();
  paces.clear();
}

/** A sentence a member can read for a read that failed this way. */
export function pacedMessage(kind: FailureKind, attempt: string): string {
  if (kind === 'busy') return `${attempt} The club is busy right now. Try again in a minute.`;
  if (kind === 'offline') return `${attempt} You are offline. Check your connection and try again.`;
  if (kind === 'silent') return `${attempt} ${NO_ANSWER_FAILURE}`;
  if (kind === 'refused') return `${attempt} Sign in again and try again.`;
  if (kind === 'missing') return `${attempt} The club is being updated. Try again in a minute.`;
  return `${attempt} Try again in a minute.`;
}

onForgetSharedReads(forgetPaces);

// RPCs use POST even for reads. Opt in only known reads. A quiet write like
// marking a message read, token refresh or a send must always go straight out.
// Home already paces each filter separately, including the early HTML request.
const pacedRpcs = new Set([
  'chat_my_threads',
  'chat_thread_details',
  'chat_post_view_counts',
  'chat_post_scores',
  'chat_topic_opening_posts',
  'chat_topics_for',
  'chat_shared_posts',
  'chat_unread_count',
  'my_badge_counts',
  'home_topics_ranked',
  'home_topics_shown',
  'search_my_messages',
  'wheelie_board',
  'wheelie_board_organizations',
  'wheelie_hall',
  'wheelie_leaderboard',
  'visible_events',
  'events_within_miles',
  'event_view_stats',
  'member_organizations',
  'organization_people',
  'organization_member_list',
  'admin_app_speed',
  'admin_request_counts',
]);

/** Pace only REST reads which have recently failed. No automatic retries,
 * or cached payloads. Only secondary reads share a concurrency limit. */
export function paceReads(next: typeof fetch): typeof fetch {
  return async (input, init) => {
    const req = typeof input === 'string' || input instanceof URL ? undefined : input;
    const method = (init?.method ?? req?.method ?? 'GET').toUpperCase();
    const path =
      (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).split(
        '?',
        1,
      )[0] ?? '';
    const match = /\/rest\/v1\/(rpc\/)?([a-zA-Z0-9_]+)$/.exec(path);
    const name = match?.[2];
    if (!name || (match[1] ? !pacedRpcs.has(name) : method !== 'GET' && method !== 'HEAD'))
      return next(input, init);
    const key = (match[1] ? 'rpc:' : 'table:') + name;
    const start = generation;
    const signal = init?.signal ?? req?.signal;
    if (waitLeft(key) > 0) {
      await paced(key, signal ?? new AbortController().signal);
      if (signal?.aborted || start !== generation)
        throw new DOMException('Read cancelled', 'AbortError');
    }
    try {
      const response = await backgroundRead(
        match[1] ? name : '',
        signal ?? undefined,
        (bounded) => {
          if (start !== generation || signal?.aborted)
            throw new DOMException('Read cancelled', 'AbortError');
          return next(input, bounded ? { ...init, signal: bounded } : init);
        },
      );
      if (start === generation && !signal?.aborted) {
        notePace(key, response.ok ? 'ok' : failureKind(response.status));
      }
      return response;
    } catch (error) {
      if (start === generation) notePace(key, failureKind(error, signal));
      throw error;
    }
  };
}
