import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAccount } from '@/lib/account';
import type { ChatEdit } from '@/lib/chat/types';
import { describeError, describeThrown, type Failure } from '@/lib/describe-error';
import { ID_BATCH, readInBatches } from '@/lib/read-pages';
import { getSupabase } from '@/lib/supabase';

/**
 * Every earlier version of an edited post, for anybody who can read the post
 * (20261029240000), and of a conversation's message, for an administrator.
 * A member's messages are not asked for: that read would come back empty.
 *
 * One read for every id the screen has, keyed so that a second render with
 * the same ids does not ask again. `reload` is for the moment an
 * administrator's own edit lands, and for the topic page's realtime refetch;
 * an edit by somebody else arrives on the wire as an update to the post,
 * and the page reloads both.
 */
export interface EditsState {
  /** Earlier versions by post id, oldest first. */
  byPost: Map<string, ChatEdit[]>;
  /** Earlier versions by message id, oldest first. */
  byMessage: Map<string, ChatEdit[]>;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

export interface EditRow {
  id: string;
  post_id: string | null;
  message_id: string | null;
  body: string;
  attachments: string[] | null;
  edited_by: string | null;
  replaced_at: string;
  /** Absent from a database before 20261205100000. */
  title?: string | null;
}

export const EDIT_COLUMNS =
  'id, post_id, message_id, body, attachments, edited_by, replaced_at, title';

export function toEdit(row: EditRow): ChatEdit {
  return {
    id: row.id,
    postId: row.post_id,
    messageId: row.message_id,
    body: row.body,
    attachments: row.attachments ?? [],
    editedBy: row.edited_by,
    replacedAt: row.replaced_at,
    title: row.title ?? null,
  };
}

/** The rows grouped by the id they belong to, in the order they were read. */
export function groupEdits(edits: readonly ChatEdit[]): {
  byPost: Map<string, ChatEdit[]>;
  byMessage: Map<string, ChatEdit[]>;
} {
  const byPost = new Map<string, ChatEdit[]>();
  const byMessage = new Map<string, ChatEdit[]>();
  for (const edit of edits) {
    const into = edit.postId ? byPost : byMessage;
    const id = edit.postId ?? edit.messageId;
    if (!id) continue;
    const list = into.get(id);
    if (list) list.push(edit);
    else into.set(id, [edit]);
  }
  return { byPost, byMessage };
}

const EMPTY = { byPost: new Map<string, ChatEdit[]>(), byMessage: new Map<string, ChatEdit[]>() };

export function useEdits(
  postIds: readonly string[],
  messageIds: readonly string[],
  /**
   * Earlier versions the screen's own read brought, by post (a topic's posts
   * embed theirs). When it covers every post asked about and no message is,
   * nothing is read here, and a new map (the screen read again) is taken as is.
   */
  known?: ReadonlyMap<string, readonly ChatEdit[]>,
): EditsState {
  const account = useAccount();
  const isAdmin = account.status === 'member' && account.isAdmin;
  // The ids as one string, so the effect re-runs when the set changes and
  // not when the caller builds a new array with the same ids in it.
  const postKey = [...postIds].sort().join(',');
  const messageKey = isAdmin ? [...messageIds].sort().join(',') : '';

  const [grouped, setGrouped] = useState(EMPTY);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bumped by reload, so the effect runs again for the same ids.
  const [attempt, setAttempt] = useState(0);

  // Brought with the screen's own read: nothing to wait for. A later read of
  // the screen is a new map, so a save or a live edit shows without asking here.
  const fromKnown = useMemo(() => {
    if (!known || messageKey !== '') return null;
    const posts = postKey === '' ? [] : postKey.split(',');
    if (!posts.every((id) => known.has(id))) return null;
    const byPost = new Map<string, ChatEdit[]>();
    for (const id of posts) {
      const list = known.get(id);
      if (list && list.length > 0) byPost.set(id, [...list]);
    }
    return byPost;
  }, [known, postKey, messageKey]);
  const covered = fromKnown !== null;

  useEffect(() => {
    // Read, not only depended on: biome counts an unread dependency as a
    // spare one, and a re-run for the same ids is the whole point of it.
    if (attempt < 0 || covered) return;
    if (account.status !== 'member' || (postKey === '' && messageKey === '')) {
      setGrouped(EMPTY);
      setLoading(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    const posts = postKey === '' ? [] : postKey.split(',');
    const messages = messageKey === '' ? [] : messageKey.split(',');
    setLoading(true);

    function settle(data: EditRow[] | null, failure: Failure | null) {
      if (controller.signal.aborted) return;
      if (failure) {
        setGrouped(EMPTY);
        setError(describeError(failure, 'Could not load the earlier versions.'));
        setLoading(false);
        return;
      }
      setGrouped(groupEdits((data ?? []).map(toEdit)));
      setError(null);
      setLoading(false);
    }

    async function load() {
      try {
        // A hundred ids a read, side by side, so no URL carries a whole long
        // conversation; then one list in the order a single read gave.
        const read = (column: 'post_id' | 'message_id') => (batch: string[]) =>
          getSupabase()
            .from('chat_edits')
            .select(EDIT_COLUMNS)
            .in(column, batch)
            .order('replaced_at')
            .abortSignal(controller.signal) as unknown as PromiseLike<{
            data: EditRow[] | null;
            error: Failure | null;
          }>;
        // The usual screen has far fewer: one read, as before.
        if (posts.length + messages.length <= ID_BATCH) {
          let query = getSupabase().from('chat_edits').select(EDIT_COLUMNS);
          // PostgREST's `in` takes a parenthesised list; `or` joins two of them.
          if (posts.length > 0 && messages.length > 0) {
            query = query.or(
              `post_id.in.(${posts.join(',')}),message_id.in.(${messages.join(',')})`,
            );
          } else if (posts.length > 0) {
            query = query.in('post_id', posts);
          } else {
            query = query.in('message_id', messages);
          }
          const single = (await query.order('replaced_at').abortSignal(controller.signal)) as {
            data: EditRow[] | null;
            error: Failure | null;
          };
          settle(single.data, single.error);
          return;
        }
        const [ofPosts, ofMessages] = await Promise.all([
          readInBatches<EditRow>(posts, read('post_id')),
          readInBatches<EditRow>(messages, read('message_id')),
        ]);
        const failure = ofPosts.error ?? ofMessages.error;
        settle(
          failure
            ? null
            : [...(ofPosts.data ?? []), ...(ofMessages.data ?? [])].sort((a, b) =>
                a.replaced_at.localeCompare(b.replaced_at),
              ),
          failure,
        );
      } catch (e) {
        if (controller.signal.aborted) return;
        setGrouped(EMPTY);
        setError(describeThrown(e, 'Could not load the earlier versions.'));
        setLoading(false);
      }
    }

    void load();
    return () => {
      controller.abort();
    };
  }, [account.status, postKey, messageKey, attempt, covered]);

  const reload = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  if (fromKnown) {
    return { byPost: fromKnown, byMessage: EMPTY.byMessage, loading: false, error: null, reload };
  }
  return { byPost: grouped.byPost, byMessage: grouped.byMessage, loading, error, reload };
}
