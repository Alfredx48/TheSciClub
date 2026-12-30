import { useCallback, useEffect, useRef, useState } from 'react';
import { useAccount } from '@/lib/account';
import { holdBadgesFor } from '@/lib/badges';
import { MAX_ATTACHMENTS, useForgetTakenOff } from '@/lib/chat/attachments';
import { AUTHOR_COLUMNS, type ChatAuthorRow, rememberChatAuthors } from '@/lib/chat/authors';
import { EDIT_COLUMNS, type EditRow, toEdit } from '@/lib/chat/edits';
import type { PostScore, Vote } from '@/lib/chat/likes';
import { toLinkPreview } from '@/lib/chat/link-preview';
import { liveByBroadcast } from '@/lib/chat/live-broadcast';
import { POST_MAX_WORDS } from '@/lib/chat/post-length';
import type { ReactionRow } from '@/lib/chat/reactions';
import { useRealtimeRows } from '@/lib/chat/realtime';
import { flushTopicRead, markTopicRead } from '@/lib/chat/topic-read-mark';
import type { ChatEdit, ChatPost, ChatTopic, RoomSort } from '@/lib/chat/types';
import { describeError, describeThrown, type Failure } from '@/lib/describe-error';
import { missingFunction } from '@/lib/device';
import { forgetHomeFeeds } from '@/lib/home/last-seen';
import { holdReturn } from '@/lib/page-return';
import { trackAction } from '@/lib/posthog';
import { readPages } from '@/lib/read-pages';
import { getSupabase } from '@/lib/supabase';
import { trialOutcome } from '@/lib/trial-outcome';
import { earnedForTopic, earnedWheelies, WHEELIE_POINTS } from '@/lib/wheelie-toast';

/**
 * Topics and posts: the forum half of Chat.
 *
 * ---------------------------------------------------------------------------
 * The topic list comes from a function, not a table
 * ---------------------------------------------------------------------------
 * `chat_topics_for(room)` is `security definer` and returns the view count and
 * the unread flag alongside each topic. Both are counted from
 * `chat_topic_reads`, which a member may only read their own rows of, so no
 * arrangement of client-side queries could produce them. It also does the
 * room-visibility check itself, which is why a closed room comes back as an
 * empty list rather than as an error.
 *
 * ---------------------------------------------------------------------------
 * Reading and writing are separate paths on purpose
 * ---------------------------------------------------------------------------
 * Posts are read straight from `chat_posts` and written straight to it; only
 * the things that touch somebody else's rows — the counts, marking read,
 * removing — go through a function. A removed post comes back with an empty
 * body because the database blanked the column, so there is no client-side
 * rule about what to show and no way for the text to arrive and be hidden.
 */

/**
 * What a supabase call hands back, named so that the rpc results can be cast
 * to it. `rpc()` is untyped without generated database types, and an untyped
 * result spreads `any` through every line that touches it — which is exactly
 * the kind of value the strict lint rules here exist to stop.
 */
interface Result<T> {
  data: T | null;
  error: Failure | null;
}

interface TopicRow {
  id: string;
  room_id: string;
  title: string;
  author_id: string | null;
  created_at: string;
  last_post_at: string;
  reply_count: number;
  view_count: number | string;
  unread: boolean;
  participant_ids: string[] | null;
  /** Returned by `chat_topic_for` since 20261207230000; absent before it and on list reads. */
  is_question?: boolean;
}

function toTopic(row: TopicRow): ChatTopic {
  return {
    id: row.id,
    roomId: row.room_id,
    title: row.title,
    authorId: row.author_id,
    createdAt: row.created_at,
    lastPostAt: row.last_post_at,
    replyCount: row.reply_count,
    // bigint: a string once it passes 2^53, a number before that.
    viewCount: Number(row.view_count),
    unread: row.unread,
    participantIds: row.participant_ids ?? [],
    ...(typeof row.is_question === 'boolean' ? { isQuestion: row.is_question } : {}),
  };
}

/** Exported with `toPost` for Home, which reads posts across topics. */
export interface PostRow {
  id: string;
  topic_id: string;
  author_id: string | null;
  body: string;
  attachments: string[] | null;
  created_at: string;
  removed_at: string | null;
  removed_by_admin: boolean;
  edited_at: string | null;
  reply_to: string | null;
  link_preview: unknown;
  anonymous?: boolean;
  by_asker?: boolean;
  organization_author_id?: string | null;
}

export const POST_COLUMNS =
  'id, topic_id, author_id, body, attachments, created_at, removed_at, removed_by_admin, edited_at, reply_to, link_preview, anonymous, by_asker, organization_author_id';

export function toPost(row: PostRow): ChatPost {
  return {
    id: row.id,
    topicId: row.topic_id,
    authorId: row.author_id,
    body: row.body,
    attachments: row.attachments ?? [],
    createdAt: row.created_at,
    removedAt: row.removed_at,
    removedByAdmin: row.removed_by_admin,
    editedAt: row.edited_at,
    replyTo: row.reply_to,
    linkPreview: toLinkPreview(row.link_preview),
    anonymous: row.anonymous === true,
    byAsker: row.by_asker === true,
    ...(row.organization_author_id ? { organizationAuthorId: row.organization_author_id } : {}),
  };
}

/**
 * The topic list in one of its three orders.
 *
 * Pure, so the sort bar is tested without a database. Every order falls back to
 * activity, because ties are the ordinary case in a club this size — a room
 * where nine topics have one reply each would otherwise shuffle itself on every
 * read, and a list that reorders while you look at it is a list you lose your
 * place in.
 */
export function sortTopics(topics: ChatTopic[], sort: RoomSort): ChatTopic[] {
  // Top is ranked by the database, so the list is already in its order.
  if (sort === 'top') return [...topics];
  const byActivity = (a: ChatTopic, b: ChatTopic) => b.lastPostAt.localeCompare(a.lastPostAt);
  return [...topics].sort((a, b) => {
    if (sort === 'replies' && a.replyCount !== b.replyCount) return b.replyCount - a.replyCount;
    if (sort === 'views' && a.viewCount !== b.viewCount) return b.viewCount - a.viewCount;
    return byActivity(a, b);
  });
}

/**
 * Where to open a topic: the first post the reader has not seen, or the top.
 *
 * Returns an index into `posts`, or 0 when everything is new or nothing is.
 * A reader arriving at a topic for the first time starts at the beginning —
 * "first unread" for somebody who has read none of it is the first post, which
 * is the top, and jumping them past the question would be absurd.
 */
export function firstUnreadIndex(posts: ChatPost[], lastReadAt: string | null): number {
  if (!lastReadAt) return 0;
  const index = posts.findIndex((post) => post.createdAt > lastReadAt);
  return index === -1 ? 0 : index;
}

/** A top-level post and the replies filed under it, each in time order. */
export interface PostThread {
  post: ChatPost;
  replies: PostThread[];
}

/** Earliest first, with the id to break a tie so two reads agree. */
function byPostTime(a: ChatPost, b: ChatPost): number {
  return a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
}

/** Each reply stays under the post it answers. Missing parents become roots.
 * Break malformed cycles rather than losing their posts or recursing forever. */
export function threadPosts(posts: readonly ChatPost[]): PostThread[] {
  const sorted = [...posts].sort(byPostTime);
  const nodes = new Map<string, PostThread>(sorted.map((post) => [post.id, { post, replies: [] }]));
  const parents = new Map<string, string>();
  const roots: PostThread[] = [];
  for (const post of sorted) {
    const node = nodes.get(post.id);
    if (!node) continue;
    const parent = post.replyTo ? nodes.get(post.replyTo) : undefined;
    let ancestor = parent?.post.id;
    const seen = new Set([post.id]);
    while (ancestor && !seen.has(ancestor)) {
      seen.add(ancestor);
      ancestor = parents.get(ancestor);
    }
    if (parent && !ancestor) {
      parents.set(post.id, parent.post.id);
      parent.replies.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}

/** Count all descendants, including those inside another reply's branch. */
export function replyCount(thread: PostThread): number {
  return thread.replies.reduce((count, reply) => count + 1 + replyCount(reply), 0);
}

/** The first root with unread words anywhere in its conversation. */
export function firstUnreadThread(
  threads: readonly PostThread[],
  lastReadAt: string | null,
): number {
  if (!lastReadAt) return 0;
  const unread = (thread: PostThread): boolean =>
    thread.post.createdAt > lastReadAt || thread.replies.some(unread);
  const index = threads.findIndex(unread);
  return index === -1 ? 0 : index;
}

/** Topics a room shows at first, and adds with each Show more. */
export const TOPIC_PAGE = 40;
/** The most chat_topics_page returns in one call. */
const MAX_TOPIC_PAGE = 200;

/** Where the next page starts: the last row's time, exactly as sent, and id. */
export interface TopicCursor {
  at: string;
  id: string;
}

/**
 * The first `want` topics, newest activity first, a page at a time, plus
 * whether there are more. Asks for one extra row to know.
 */
export async function readTopicPages(
  page: (size: number, before: TopicCursor | null) => PromiseLike<Result<TopicRow[]>>,
  want: number,
): Promise<{ rows: TopicRow[]; more: boolean; error: Failure | null }> {
  const rows: TopicRow[] = [];
  let before: TopicCursor | null = null;
  while (rows.length <= want) {
    const size = Math.min(MAX_TOPIC_PAGE, want + 1 - rows.length);
    const result = await page(size, before);
    if (result.error) return { rows: [], more: false, error: result.error };
    const batch = result.data ?? [];
    rows.push(...batch);
    const last = batch.at(-1);
    if (batch.length < size || !last) break;
    before = { at: last.last_post_at, id: last.id };
  }
  return { rows: rows.slice(0, want), more: rows.length > want, error: null };
}

/**
 * The first `want` topics best first (chat_topics_ranked, 20261118180000), a page at a time by
 * how many are already read, plus whether there are more.
 */
export async function readRankedPages(
  page: (size: number, skip: number) => PromiseLike<Result<TopicRow[]>>,
  want: number,
): Promise<{ rows: TopicRow[]; more: boolean; error: Failure | null }> {
  const rows: TopicRow[] = [];
  while (rows.length <= want) {
    const size = Math.min(MAX_TOPIC_PAGE, want + 1 - rows.length);
    const result = await page(size, rows.length);
    if (result.error) return { rows: [], more: false, error: result.error };
    const batch = result.data ?? [];
    rows.push(...batch);
    if (batch.length < size) break;
  }
  return { rows: rows.slice(0, want), more: rows.length > want, error: null };
}

export interface RoomTopicsState {
  topics: ChatTopic[];
  loading: boolean;
  error: string | null;
  reload: () => void;
  /**
   * Checks the room's topic list once after the opening read lands, updating it
   * and returning true only if something arrived or changed in the gap.
   */
  catchUp: () => Promise<boolean>;
  /** More topics than are shown. */
  hasMore: boolean;
  /** Reading the next page. */
  loadingMore: boolean;
  showMore: () => void;
}

/** `ranked`: best first (the Top sort), else newest activity first. */
export function useRoomTopics(roomId: string | undefined, ranked = false): RoomTopicsState {
  const [topics, setTopics] = useState<ChatTopic[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  const catchUpFlight = useRef<AbortController | null>(null);
  const shown = useRef<ChatTopic[]>([]);
  const running = useRef<Promise<void>>(Promise.resolve());
  const generation = useRef(0);
  // How many the list holds; a reload reads that many again.
  const want = useRef(TOPIC_PAGE);

  const fetchList = useCallback(
    async (
      signal: AbortSignal,
    ): Promise<{ rows: TopicRow[]; more: boolean; error: Failure | null }> => {
      if (!roomId) return { rows: [], more: false, error: null };
      const supabase = getSupabase();
      let read = ranked
        ? await readRankedPages(
            (size, skip) =>
              supabase
                .rpc('chat_topics_ranked', { room: roomId, max_rows: size, skip })
                .abortSignal(signal) as PromiseLike<Result<TopicRow[]>>,
            want.current,
          )
        : null;
      // A database before 20261118180000: newest activity first, as before.
      if (!read || missingFunction(read.error))
        read = await readTopicPages(
          (size, before) =>
            supabase
              .rpc('chat_topics_page', {
                room: roomId,
                max_rows: size,
                before_at: before?.at ?? null,
                before_id: before?.id ?? null,
              })
              .abortSignal(signal) as PromiseLike<Result<TopicRow[]>>,
          want.current,
        );
      // A database before 20261104212000: the whole list, as before.
      if (missingFunction(read.error)) {
        const all = (await supabase
          .rpc('chat_topics_for', { room: roomId })
          .abortSignal(signal)) as Result<TopicRow[]>;
        read = { rows: all.data ?? [], more: false, error: all.error };
      }
      return read;
    },
    [roomId, ranked],
  );

  const load = useCallback(async () => {
    if (!roomId) {
      shown.current = [];
      setTopics([]);
      setLoading(false);
      return;
    }
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    const aborted = () => controller.signal.aborted;

    try {
      const read = await fetchList(controller.signal);
      if (aborted()) return;
      setLoadingMore(false);
      if (read.error) {
        shown.current = [];
        setTopics([]);
        setHasMore(false);
        setError(describeError(read.error, 'Could not load the posts.'));
        setLoading(false);
        return;
      }
      const next = read.rows.map(toTopic);
      shown.current = next;
      setTopics(next);
      setHasMore(read.more);
      setError(null);
      setLoading(false);
    } catch (e) {
      if (aborted()) return;
      shown.current = [];
      setTopics([]);
      setHasMore(false);
      setLoadingMore(false);
      setError(describeThrown(e, 'Could not load the posts.'));
      setLoading(false);
    }
  }, [roomId, fetchList]);

  useEffect(() => {
    want.current = TOPIC_PAGE;
    generation.current += 1;
    running.current = load();
    return () => {
      generation.current += 1;
      inFlight.current?.abort();
      catchUpFlight.current?.abort();
    };
  }, [load]);

  const reload = useCallback(() => {
    running.current = load();
  }, [load]);

  // The room's opening read was a moment before Realtime connected: read the
  // topic list alone to cover that gap, and tell the caller to re-read stats,
  // opening posts and likes only when something changed (like useTopicPosts).
  const catchUp = useCallback(async (): Promise<boolean> => {
    const mine = generation.current;
    await running.current;
    if (!roomId || mine !== generation.current) return false;
    catchUpFlight.current?.abort();
    const controller = new AbortController();
    catchUpFlight.current = controller;
    try {
      const read = await fetchList(controller.signal);
      if (controller.signal.aborted || mine !== generation.current) return false;
      if (read.error) {
        running.current = load();
        await running.current;
        return true;
      }
      const next = read.rows.map(toTopic);
      if (JSON.stringify(next) === JSON.stringify(shown.current)) return false;
      shown.current = next;
      setTopics(next);
      setHasMore(read.more);
      setError(null);
      return true;
    } catch {
      if (controller.signal.aborted || mine !== generation.current) return false;
      running.current = load();
      await running.current;
      return true;
    }
  }, [roomId, fetchList, load]);

  const showMore = useCallback(() => {
    want.current += TOPIC_PAGE;
    setLoadingMore(true);
    running.current = load();
  }, [load]);

  return { topics, loading, error, reload, catchUp, hasMore, loadingMore, showMore };
}

/** One topic's row (20261104212000), or the room's list on an older database. */
async function readOneTopic(
  topicId: string,
  roomId: string,
  signal: AbortSignal,
): Promise<Result<TopicRow | null>> {
  const supabase = getSupabase();
  const one = (await supabase
    .rpc('chat_topic_for', { topic: topicId })
    .abortSignal(signal)) as Result<TopicRow[]>;
  if (!missingFunction(one.error)) return { data: one.data?.[0] ?? null, error: one.error };
  const all = (await supabase
    .rpc('chat_topics_for', { room: roomId })
    .abortSignal(signal)) as Result<TopicRow[]>;
  return { data: all.data?.find((row) => row.id === topicId) ?? null, error: all.error };
}

/** One post's numbers as chat_topic_open brings them (20261213100000). */
interface NumbersRow {
  score: number;
  my_vote: number;
  boost: number | null;
  /** Null once removed. */
  views: number | null;
  /** The reader is already among the views, or wrote it. */
  seen: boolean;
}

interface OpenTopicRow extends TopicRow {
  my_last_read_at: string | null;
  viewed_by_me: boolean | null;
  numbers: Record<string, NumbersRow> | null;
}

interface OpenTopic {
  row: TopicRow;
  /** The reader's last_read_at before this visit. */
  lastReadAt: string | null;
  /** Null: not known (a database before 20261204000000). */
  viewedByMe: boolean | null;
  /** Null: a database before 20261213100000, so the hooks read their own. */
  numbers: Record<string, NumbersRow> | null;
}

/**
 * The topic as its page opens it, in one call (chat_topic_open): its row, the
 * reader's last_read_at and whether they are a viewer, and every post's score,
 * vote and view count. Before 20261213100000, the three reads it replaced.
 */
async function readOpenTopic(
  topicId: string,
  roomId: string,
  memberId: string | null,
  signal: AbortSignal,
  /** False for a re-read, which wants only the row and the numbers. */
  full = true,
): Promise<Result<OpenTopic | null>> {
  const supabase = getSupabase();
  const open = (await supabase
    .rpc('chat_topic_open', { topic: topicId })
    .abortSignal(signal)) as Result<OpenTopicRow[]>;
  if (!missingFunction(open.error)) {
    const row = open.data?.[0];
    return {
      data: row
        ? {
            row,
            lastReadAt: row.my_last_read_at,
            viewedByMe: row.viewed_by_me,
            numbers: row.numbers,
          }
        : null,
      error: open.error,
    };
  }
  if (!full) {
    const one = await readOneTopic(topicId, roomId, signal);
    return {
      data: one.data ? { row: one.data, lastReadAt: null, viewedByMe: null, numbers: null } : null,
      error: one.error,
    };
  }
  const [topics, reads, seen] = (await Promise.all([
    readOneTopic(topicId, roomId, signal),
    memberId
      ? supabase
          .from('chat_topic_reads')
          .select('last_read_at')
          .eq('topic_id', topicId)
          .eq('member_id', memberId)
          // Before maybeSingle(), not after: that one returns a promise
          // rather than the builder, so the signal has nowhere to go.
          .abortSignal(signal)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    memberId
      ? supabase.rpc('chat_topic_viewed_by_me', { topic: topicId }).abortSignal(signal)
      : Promise.resolve({ data: null, error: null }),
  ])) as [Result<TopicRow | null>, Result<{ last_read_at: string }>, Result<boolean | null>];
  return {
    data: topics.data
      ? {
          row: topics.data,
          lastReadAt: reads.data?.last_read_at ?? null,
          viewedByMe: seen.error ? null : seen.data,
          numbers: null,
        }
      : null,
    error: topics.error,
  };
}

/**
 * A topic's posts with what hangs off each, in one read: its reactions, who
 * liked it, its earlier versions and who wrote it. RLS applies to each
 * embedded table as it does to a read of its own, so nothing comes that a
 * separate read would not; an anonymous post has no author to embed.
 */
export const POST_SELECT = `${POST_COLUMNS}, chat_post_reactions(target_id, member_id, emoji), chat_post_likes(member_id, liked_at), chat_edits(${EDIT_COLUMNS}), author:chat_authors!chat_posts_author_id_fkey(${AUTHOR_COLUMNS})`;

interface PostWithRow extends PostRow {
  chat_post_reactions?: ReactionRow[] | null;
  chat_post_likes?: { member_id: string; liked_at: string }[] | null;
  chat_edits?: EditRow[] | null;
  author?: ChatAuthorRow | null;
}

/** The authors the posts brought, for every screen that draws them, so none reads them. */
function rememberAuthors(rows: readonly PostWithRow[]): void {
  const authors = rows.flatMap((row) => (row.author ? [row.author] : []));
  if (authors.length > 0) rememberChatAuthors(authors);
}

/** What the posts' read brought for each post, for the hooks that would otherwise read it. */
export interface PostExtras {
  reactions: ReadonlyMap<string, readonly ReactionRow[]>;
  /** Who liked each post, first liker first. */
  likers: ReadonlyMap<string, readonly string[]>;
  /** Earlier versions, oldest first. */
  edits: ReadonlyMap<string, readonly ChatEdit[]>;
  /**
   * Each post's score, the reader's vote and an administrator's boost, from
   * chat_topic_open; null before 20261213100000 (usePostLikes reads them).
   */
  scores: ReadonlyMap<string, PostScore> | null;
  /**
   * Each post's view count with this visit in it (it marks the topic read
   * through its newest post, which counts the reader on every post they did
   * not write); null before 20261213100000 (usePostViews reads them).
   */
  views: ReadonlyMap<string, number> | null;
}

const NO_EXTRAS: PostExtras = {
  reactions: new Map(),
  likers: new Map(),
  edits: new Map(),
  scores: null,
  views: null,
};

/** The numbers chat_topic_open brought, over what was held. A new entry only where one moved. */
export function withNumbers(
  held: PostExtras | null,
  numbers: Record<string, NumbersRow> | null,
): PostExtras | null {
  if (!numbers) return held;
  const base = held ?? NO_EXTRAS;
  const scores = new Map(base.scores);
  const views = new Map(base.views);
  for (const [id, row] of Object.entries(numbers)) {
    const score: PostScore = {
      score: row.score,
      myVote: Math.sign(row.my_vote) as Vote,
      boost: row.boost,
    };
    // The same entry where nothing moved, so what is drawn for it stays (usePostLikes).
    const before = scores.get(id);
    const same =
      before?.score === score.score &&
      before.myVote === score.myVote &&
      before.boost === score.boost;
    if (!same) scores.set(id, score);
    if (row.views === null) views.delete(id);
    else views.set(id, row.views + (row.seen ? 0 : 1));
  }
  return { ...base, scores, views };
}

/**
 * The rows each post embedded, over what was held (null: start afresh). Null
 * when nothing was embedded, so the hooks read for themselves as before.
 */
export function withExtras(
  held: PostExtras | null,
  rows: readonly PostWithRow[],
): PostExtras | null {
  const reactions = new Map(held?.reactions);
  const likers = new Map(held?.likers);
  const edits = new Map(held?.edits);
  let brought = false;
  for (const row of rows) {
    if (Array.isArray(row.chat_post_reactions)) {
      reactions.set(row.id, row.chat_post_reactions);
      brought = true;
    }
    if (Array.isArray(row.chat_post_likes)) {
      likers.set(
        row.id,
        [...row.chat_post_likes]
          .sort(
            (a, b) =>
              a.liked_at.localeCompare(b.liked_at) || a.member_id.localeCompare(b.member_id),
          )
          .map((like) => like.member_id),
      );
      brought = true;
    }
    if (Array.isArray(row.chat_edits)) {
      edits.set(
        row.id,
        [...row.chat_edits].sort((a, b) => a.replaced_at.localeCompare(b.replaced_at)).map(toEdit),
      );
      brought = true;
    }
  }
  return brought ? { ...(held ?? NO_EXTRAS), reactions, likers, edits } : held;
}

/** The posts held, with these written over or added, in server order. */
export function upsertPosts(held: readonly ChatPost[], arrived: readonly ChatPost[]): ChatPost[] {
  const byId = new Map(held.map((post) => [post.id, post]));
  for (const post of arrived) byId.set(post.id, post);
  return [...byId.values()].sort(byPostTime);
}

/** A post id is letters, digits and hyphens: nothing that could open another filter. */
const POST_ID = /^[0-9a-z-]+$/i;

/** PostgREST's "strictly after this post", in server order. */
export function afterPost(post: Pick<ChatPost, 'createdAt' | 'id'>): string {
  const at = `"${post.createdAt}"`;
  return `created_at.gt.${at},and(created_at.eq.${at},id.gt.${post.id})`;
}

export interface TopicPostsState {
  /** The topic itself, or null while loading or when it cannot be read. */
  topic: ChatTopic | null;
  posts: ChatPost[];
  /**
   * Each post's reactions, likers and earlier versions, as the posts' read
   * brought them; null when it brought none (the hooks then read their own).
   */
  extras: PostExtras | null;
  /** The reader's own last_read_at, as it was *before* this visit marked it. */
  lastReadAt: string | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
  /** Reload, and know when it has landed. */
  refresh: () => Promise<void>;
  /**
   * Posts written after the newest one held, and the topic's row again if
   * any were: for the live connection's first moment and after a send. True
   * when some arrived.
   */
  catchUp: () => Promise<boolean>;
  /** A live change to one post: that post alone is read, with what hangs off it. */
  changed: (row: Record<string, unknown>, event?: 'INSERT' | 'UPDATE') => void;
  /**
   * The room the topic is in now, when the address names another: it was
   * moved (chat_move_topic) after the link was made. Null otherwise.
   */
  movedTo: string | null;
}

/**
 * One topic and its posts, kept as data for the open screen.
 *
 * Four reads at once, each a different question:
 *
 *  - `chat_topic_for(topic)`, for the title, the reply count and the view
 *    count. The view count only exists inside that function.
 *  - `chat_posts`, for the posts, with each post's reactions, likes and
 *    earlier versions embedded (POST_SELECT), which the screen hands to
 *    useReactions, usePostLikes and useEdits instead of each reading them.
 *  - the reader's own `chat_topic_reads` row, read *before* it is overwritten,
 *    so the screen knows where the reader had got to.
 *  - `chat_topic_viewed_by_me`, so the view count includes this visit.
 *
 * Then it marks the topic read. Marking is a function and sets the server's
 * clock, so nothing here sends a timestamp.
 *
 * After that, a live change reads only the post it names (changed), and the
 * first moment of the live connection and a send read only posts newer than
 * the newest held (catchUp). A reconnect or a return reads everything again.
 */
export function useTopicPosts(
  roomId: string | undefined,
  topicId: string | undefined,
): TopicPostsState {
  const account = useAccount();
  const memberId = account.status === 'member' ? account.userId : null;

  const [topic, setTopic] = useState<ChatTopic | null>(null);
  const [posts, setPosts] = useState<ChatPost[]>([]);
  const [extras, setExtras] = useState<PostExtras | null>(null);
  // A photograph removed or edited off a post leaves this device's copies.
  useForgetTakenOff(posts);
  const [lastReadAt, setLastReadAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [movedTo, setMovedTo] = useState<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  // This visit has marked once already.
  const opened = useRef(false);
  // The read now landing, for what must come after it.
  const running = useRef<Promise<void>>(Promise.resolve());
  // The posts as last set, for reads that add to them.
  const shown = useRef<ChatPost[]>([]);
  // Aborted when the topic changes or the screen goes.
  const life = useRef<AbortController | null>(null);
  // The newest read of each post wins, whatever order they come back in.
  const turns = useRef(new Map<string, number>());

  const show = useCallback((next: ChatPost[]) => {
    shown.current = next;
    setPosts(next);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new topic is a new life.
  useEffect(() => {
    const controller = new AbortController();
    life.current = controller;
    turns.current = new Map();
    return () => {
      controller.abort();
    };
  }, [topicId]);

  const load = useCallback(async () => {
    if (!roomId || !topicId) {
      setLoading(false);
      return;
    }
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    const aborted = () => controller.signal.aborted;
    const supabase = getSupabase();

    try {
      const [topicRead, postRows] = (await Promise.all([
        readOpenTopic(topicId, roomId, memberId, controller.signal),
        readPages<PostWithRow>((from, to) =>
          supabase
            .from('chat_posts')
            .select(POST_SELECT)
            .eq('topic_id', topicId)
            .order('created_at')
            .order('id')
            .range(from, to)
            .abortSignal(controller.signal)
            .overrideTypes<PostWithRow[], { merge: false }>(),
        ),
      ])) as [Result<OpenTopic | null>, Result<PostWithRow[]>];
      if (aborted()) return;

      const failure = topicRead.error ?? postRows.error;
      if (failure) {
        setError(describeError(failure, 'Could not load the topic.'));
        setLoading(false);
        return;
      }

      // In another room: moved, which the check below tells apart.
      const open = topicRead.data?.row.room_id === roomId ? topicRead.data : null;
      const found = open?.row ?? null;
      if (!found) {
        // Not in this room: moved since the address was made, or gone.
        const where = (await supabase
          .rpc('chat_topic_room', { topic: topicId })
          .abortSignal(controller.signal)) as Result<string | null>;
        if (aborted()) return;
        if (where.data && where.data !== roomId) {
          setMovedTo(where.data);
          return;
        }
      }
      setMovedTo(null);
      // The counts were read a moment before this visit was recorded, so a
      // first-time reader would be looking at a topic that says "0 views".
      // Marking read below inserts exactly one row when there was none, so
      // adding one here is the count after this visit rather than a guess.
      // Not for the member who started it: their own visit is never a view
      // (20261016020000). Nor for one who liked or reacted from Home, already
      // counted (20261019000000); without that answer, the read row decides.
      const counted =
        (open?.viewedByMe == null ? open?.lastReadAt == null : !open.viewedByMe) &&
        found?.author_id !== memberId;
      setTopic(
        found
          ? { ...toTopic(found), viewCount: Number(found.view_count) + (counted ? 1 : 0) }
          : null,
      );
      const rows = postRows.data ?? [];
      // Before the posts are drawn, so their authors are drawn with them.
      rememberAuthors(rows);
      show(rows.map(toPost));
      setExtras(withNumbers(withExtras(null, rows), open?.numbers ?? null));
      setLastReadAt(open?.lastReadAt ?? null);
      setError(null);
      setLoading(false);

      // After the read, not before: the value above is where the reader had
      // got to, and this is the visit that moves it. A failure is silent.
      // Only the first load of a visit marks through the same post again;
      // reloads mark only when the newest post moved (topic-read-mark.ts).
      const through = rows.at(-1)?.id;
      if (found && through) {
        markTopicRead(topicId, through, !opened.current);
        opened.current = true;
      }
    } catch (e) {
      if (aborted()) return;
      setError(describeThrown(e, 'Could not load the topic.'));
      setLoading(false);
    }
  }, [roomId, topicId, memberId, show]);

  useEffect(() => {
    running.current = load();
    return () => {
      inFlight.current?.abort();
    };
  }, [load]);

  // Another topic is a new visit; leaving sends the mark still waiting.
  useEffect(() => {
    opened.current = false;
    return () => {
      if (topicId) flushTopicRead(topicId);
    };
  }, [topicId]);

  const refresh = useCallback(() => {
    const run = load();
    running.current = run;
    // A return's catch-up: what counts after it waits for it and its mark.
    holdReturn(run);
    return run;
  }, [load]);
  const reload = useCallback(() => {
    void refresh();
  }, [refresh]);

  // The topic's row again, for its reply count, when a post came or went,
  // with every post's numbers. The view count only ever goes up from what is
  // drawn: this visit's own was added above before the server had it.
  const rereadTopic = useCallback(
    async (signal: AbortSignal) => {
      if (!roomId || !topicId) return;
      const { data } = await readOpenTopic(topicId, roomId, memberId, signal, false);
      if (signal.aborted || data?.row.room_id !== roomId) return;
      const row = data.row;
      setTopic((held) =>
        held?.id === row.id
          ? {
              ...held,
              ...toTopic(row),
              viewCount: Math.max(held.viewCount, Number(row.view_count)),
            }
          : held,
      );
      setExtras((held) => withNumbers(held, data.numbers));
    },
    [roomId, topicId, memberId],
  );

  // Marks through the newest post held, if it is newer than where this visit
  // marked (topic-read-mark.ts skips a mark that does not move).
  const markNewest = useCallback(() => {
    const newest = shown.current.at(-1);
    if (topicId && newest) markTopicRead(topicId, newest.id, false);
  }, [topicId]);

  // The live connection's first moment, and a send: only posts after the
  // newest held can be missing (2026-11-23: each was read twice on every
  // opening; 2026-12-13: and then the whole topic again, not only the new).
  const catchUp = useCallback(async () => {
    await running.current;
    const signal = life.current?.signal;
    const newest = shown.current.at(-1);
    if (!roomId || !topicId || !signal || signal.aborted || !newest) return false;
    // A function, so the check after the read is not taken as already known.
    const gone = () => signal.aborted;
    const { data, error: failure } = await readPages<PostWithRow>((from, to) =>
      getSupabase()
        .from('chat_posts')
        .select(POST_SELECT)
        .eq('topic_id', topicId)
        .or(afterPost(newest))
        .order('created_at')
        .order('id')
        .range(from, to)
        .abortSignal(signal)
        .overrideTypes<PostWithRow[], { merge: false }>(),
    );
    if (gone()) return false;
    if (failure) {
      await refresh();
      return true;
    }
    const rows = data ?? [];
    if (rows.length === 0) return false;
    rememberAuthors(rows);
    show(upsertPosts(shown.current, rows.map(toPost)));
    setExtras((held) => withExtras(held, rows));
    markNewest();
    await rereadTopic(signal);
    return true;
  }, [roomId, topicId, refresh, show, markNewest, rereadTopic]);

  const changed = useCallback(
    (row: Record<string, unknown>, event?: 'INSERT' | 'UPDATE') => {
      const id = row.id;
      const signal = life.current?.signal;
      if (typeof row.topic_id === 'string' && row.topic_id !== topicId) return;
      if (typeof id !== 'string' || !POST_ID.test(id) || !topicId || !signal) {
        void refresh();
        return;
      }
      const turn = (turns.current.get(id) ?? 0) + 1;
      turns.current.set(id, turn);
      const gone = () => signal.aborted || turns.current.get(id) !== turn;
      void (async () => {
        try {
          // After the opening read, so it is not overwritten by an older one.
          await running.current;
          if (signal.aborted) return;
          const held = shown.current.find((post) => post.id === id);
          const fresh = !held && event !== 'UPDATE';
          // A new post moves the reply count: its row at the same time.
          const counted = fresh ? rereadTopic(signal) : null;
          // A new post brings anything else written after the newest held, so
          // a post written as the topic opened, before this member was
          // watching it, comes with the next one (2026-12-13: in place of
          // reading after every opening). An edit or a removal: that post alone.
          const newest = shown.current.at(-1);
          const { data, error: failure } = await readPages<PostWithRow>((from, to) => {
            const query = getSupabase()
              .from('chat_posts')
              .select(POST_SELECT)
              .eq('topic_id', topicId);
            return (
              fresh && newest ? query.or(`id.eq.${id},${afterPost(newest)}`) : query.eq('id', id)
            )
              .order('created_at')
              .order('id')
              .range(from, to)
              .abortSignal(signal)
              .overrideTypes<PostWithRow[], { merge: false }>();
          });
          await counted;
          if (gone()) return;
          if (failure) {
            void refresh();
            return;
          }
          const rows = data ?? [];
          const row = rows.find((one) => one.id === id);
          // Gone from what the reader may see (a block, a move): off the page.
          if (!row && held) {
            show(shown.current.filter((post) => post.id !== id));
            void rereadTopic(signal);
          }
          if (rows.length === 0) return;
          const arrived = rows.filter((one) => !shown.current.some((post) => post.id === one.id));
          rememberAuthors(rows);
          show(upsertPosts(shown.current, rows.map(toPost)));
          setExtras((before) => withExtras(before, rows));
          if (arrived.length > 0) markNewest();
          // Removed or put back: the count moves.
          const post = row ? toPost(row) : null;
          if (held && post && (held.removedAt === null) !== (post.removedAt === null)) {
            void rereadTopic(signal);
          } else if (arrived.length > 0 && !counted) void rereadTopic(signal);
        } catch {
          if (!signal.aborted) void refresh();
        }
      })();
    },
    [topicId, refresh, show, markNewest, rereadTopic],
  );

  return {
    topic,
    posts,
    extras,
    lastReadAt,
    loading,
    error,
    reload,
    refresh,
    catchUp,
    changed,
    movedTo,
  };
}

/** Refresh open-topic watcher TTL (3 min server-side) every 2 minutes while visible. */
export const TOPIC_WATCH_HEARTBEAT_MS = 120_000;

/**
 * A topic's posts, live. One post's change reads that post alone, with its
 * likes, reactions and earlier versions; a reconnect or a return reads the
 * whole topic again. In Broadcast mode, registers this member as watching the
 * open topic so the database only sends post/reaction frames to whoever
 * actually has it open, and the first catch-up waits for that registration,
 * since a post written before it was never sent here.
 */
export function useTopicRealtime(
  topicId: string | undefined,
  posts: Pick<TopicPostsState, 'refresh' | 'catchUp' | 'changed' | 'extras'>,
  edits: { reload: () => void },
  likes: { reload: () => void },
): void {
  const watching = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    if (!topicId || !liveByBroadcast()) return;
    const watch = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      watching.current = Promise.resolve(
        getSupabase().rpc('chat_watch_topic', { p_topic: topicId }),
      ).catch(() => undefined);
    };
    const unwatch = () => {
      void Promise.resolve(getSupabase().rpc('chat_unwatch_topic', { p_topic: topicId })).catch(
        () => undefined,
      );
    };
    watch();
    const heartbeat = setInterval(watch, TOPIC_WATCH_HEARTBEAT_MS);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') unwatch();
      else watch();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', onVisibility);
      unwatch();
    };
  }, [topicId]);

  // Without embedded rows (posts.extras null) the likes and edits read their own.
  const brought = posts.extras !== null;
  useRealtimeRows({
    table: 'chat_posts',
    filter: topicId ? `topic_id=eq.${topicId}` : undefined,
    onChange: () => {
      void posts.refresh().then(() => {
        if (brought) return;
        likes.reload();
        edits.reload();
      });
    },
    onRow: (row, event) => {
      posts.changed(row, event);
    },
    // The member's channel was already live (joinedLive): nothing to catch up
    // on but a post in the moment before this member was registered as
    // watching, which the next new post brings (changed). A cold start, the
    // channel opening as the topic does: only posts after the newest held.
    onFirstSubscribe: ({ joinedLive }) => {
      if (joinedLive) return;
      void watching.current
        .then(() => posts.catchUp())
        .then((arrived) => {
          if (!arrived || brought) return;
          likes.reload();
          edits.reload();
        });
    },
    enabled: Boolean(topicId),
  });
}

export type ChatWriteResult<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * A post or reply sent, for the tests-only analytics trial. Nothing at all for
 * an anonymous one: the moment it went out, beside the moment it appeared,
 * would say who wrote it.
 */
function countPost<T extends { ok: boolean }>(work: Promise<T>, anonymous: boolean): Promise<T> {
  if (anonymous) return work;
  trackAction('post_started');
  return trialOutcome(work, 'post_published', 'post_failed');
}

/**
 * Start a topic: the title and the first post, in one transaction.
 *
 * Returns the new topic's id so the caller can go straight to it, which is also
 * what marks it read — see the unread note in 20260918050000.
 */
export function createTopic(...post: Parameters<typeof writeTopic>): ReturnType<typeof writeTopic> {
  return countPost(writeTopic(...post), post[5] === true);
}

async function writeTopic(
  roomId: string,
  title: string,
  body: string,
  attachments: string[] = [],
  /** Asked as a question, drawn larger on Home (20261010010000). */
  question = false,
  /** Naming nobody (20261120100000): its own function, so a named topic is the same call. */
  anonymous = false,
  organizationAuthorId?: string,
): Promise<ChatWriteResult<string>> {
  const request = Promise.resolve(
    getSupabase().rpc(
      organizationAuthorId
        ? 'chat_create_topic_as_organization'
        : anonymous
          ? 'chat_create_topic_anonymously'
          : 'chat_create_topic',
      {
        room: roomId,
        title,
        body,
        attachments,
        ...(organizationAuthorId ? { organization: organizationAuthorId } : {}),
        // Only when true, so an ordinary topic is the same call it always was.
        ...(question ? { question: true } : {}),
      },
    ),
  );
  holdBadgesFor(request, 'send');
  const { data, error } = (await request) as Result<string>;
  if (error) {
    return {
      ok: false,
      error: describeError(error, {
        attempt: 'The post was not created.',
        constraints: {
          chat_topics_title_check: 'A title is up to 140 characters.',
          chat_posts_check: `A post needs some words or a photograph, and at most ${POST_MAX_WORDS} characters.`,
          chat_posts_attachments_check: `Up to ${MAX_ATTACHMENTS} photographs on one post.`,
        },
      }),
    };
  }
  if (!data) return { ok: false, error: 'The post was not created.' };
  // Named: an anonymous topic or an organization's earns the member nothing.
  if (!anonymous && !organizationAuthorId) void earnedForTopic(data, question);
  forgetHomeFeeds();
  return { ok: true, value: data };
}

/**
 * What the row can be refused for, in the composer's words. The policy is
 * the membership, the room and whether the topic is still open; the two
 * constraints are the row's own shape, which the composer already stops.
 */
const POST_REFUSALS = {
  attempt: 'Your reply was not posted.',
  refused: 'You cannot reply in this room.',
  // The topic was deleted by an administrator while this was being written.
  missing: 'This post has been deleted.',
  constraints: {
    chat_posts_check: `A reply needs some words or a photograph, and at most ${POST_MAX_WORDS} characters.`,
    chat_posts_attachments_check: `Up to ${MAX_ATTACHMENTS} photographs on one reply.`,
  },
};

/** Post a reply. The insert policy is what decides; this only asks. */
export function sendPost(...post: Parameters<typeof writePost>): ReturnType<typeof writePost> {
  return countPost(writePost(...post), post[5] === true);
}

async function writePost(
  topicId: string,
  authorId: string,
  body: string,
  attachments: string[] = [],
  /** The post this one answers, or null for a post at the top level. */
  replyTo: string | null = null,
  /**
   * Naming nobody (20261120100000): no author, and the database keeps who
   * wrote it where only the writer and an administrator can learn it.
   */
  anonymous = false,
): Promise<ChatWriteResult<ChatPost>> {
  const request = Promise.resolve(
    getSupabase()
      .from('chat_posts')
      // reply_to is named only when there is one, so a plain post still lands
      // on a database that predates the column. The trigger behind it refuses
      // a parent in another topic, a removed one, or a reply, in a sentence.
      .insert({
        topic_id: topicId,
        author_id: anonymous ? null : authorId,
        body,
        attachments,
        ...(replyTo ? { reply_to: replyTo } : {}),
        ...(anonymous ? { anonymous: true } : {}),
      })
      .select(POST_COLUMNS)
      .single(),
  );
  holdBadgesFor(request, 'send');
  const { data, error } = (await request) as Result<PostRow>;
  if (error) return { ok: false, error: describeError(error, POST_REFUSALS) };
  if (!data) return { ok: false, error: 'Your reply was not posted.' };
  if (!anonymous) earnedWheelies(WHEELIE_POINTS.reply, 'for replying');
  forgetHomeFeeds();
  return { ok: true, value: toPost(data) };
}

/**
 * Change the words of the reader's own post.
 *
 * `chat_edit_post` decides and refuses in a sentence: the author only, an
 * administrator included — an administrator removes, and does not rewrite a
 * member's words — and only while the post is standing and the room is open.
 * The earlier version goes to chat_edits, where an administrator can read
 * it; a blank body is refused unless the post has photographs, and an edit
 * that changes nothing is refused so that "Edited" is never a lie. The
 * composer stops the first two before sending; reaching them here means a
 * second tab got there first.
 */
export async function editPost(
  postId: string,
  body: string,
  added: string[] = [],
  /**
   * The photographs it keeps, when some are taken out (20261119150000);
   * null keeps them all.
   */
  kept: string[] | null = null,
): Promise<ChatWriteResult<null>> {
  // Photographs taken out, else added (20261029000000), else words alone, as before.
  const { error } =
    kept !== null
      ? await getSupabase().rpc('chat_edit_post_photographs_kept', {
          post: postId,
          new_body: body,
          kept,
          added,
        })
      : added.length > 0
        ? await getSupabase().rpc('chat_edit_post_photographs', {
            post: postId,
            new_body: body,
            added,
          })
        : await getSupabase().rpc('chat_edit_post', { post: postId, new_body: body });
  if (error) {
    return {
      ok: false,
      error: describeError(error, {
        attempt: 'Your edit was not saved.',
        refused: 'You can only edit what you wrote.',
        missing: 'That post or reply is not there any more.',
      }),
    };
  }
  forgetHomeFeeds();
  return { ok: true, value: null };
}

/**
 * Remove a post. The author's own, or anybody's if the caller is an
 * administrator — `chat_remove_post` decides and refuses in a sentence.
 * Returns the photographs to delete through the storage API: only those the
 * post's author uploaded, never simply what the row named, since a row could
 * name anybody's file (20261018020000).
 */
export async function removePost(postId: string): Promise<ChatWriteResult<string[]>> {
  const { data, error } = (await getSupabase().rpc('chat_remove_post', {
    post: postId,
  })) as Result<string[]>;
  if (error)
    return { ok: false, error: describeError(error, 'The post or reply was not removed.') };
  forgetHomeFeeds();
  return { ok: true, value: data ?? [] };
}

/**
 * Delete a whole topic — administrators only; `admin_delete_topic` refuses
 * anybody else in a sentence. Returns the photograph paths its posts carried,
 * for the caller to remove through the storage API (files cannot be deleted
 * from SQL). Reports on its posts keep their own copy; see 20260927040000.
 */
export async function deleteTopic(topicId: string): Promise<ChatWriteResult<string[]>> {
  const { data, error } = (await getSupabase().rpc('admin_delete_topic', {
    topic: topicId,
  })) as Result<string[]>;
  if (error) {
    return {
      ok: false,
      error: describeError(error, {
        attempt: 'The post was not deleted.',
        missing: 'That post is not there any more.',
      }),
    };
  }
  forgetHomeFeeds();
  return { ok: true, value: data ?? [] };
}

/**
 * The starter edits a topic posted with only its title: the title and the
 * post repeating it, together (chat_edit_topic_title, 20261029260000).
 */
export async function editTopicTitle(
  topicId: string,
  title: string,
): Promise<ChatWriteResult<null>> {
  const { error } = (await getSupabase().rpc('chat_edit_topic_title', {
    topic: topicId,
    new_title: title,
  })) as Result<null>;
  if (error) {
    return {
      ok: false,
      error: describeError(error, {
        attempt: 'Your edit was not saved.',
        refused: 'You can only edit your own topic.',
        missing: 'This post is not there any more.',
      }),
    };
  }
  return { ok: true, value: null };
}

/**
 * Whoever started a topic deletes it, while no other member's post stands in
 * it (chat_delete_my_topic, 20261029250000). Returns photographs as above.
 */
export async function deleteMyTopic(topicId: string): Promise<ChatWriteResult<string[]>> {
  const { data, error } = (await getSupabase().rpc('chat_delete_my_topic', {
    topic: topicId,
  })) as Result<string[]>;
  if (error) {
    return {
      ok: false,
      error: describeError(error, {
        attempt: 'The post was not deleted.',
        missing: 'That post is not there any more.',
      }),
    };
  }
  return { ok: true, value: data ?? [] };
}

/**
 * Moves a topic to another room: an administrator, or whoever started it
 * (chat_move_topic, 20261010010000). The database decides; the page only
 * offers it to those two.
 */
export async function moveTopic(topicId: string, roomId: string): Promise<ChatWriteResult<null>> {
  try {
    const { error } = await getSupabase().rpc('chat_move_topic', {
      topic: topicId,
      to_room: roomId,
    });
    if (error) return { ok: false, error: describeError(error, 'The post was not moved.') };
    return { ok: true, value: null };
  } catch (e) {
    return { ok: false, error: describeThrown(e, 'The post was not moved.') };
  }
}

/**
 * Fallback read for whether a topic was asked as a question
 * (chat_topics.is_question), for databases before 20261207230000 where
 * `chat_topic_for` does not carry `is_question`. False until it is read, or
 * when it cannot be: the page then says "post", as it always did.
 */
export function useTopicIsQuestion(topicId: string | undefined): boolean {
  const [question, setQuestion] = useState<{ id: string; is: boolean } | null>(null);
  useEffect(() => {
    if (!topicId) return;
    // Left behind once the page moves on to another topic.
    const run = { live: true };
    void (async () => {
      try {
        const { data } = (await getSupabase()
          .from('chat_topics')
          .select('is_question')
          .eq('id', topicId)
          .maybeSingle()) as { data: { is_question?: boolean } | null };
        if (run.live) setQuestion({ id: topicId, is: data?.is_question === true });
      } catch {
        // Offline: the page says "post".
      }
    })();
    return () => {
      run.live = false;
    };
  }, [topicId]);
  return question !== null && question.id === topicId && question.is;
}
