import { useEffect, useState } from 'react';
import { useAccount } from '@/lib/account';
import type { LikeRow, ScoreRow } from '@/lib/chat/likes';
import type { ReactionRow } from '@/lib/chat/reactions';
import { useKeptRead } from '@/lib/kept-reads';
import { getSupabase } from '@/lib/supabase';

export interface HomePostViewRow {
  post_id: string;
  view_count: number | string;
}

export interface HomePostMeta {
  /** Sorted comma-joined post ids this batch covers. */
  key: string;
  likes: readonly LikeRow[];
  scores: readonly ScoreRow[];
  reactions: readonly ReactionRow[];
  views: readonly HomePostViewRow[];
}

export interface HomePostMetaState {
  status: 'idle' | 'pending' | 'ready' | 'fallback';
  data: HomePostMeta | null;
}

interface HomePostMetaPayload {
  likes?: LikeRow[];
  scores?: ScoreRow[];
  reactions?: ReactionRow[];
  views?: HomePostViewRow[];
}

/**
 * Reads Home's opening-post metadata (likes, scores, reactions, views) in one
 * RPC (`chat_post_home_meta`, 20261204190000) instead of four separate calls.
 * Falls back cleanly on databases that predate the RPC so the three hooks run
 * their own reads unchanged.
 */
export function useHomePostMeta(postIds: readonly string[]): HomePostMetaState {
  const account = useAccount();
  const memberId = account.status === 'member' ? account.userId : null;
  const key = [...new Set(postIds)].sort().join(',');
  const kept = useKeptRead();
  const [state, setState] = useState<HomePostMetaState>(() => ({
    status: memberId && key ? 'pending' : 'idle',
    data: null,
  }));

  useEffect(() => {
    if (!memberId || !key) {
      setState({ status: 'idle', data: null });
      return;
    }
    const read = `${memberId}|${key}`;
    if (kept.fresh(read)) return;
    const landed = kept.start(read);
    const controller = new AbortController();
    setState((current) =>
      current.data?.key === key ? current : { status: 'pending', data: null },
    );

    async function load() {
      try {
        const { data, error } = (await getSupabase()
          .rpc('chat_post_home_meta', { post_ids: key.split(',') })
          .abortSignal(controller.signal)) as {
          data: HomePostMetaPayload | null;
          error: { code?: string; message?: string } | null;
        };
        if (controller.signal.aborted) return;
        if (error || !data || typeof data !== 'object') {
          setState({ status: 'fallback', data: null });
          return;
        }
        setState({
          status: 'ready',
          data: {
            key,
            likes: Array.isArray(data.likes) ? data.likes : [],
            scores: Array.isArray(data.scores) ? data.scores : [],
            reactions: Array.isArray(data.reactions) ? data.reactions : [],
            views: Array.isArray(data.views) ? data.views : [],
          },
        });
        landed();
      } catch {
        if (!controller.signal.aborted) setState({ status: 'fallback', data: null });
      }
    }

    void load();
    return () => {
      controller.abort();
    };
  }, [memberId, key, kept]);

  return state;
}
