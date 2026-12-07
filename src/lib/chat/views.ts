import { useEffect, useRef, useState } from 'react';
import { useAccount } from '@/lib/account';
import { useKeptRead } from '@/lib/kept-reads';
import { onReturnSettled, returnPending } from '@/lib/page-return';
import { getSupabase } from '@/lib/supabase';

const CHANGED = 'club-post-views-changed';

/** Refresh after the read-through write lands, so this visit is counted too. */
export function announcePostViewsChanged() {
  window.dispatchEvent(new Event(CHANGED));
}

const bumpListeners = new Set<(ids: readonly string[]) => void>();

/**
 * Locally bump view counts by +1 for posts the server just confirmed as new
 * views, without refetching `chat_post_view_counts` for every card.
 */
export function bumpPostViews(postIds: readonly string[]): void {
  if (postIds.length === 0) return;
  for (const listener of bumpListeners) listener(postIds);
}

/** How long a topic waits for its visit to be counted before reading anyway. */
export const VISIT_WAIT_MS = 3000;

/**
 * Counts only: private reader identities never leave the database.
 * `afterVisit` (a topic): the first read waits for this visit's read-through
 * write, which says so (announcePostViewsChanged); a read before it is
 * replaced a moment later.
 */
function coversAll(
  initial: ReadonlyMap<string, number> | undefined,
  ids: readonly string[],
): initial is ReadonlyMap<string, number> {
  return Boolean(initial) && ids.length > 0 && ids.every((id) => initial?.has(id));
}

export function usePostViews(
  postIds: readonly string[],
  {
    afterVisit = false,
    initial,
  }: { afterVisit?: boolean; initial?: ReadonlyMap<string, number> | undefined } = {},
) {
  const account = useAccount();
  const memberId = account.status === 'member' ? account.userId : null;
  const key = [...new Set(postIds)].sort().join(',');
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    byPost: Map<string, number>;
    loading: boolean;
    source?: ReadonlyMap<string, number> | undefined;
  }>(() => {
    const ids = key ? key.split(',') : [];
    if (memberId && coversAll(initial, ids)) {
      return {
        byPost: new Map(ids.map((id) => [id, initial.get(id) ?? 0])),
        loading: false,
        source: initial,
      };
    }
    return {
      byPost: new Map<string, number>(),
      loading: true,
    };
  });
  // Read again for the same posts, the counts stay up until the new ones land.
  const shown = useRef<string | null>(null);
  const seeded = useRef<{
    initial: ReadonlyMap<string, number>;
    key: string;
    attempt: number;
  } | null>(null);
  const kept = useKeptRead();
  const [visited, setVisited] = useState(!afterVisit);
  // New posts on a return wait for its read mark, then read once.
  const waited = useRef(false);

  useEffect(() => {
    const onBump = (ids: readonly string[]) => {
      setState((current) => {
        let changed = false;
        const next = new Map(current.byPost);
        for (const id of ids) {
          if (!next.has(id)) continue;
          next.set(id, (next.get(id) ?? 0) + 1);
          changed = true;
        }
        return changed ? { ...current, byPost: next } : current;
      });
    };
    bumpListeners.add(onBump);
    return () => {
      bumpListeners.delete(onBump);
    };
  }, []);

  useEffect(
    () =>
      onReturnSettled(() => {
        if (!waited.current) return;
        waited.current = false;
        setAttempt((n) => n + 1);
      }),
    [],
  );

  useEffect(() => {
    if (visited) return;
    const timer = window.setTimeout(() => {
      setVisited(true);
    }, VISIT_WAIT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [visited]);

  useEffect(() => {
    const refresh = () => {
      setVisited(true);
      setAttempt((n) => n + 1);
    };
    window.addEventListener(CHANGED, refresh);
    return () => {
      window.removeEventListener(CHANGED, refresh);
    };
  }, []);

  useEffect(() => {
    if (attempt < 0) return;
    const controller = new AbortController();
    if (!memberId || !key) {
      shown.current = null;
      seeded.current = null;
      setState({ byPost: new Map(), loading: false });
      return;
    }
    const ids = key.split(',');
    // Home's feed already brought view counts for every opening post: seed
    // without calling chat_post_view_counts. An explicit announcePostViewsChanged
    // bumps `attempt` later and still refreshes from the server.
    if (coversAll(initial, ids)) {
      const sameSeed = seeded.current?.initial === initial && seeded.current.key === key;
      if (!sameSeed) {
        seeded.current = { initial, key, attempt };
        shown.current = key;
        setState({
          byPost: new Map(ids.map((id) => [id, initial.get(id) ?? 0])),
          loading: false,
          source: initial,
        });
        return;
      }
      if (seeded.current?.attempt === attempt) return;
    }
    const again = shown.current === key;
    if (!again) setState({ byPost: new Map(), loading: true });
    if (!visited) return;
    if (returnPending()) {
      waited.current = true;
      return;
    }
    // A kept tab shown again within the minute (lib/kept-reads.ts).
    const read = `${memberId}|${key}|${attempt}`;
    if (kept.fresh(read)) return;
    const landed = kept.start(read);
    async function load() {
      try {
        // Supabase caps returned rows at 1,000; long topics still need a
        // count on every delivered post, including the last reply.
        const requests = [];
        for (let offset = 0; offset < ids.length; offset += 500) {
          requests.push(
            getSupabase()
              .rpc('chat_post_view_counts', { post_ids: ids.slice(offset, offset + 500) })
              .abortSignal(controller.signal),
          );
        }
        const results = (await Promise.all(requests)) as {
          data: { post_id: string; view_count: number | string }[] | null;
          error: unknown;
        }[];
        if (controller.signal.aborted) return;
        const rows = results.flatMap(({ data, error }) => (error ? [] : (data ?? [])));
        shown.current = key;
        setState({
          byPost: new Map(rows.map((row) => [row.post_id, Number(row.view_count)])),
          loading: false,
        });
        landed();
      } catch {
        if (!controller.signal.aborted && !again) setState({ byPost: new Map(), loading: false });
      }
    }
    void load();
    return () => {
      controller.abort();
    };
  }, [memberId, key, attempt, visited, kept, initial]);

  const currentIds = key ? key.split(',') : [];
  if (memberId && coversAll(initial, currentIds) && state.source !== initial) {
    return {
      byPost: new Map(currentIds.map((id) => [id, initial.get(id) ?? 0])),
      loading: false,
    };
  }
  return { byPost: state.byPost, loading: state.loading };
}
