/**
 * The door check and Home's feed, asked for by index.html while the app's
 * script downloads (the owner, 2026-11-21: opening on Home on a slow phone
 * waited a second for the script before asking for either). Taken once, by
 * the account (src/lib/account.tsx), and only for the member whose session
 * started them; a refused session can retry with a refreshed token.
 */

import { NO_ANSWER_FAILURE } from '@/lib/describe-error';
import { type FeedFailed, homeFeedKey } from '@/lib/home/feed-read';
import { DEFAULT_HOME_VIEW } from '@/lib/home/types';
import { afterOnScreen, READ_WAIT_MS } from '@/lib/read-limit';
import { backsOff, failureKind, notePace } from '@/lib/read-pacing';

interface EarlyStart {
  generation?: string;
  user: string;
  at: number;
  member: Promise<unknown>;
  feed?: Promise<unknown> | null;
}

declare global {
  interface Window {
    __clubEarly?: EarlyStart | undefined;
  }
}

/** Too old to stand for this opening: the page has been open a while. */
const STALE_MS = 30_000;

export interface EarlyReads {
  generation?: string | undefined;
  /** When index.html started these reads. */
  at: number;
  /** The member's own row (every OWN_ROW_COLUMNS field), or null: none. */
  member: Promise<Record<string, unknown> | null>;
  /**
   * home_feed's rows for the default view; null to read again with the
   * current session (refused, or never started); or how it failed, not to be
   * read again at once (lib/read-pacing.ts).
   */
  feed: Promise<unknown[] | FeedFailed | null>;
}

/** `read`, or a failure once it has gone READ_WAIT_MS without an answer. */
function answered(read: Promise<unknown>, at: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const stop = afterOnScreen(Math.max(0, at + READ_WAIT_MS - Date.now()), () => {
      reject(new Error(NO_ANSWER_FAILURE));
    });
    read.then(resolve, reject).finally(stop);
  });
}

/** The early reads for `userId`, once; undefined when none were started for them. */
export function takeEarlyStart(userId: string): EarlyReads | undefined {
  if (typeof window === 'undefined') return undefined;
  const early = window.__clubEarly;
  window.__clubEarly = undefined;
  if (early?.user !== userId || Date.now() - early.at > STALE_MS) return undefined;
  return {
    at: early.at,
    generation: early.generation,
    // The filter asks for one row: an empty list is no row, a member yet to join.
    member: answered(early.member, early.at).then((rows) => {
      if (!Array.isArray(rows)) throw new Error('Unexpected answer.');
      return (rows[0] as Record<string, unknown> | undefined) ?? null;
    }),
    feed: early.feed
      ? answered(early.feed, early.at).then(
          (rows) => (Array.isArray(rows) ? rows : null),
          // index.html rejects with the HTTP status. Do not replay a request
          // against a busy server just because the main bundle finished loading.
          (status: unknown) => {
            const kind = failureKind(status);
            // No answer at all: asked once more, on what may be a new connection.
            if (kind === 'silent' || !backsOff(kind)) return null;
            notePace(homeFeedKey(DEFAULT_HOME_VIEW), kind);
            return { failed: kind };
          },
        )
      : Promise.resolve(null),
  };
}
