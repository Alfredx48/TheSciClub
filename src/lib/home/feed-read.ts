import type { HomeView } from '@/lib/home/types';
import { type FailureKind, failureKind, notePace, paced } from '@/lib/read-pacing';
import { getSupabase } from '@/lib/supabase';

/**
 * Home's cards; 'missing' when home_feed is not there (only that warrants the
 * legacy multi-request path); or how the read failed, so a timeout cannot
 * start a second expensive ranking and the member is told what happened.
 */
export type FeedRead = unknown[] | 'missing' | FeedFailed;
export type InitialFeed = FeedRead | { preview: unknown[] };
export interface FeedFailed {
  failed: FailureKind;
}

export const HOME_TOPIC_LIMIT = 40;

/** The key a view's reads are paced under (lib/read-pacing.ts). */
export function homeFeedKey(view: HomeView): string {
  return `rpc:home_feed:${view.show}:${view.sort}`;
}

export function feedFailed(read: FeedRead | null | undefined): read is FeedFailed {
  return typeof read === 'object' && read !== null && !Array.isArray(read);
}

/**
 * Reads Home's cards under the current session and its row policies. Waits
 * first if this view's last reads found the server busy (lib/read-pacing.ts);
 * never repeats a read on its own.
 */
export async function readHomeFeed(
  view: HomeView,
  signal: AbortSignal,
  accessToken?: string,
  minimumDelay = 0,
): Promise<FeedRead> {
  const key = homeFeedKey(view);
  await paced(key, signal, minimumDelay);
  const cancelled = () => signal.aborted;
  if (cancelled()) return { failed: 'aborted' };
  try {
    const request = getSupabase()
      .rpc('home_feed', { p_show: view.show, p_sort: view.sort, max_rows: HOME_TOPIC_LIMIT })
      .abortSignal(signal);
    if (accessToken) request.setHeader('Authorization', `Bearer ${accessToken}`);
    const { data, error, status } = (await request) as {
      data: unknown;
      error: { code?: string; message: string } | null;
      status?: number;
    };
    if (cancelled()) return { failed: 'aborted' };
    if (error) {
      const kind = failureKind({ ...error, status }, signal);
      notePace(key, kind);
      return kind === 'missing' && error.code === 'PGRST202' ? 'missing' : { failed: kind };
    }
    if (!Array.isArray(data)) return { failed: 'other' };
    notePace(key, 'ok');
    return data as unknown[];
  } catch (thrown) {
    const kind = failureKind(thrown, signal);
    notePace(key, kind);
    return { failed: kind };
  }
}
