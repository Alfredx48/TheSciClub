/**
 * How long a read may go without any answer (2026-12-24). A connection that
 * dies without a word (changing networks, a lift) leaves its requests open:
 * the screen said Loading… for good, also when its tab was tapped again.
 *
 * Reads only. A write, a sign-in or an upload may have arrived although its
 * answer did not, so it is never called off here. The time ends as the answer
 * starts, so a slow download is never cut off, and only time with the app on
 * screen counts: a phone may stop the app, and its timers, for minutes.
 */

import { NO_ANSWER_FAILURE } from '@/lib/describe-error';
import { isWrite } from '@/lib/kept-reads';

export const READ_WAIT_MS = 20_000;

/** A timer this late means the device slept meanwhile: the wait starts again. */
const SLEPT_MS = 5_000;

/** Runs `run` after `ms` in a row with the app on screen. Returns how to stop. */
export function afterOnScreen(ms: number, run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', start);
  };
  function start() {
    clearTimeout(timer);
    if (document.visibilityState === 'hidden') return;
    const due = Date.now() + ms;
    timer = setTimeout(() => {
      if (Date.now() - due > SLEPT_MS) {
        start();
        return;
      }
      stop();
      run();
    }, ms);
  }
  document.addEventListener('visibilitychange', start);
  start();
  return stop;
}

/** Quiet to the tabs (kept-reads.ts), but they change something all the same. */
const QUIET_WRITES =
  /\/rpc\/(note_|record_|log_|issue_|share_link_|chat_mark_|chat_send_|chat_viewing|chat_watch_|chat_unwatch_|home_topics_shown|my_variant|invite_details_for_token)/;

function mayEnd(method: string, url: string): boolean {
  return (
    /\/rest\/v1\/|\/storage\/v1\/object\/sign\//.test(url) &&
    !isWrite(method, url) &&
    !QUIET_WRITES.test(url)
  );
}

/** Wraps a fetch: a read with no answer at all by READ_WAIT_MS fails, and may be asked again. */
export function limitReads(next: typeof fetch): typeof fetch {
  return async (input, init) => {
    const request = typeof input === 'string' || input instanceof URL ? undefined : input;
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!mayEnd(init?.method ?? request?.method ?? 'GET', url)) return next(input, init);
    // Joined by hand: older iPhones have no AbortSignal.any, nor a reason to abort with.
    const controller = new AbortController();
    const caller = init?.signal ?? request?.signal;
    const giveUp = () => {
      controller.abort(caller?.reason);
    };
    if (caller?.aborted) giveUp();
    // Left on after the answer starts: the caller may still stop the download.
    caller?.addEventListener('abort', giveUp, { once: true });
    let silent = false as boolean;
    const stop = afterOnScreen(READ_WAIT_MS, () => {
      silent = true;
      controller.abort();
    });
    try {
      return await next(input, { ...init, signal: controller.signal });
    } catch (error) {
      caller?.removeEventListener('abort', giveUp);
      throw silent && !caller?.aborted ? new Error(NO_ANSWER_FAILURE) : error;
    } finally {
      stop();
    }
  };
}
