import { useCallback, useEffect, useRef, useState } from 'react';
import { useAccount } from '@/lib/account';
import { type BadgeRow, holdBadgesFor, takeBadgeCounts } from '@/lib/badges';
import { deleteAttachments, MAX_ATTACHMENTS, useForgetTakenOff } from '@/lib/chat/attachments';
import { AUTHOR_COLUMNS } from '@/lib/chat/author-columns';
import { type ChatAuthorRow, rememberChatAuthors } from '@/lib/chat/authors';
import {
  holdOnScreen,
  KEPT_VERSION,
  type KeptAuthor,
  type KeptConversation,
  type KeptHeader,
  type KeptToken,
  keptConversations,
  mayDrawKept,
} from '@/lib/chat/device-cache';
import { toLinkPreview } from '@/lib/chat/link-preview';
import { BROADCAST_HIDDEN_CLOSE_MS } from '@/lib/chat/live-broadcast';
import type { ThreadNotify } from '@/lib/chat/mutes';
import type { ReactionRow } from '@/lib/chat/reactions';
import { later } from '@/lib/chat/read-receipts';
import { CHAT_NOTICES, type ChatMessage, type ChatNotice, type ChatThread } from '@/lib/chat/types';
import { sayRead } from '@/lib/chat/typing';
import { unreadChanged } from '@/lib/chat/unread';
import { describeError, describeThrown, type Failure } from '@/lib/describe-error';
import { useKeptRead } from '@/lib/kept-reads';
import { rememberMentions } from '@/lib/mentions';
import { announceNotificationsChanged } from '@/lib/notifications';
import { holdReturn, pageHidden, RETURN_WAIT_MS } from '@/lib/page-return';
import { tellOtherTabs } from '@/lib/read-elsewhere';
import { pacedDelay } from '@/lib/read-pacing';
import { readPages } from '@/lib/read-pages';
import { getSupabase } from '@/lib/supabase';
import { trialOutcome } from '@/lib/trial-outcome';
import { draftIdentity, pendingSend, UNCONFIRMED_SEND } from './pending-send';
import { retrySend } from './send-retry';

/**
 * Direct conversations: the chat half of Chat.
 *
 * `chat_my_threads()` gives each row's other member, group size, last message and unread in one
 * call (not four queries a row); the function checks membership and blocks. Messages are read and
 * written on `chat_messages` directly; only what touches another's row goes through a function
 * (create, mark read by the server's clock, remove). The database blanks a removed body, so the
 * words never arrive; no `chat_messages_visible` view, because realtime reads tables.
 *
 * Sending is optimistic, with an undo (a topic's post is not): a refused bubble is taken back out
 * and its words returned. A bubble must never stay on screen having never been saved.
 */

/**
 * What a supabase call hands back, named so that rpc results can be cast to it.
 * `rpc()` is untyped without generated database types, and an untyped result
 * spreads `any` through every line that touches it.
 */
interface Result<T> {
  data: T | null;
  error: Failure | null;
}

interface ThreadRow {
  id: string;
  kind: string;
  name: string | null;
  event_id: string | null;
  created_at: string;
  last_message_at: string;
  member_count: number | string;
  other_member_id: string | null;
  last_body: string | null;
  last_author_id: string | null;
  last_at: string | null;
  last_removed: boolean | null;
  unread: boolean;
  photo_path: string | null;
  last_notice: string | null;
  last_reaction?: string | null;
  last_reaction_by?: string | null;
  last_reaction_to?: string | null;
}

/**
 * A notice as the database spelled it, or null.
 *
 * The column is checked against exactly these three, so anything else means
 * the check changed without this doing. Null is the safer reading: the row is
 * then drawn as an ordinary message with its words, not as a change nobody
 * made.
 */
function toNotice(raw: string | null | undefined): ChatNotice | null {
  return (CHAT_NOTICES as readonly string[]).includes(raw ?? '') ? (raw as ChatNotice) : null;
}

function toThread(row: ThreadRow): ChatThread {
  return {
    id: row.id,
    // The column is checked against exactly these two, so anything else means
    // the check changed without this doing. A pair is the less surprising thing
    // to draw than a group with no name.
    kind: row.kind === 'group' ? 'group' : 'direct',
    name: row.name,
    eventId: row.event_id,
    createdAt: row.created_at,
    lastMessageAt: row.last_message_at,
    // bigint: a string once it passes 2^53, a number before that.
    memberCount: Number(row.member_count),
    otherMemberId: row.other_member_id,
    lastBody: row.last_body,
    lastAuthorId: row.last_author_id,
    lastAt: row.last_at,
    lastRemoved: row.last_removed ?? false,
    unread: row.unread,
    photoPath: row.photo_path ?? null,
    lastNotice: toNotice(row.last_notice),
    // A database before 20261204160000 has no such columns: no reaction line.
    lastReaction:
      row.last_reaction && row.last_reaction_by
        ? {
            emoji: row.last_reaction,
            memberId: row.last_reaction_by,
            body: row.last_reaction_to ?? '',
          }
        : null,
  };
}

interface MessageRow {
  id: string;
  thread_id: string;
  author_id: string | null;
  body: string;
  attachments: string[] | null;
  created_at: string;
  removed_at: string | null;
  removed_by_admin: boolean;
  edited_at: string | null;
  reply_to: string | null;
  notice: string | null;
  link_preview: unknown;
  shared_post_id: string | null;
  subject_id?: string | null;
  /** Embedded by MESSAGE_SELECT; RLS hides the same reactions it hides alone. */
  chat_message_reactions?: ReactionRow[] | null;
  /** Embedded by MESSAGE_SELECT: the byline, as chat_authors gives it. */
  author?: ChatAuthorRow | null;
  /** Embedded by MESSAGE_SELECT (20261215200000): who the @names point to. */
  mentioned?: MentionedRow[] | null;
}

interface MentionedRow {
  id: string;
  username: string | null;
  has_profile: boolean;
}

const MESSAGE_COLUMNS =
  'id, thread_id, author_id, body, attachments, created_at, removed_at, removed_by_admin, edited_at, reply_to, notice, link_preview, shared_post_id, subject_id';

/** A conversation's messages with their reactions, authors and mentions, in one read. */
const MESSAGE_SELECT = `${MESSAGE_COLUMNS}, chat_message_reactions(target_id, member_id, emoji), author:chat_authors!author_id(${AUTHOR_COLUMNS}), mentioned:mentioned_members(id, username, has_profile)`;

/** What chat_open_thread answers (20261215200000). */
interface OpenedRow {
  thread: OneThreadRow | null;
  read_through: { id: string; created_at: string } | null;
  badges: BadgeRow | null;
}

/**
 * A live frame that carries the whole row (20261213000000), not only its id.
 * Older servers send the id alone, and that row is read back instead.
 */
export function isWholeMessageRow(
  row: Record<string, unknown>,
): row is Record<string, unknown> & MessageRow {
  return (
    typeof row.id === 'string' &&
    typeof row.thread_id === 'string' &&
    typeof row.body === 'string' &&
    typeof row.created_at === 'string' &&
    'author_id' in row &&
    'removed_at' in row &&
    'edited_at' in row &&
    'notice' in row &&
    'attachments' in row
  );
}

/**
 * One conversation's thread, with its roster (read positions) and the
 * reader's own notification choice, as chat_open_thread gives it
 * (20261215200000): RLS shows only the reader's own mute and mention-only
 * rows, each an object or null.
 */
interface OneThreadRow {
  id: string;
  kind: string;
  name: string | null;
  event_id: string | null;
  created_at: string;
  last_message_at: string;
  photo_path: string | null;
  chat_thread_members:
    | {
        member_id: string;
        last_read_at: string;
        chat_thread_mutes?: unknown;
        chat_thread_mention_only?: unknown;
      }[]
    | null;
}

/** An embedded one-to-one row: there, whether it came as an object or a list. */
function present(embedded: unknown): boolean {
  return Array.isArray(embedded) ? embedded.length > 0 : Boolean(embedded);
}

/**
 * The header's thread, as chat_my_threads would give it for this one row:
 * the count is the whole roster, and a pair's other member is the one who is
 * not the reader. What the list alone needs (last message, unread) is empty.
 */
export function toOneThread(
  row: OneThreadRow,
  memberId: string | null,
): { thread: ChatThread; roster: ReadonlyMap<string, string>; notify: ThreadNotify } {
  const members = row.chat_thread_members ?? [];
  const others = members
    .map((m) => m.member_id)
    .filter((id) => id !== memberId)
    .sort();
  const mine = members.find((m) => m.member_id === memberId);
  const notify: ThreadNotify = present(mine?.chat_thread_mutes)
    ? 'off'
    : present(mine?.chat_thread_mention_only)
      ? 'mentions'
      : 'all';
  return {
    thread: {
      id: row.id,
      kind: row.kind === 'group' ? 'group' : 'direct',
      name: row.name,
      eventId: row.event_id,
      createdAt: row.created_at,
      lastMessageAt: row.last_message_at,
      memberCount: members.length,
      otherMemberId: row.kind === 'group' ? null : (others[0] ?? null),
      lastBody: null,
      lastAuthorId: null,
      lastAt: null,
      lastRemoved: false,
      unread: false,
      photoPath: row.photo_path ?? null,
      lastNotice: null,
    },
    roster: new Map(members.map((m) => [m.member_id, m.last_read_at])),
    notify,
  };
}

function toMessage(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    threadId: row.thread_id,
    authorId: row.author_id,
    body: row.body,
    attachments: row.attachments ?? [],
    createdAt: row.created_at,
    removedAt: row.removed_at,
    removedByAdmin: row.removed_by_admin,
    editedAt: row.edited_at,
    replyTo: row.reply_to,
    notice: toNotice(row.notice),
    linkPreview: toLinkPreview(row.link_preview),
    sharedPostId: row.shared_post_id ?? null,
    subjectId: row.subject_id ?? null,
  };
}

export type ChatWriteResult<T> = { ok: true; value: T } | { ok: false; error: string };

/**
 * What a conversation is called, and what goes under the name. The one place, so list row and
 * header agree: a group's name; the other member's name; "Deleted member" once they have left
 * (the owner's decision); and '' while loading, not "Unknown", which would be untrue.
 */
export function threadTitle(thread: ChatThread, otherName: string | null): string {
  if (thread.kind === 'group') return thread.name ?? 'Group';
  if (!thread.otherMemberId) return 'Deleted member';
  return otherName ?? '';
}

/**
 * Whether the message list should follow a new message down: only when the reader is already
 * within a line of the bottom, so somebody scrolled up is not yanked mid-sentence.
 */
export const FOLLOW_SCROLL_SLACK = 80;

export function shouldFollowScroll(distanceFromBottom: number): boolean {
  return distanceFromBottom <= FOLLOW_SCROLL_SLACK;
}

/** How much of a quoted message is shown over the reply that answers it. */
export const QUOTE_LENGTH = 80;

/**
 * The words of a quote, cut by characters (one long word is still a message). A taken-back message
 * reads "Removed message" (the reply still answers something); a photograph or shared post alone
 * reads "Photograph" or "Shared post"; one not loaded (a read mid-flight) reads "Earlier message".
 */
export function quoteText(message: ChatMessage | undefined): string {
  if (!message) return 'Earlier message';
  if (message.removedAt !== null) return 'Removed message';
  const words = message.body.trim().replace(/\s+/g, ' ');
  if (words === '') {
    if (message.attachments.length > 0) return 'Photograph';
    return message.sharedPostId ? 'Shared post' : 'Earlier message';
  }
  if (words.length <= QUOTE_LENGTH) return words;
  return `${words.slice(0, QUOTE_LENGTH).trimEnd()}…`;
}

/**
 * What a line about a change to the group says, with who did it in front.
 *
 * `who` is "You", a name, or "A deleted member", decided by the caller, which
 * knows who is reading. Pure, so the conversation and the list cannot word the
 * same change two ways. `withName` is false in the list, where "Jan renamed
 * the group" is the whole of what fits and the new name is the row's title.
 */
export function noticeText(
  notice: ChatNotice,
  who: string,
  body: string,
  withName = true,
  addedYou = false,
): string {
  // The body is "Added Sam to the group"; `addedYou` when Sam is reading.
  if (notice === 'added')
    return `${who} added ${addedYou ? 'you to the group' : body.replace(/^Added /, '')}`;
  if (notice === 'renamed') {
    return withName && body ? `${who} renamed the group to “${body}”` : `${who} renamed the group`;
  }
  if (notice === 'pictured') return `${who} changed the group’s picture`;
  // A professional's introduction (20261029120000); the body is their note.
  if (notice === 'introduced')
    return who === 'You'
      ? 'You connected them because you thought they’d be a good fit'
      : `${who} connected you because they thought you’d be a good fit`;
  return `${who} took the group’s picture away`;
}

export interface MyThreadsState {
  threads: ChatThread[];
  loading: boolean;
  error: string | null;
  reload: () => void;
  messageChanged: (id: string) => void;
  /** A new message's live row, shown on its conversation's line at once. */
  messageArrived: (row: Record<string, unknown>) => void;
}

/**
 * A new message as its live frame carried it (20261213000000): the whole row,
 * sent only to the members who may read it, the same rule as the list's own
 * read (private.live_member_sees_actor and my_hidden_member_ids). `seq` orders
 * it against the list's reads.
 */
export interface ArrivedMessage {
  seq: number;
  threadId: string;
  body: string;
  authorId: string | null;
  at: string;
  notice: ChatNotice | null;
  /** Somebody else's words: the line turns unread, as the list's read would. */
  othersWords: boolean;
}

/** A new message's frame as the list shows it; null for anything not a whole row. */
export function arrivedMessage(
  row: Record<string, unknown>,
  readerId: string | null,
  seq: number,
): ArrivedMessage | null {
  if (!isWholeMessageRow(row) || row.removed_at !== null) return null;
  return {
    seq,
    threadId: row.thread_id,
    body: row.body,
    authorId: row.author_id,
    at: row.created_at,
    notice: toNotice(row.notice),
    othersWords: readerId !== null && row.author_id !== readerId,
  };
}

/**
 * A conversation's line with a new message on it, as `chat_my_threads` would
 * draw it: the newest words, and no reaction line, as a reaction only shows
 * when it came after the last message. Unchanged when the line already shows
 * something as new or newer.
 */
export function showArrived(thread: ChatThread, message: ArrivedMessage): ChatThread {
  if (thread.id !== message.threadId) return thread;
  const at = Date.parse(message.at);
  if (Number.isNaN(at)) return thread;
  if (thread.lastAt !== null && Date.parse(thread.lastAt) >= at) return thread;
  return {
    ...thread,
    lastMessageAt: Date.parse(thread.lastMessageAt) >= at ? thread.lastMessageAt : message.at,
    lastBody: message.body,
    lastAuthorId: message.authorId,
    lastAt: message.at,
    lastRemoved: false,
    lastNotice: message.notice,
    lastReaction: null,
    unread: thread.unread || message.othersWords,
  };
}

const byActivity = (a: ChatThread, b: ChatThread) =>
  Date.parse(b.lastMessageAt) - Date.parse(a.lastMessageAt);

/**
 * What a read of the list answered, with the messages that arrived live after
 * it was asked (`seq` past `askedAt`) laid back over it: the read could not
 * have seen them, and drawing it as it came would put an older message back
 * on the line until the next read. What arrived before it was asked, the read
 * has seen, and its answer is the last word (a removal, a block, unread).
 */
export function keepArrived(
  read: readonly ChatThread[],
  arrived: ReadonlyMap<string, ArrivedMessage>,
  askedAt: number,
): ChatThread[] {
  const threads = read.map((thread) => {
    const message = arrived.get(thread.id);
    return message && message.seq > askedAt ? showArrived(thread, message) : thread;
  });
  return threads.some((thread, i) => thread !== read[i]) ? threads.sort(byActivity) : threads;
}

/** Every conversation the viewer is in, newest activity first. */
export function useMyThreads(): MyThreadsState {
  const account = useAccount();
  const readerId = account.status === 'member' ? account.userId : null;
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The read in flight, so a reload cancels the one before it and unmounting
  // cancels whichever is running. The same shape as useChatRooms.
  const inFlight = useRef<AbortController | null>(null);
  const kept = useKeptRead();
  // New messages shown from their live rows, by conversation, until a read
  // asked after them answers (keepArrived).
  const arrived = useRef(new Map<string, ArrivedMessage>());
  const arrivals = useRef(0);
  /** A read asked at `askedAt` answered for these conversations (all: null). */
  const answered = useCallback((askedAt: number, ids: readonly string[] | null) => {
    for (const [id, message] of arrived.current) {
      if (message.seq <= askedAt && (ids === null || ids.includes(id))) {
        arrived.current.delete(id);
      }
    }
  }, []);

  const pending = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelChanges = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    pending.current.clear();
  }, []);

  const load = useCallback(async () => {
    cancelChanges();
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    const aborted = () => controller.signal.aborted;
    const landed = kept.start('threads');
    const askedAt = arrivals.current;

    try {
      const { data, error: failure } = (await getSupabase()
        .rpc('chat_my_threads')
        .abortSignal(controller.signal)) as Result<ThreadRow[]>;
      if (aborted()) return;
      if (failure) {
        // A database that predates 20260918090000 has no such function, and the
        // screen should lose its list rather than its page.
        setThreads([]);
        setError(describeError(failure, 'Could not load your conversations.'));
        setLoading(false);
        return;
      }
      answered(askedAt, null);
      setThreads(keepArrived((data ?? []).map(toThread), arrived.current, askedAt));
      // A conversation no longer listed (left, removed, gone) is not kept.
      void keptConversations().keepOnly((data ?? []).map((row) => row.id));
      setError(null);
      setLoading(false);
      landed();
    } catch (e) {
      if (aborted()) return;
      setThreads([]);
      setError(describeThrown(e, 'Could not load your conversations.'));
      setLoading(false);
    } finally {
      if (inFlight.current === controller) inFlight.current = null;
    }
  }, [kept, cancelChanges, answered]);

  // Re-read one authorized line for a burst in one conversation. Several
  // conversations share one list read. Never cancel a slow list read just
  // because more messages arrived. A new message is on its line before this
  // (messageArrived); the read still follows, for what the frame cannot say
  // (unread as the database counts it, a removal, a reaction).
  const messageChanged = useCallback(
    (id: string) => {
      pending.current.add(id);
      if (timer.current !== undefined) return;
      const drain = async () => {
        if (pageHidden()) {
          cancelChanges();
          return;
        }
        if (inFlight.current) {
          timer.current = setTimeout(drain, 500);
          return;
        }
        const ids = [...pending.current];
        cancelChanges();
        const threadId = ids[0];
        if (ids.length !== 1 || !threadId || threadDetailsMissing) {
          void load();
          return;
        }
        const controller = new AbortController();
        inFlight.current = controller;
        const askedAt = arrivals.current;
        try {
          const result = await readThreadRow(threadId, controller.signal);
          if (controller.signal.aborted) return;
          if (result.error) throw new Error(result.error.message);
          const row = result.data;
          answered(askedAt, [threadId]);
          // No longer listed (left, removed, gone): not kept on the device either.
          if (!row) void keptConversations().drop(threadId);
          setThreads((previous) => {
            const rest = previous.filter((t) => t.id !== threadId);
            if (!row) return rest;
            return [...keepArrived([toThread(row)], arrived.current, askedAt), ...rest].sort(
              byActivity,
            );
          });
        } catch {
          // A failed preview may have been removed. Stop showing its old body.
          if (!controller.signal.aborted) {
            arrived.current.delete(threadId);
            setThreads((previous) => previous.filter((t) => t.id !== threadId));
            setError('Could not update your conversations.');
            cancelChanges();
            timer.current = setTimeout(
              () => {
                cancelChanges();
                if (!pageHidden()) void load();
              },
              2000 + Math.random() * 1000,
            );
          }
        } finally {
          if (inFlight.current === controller) inFlight.current = null;
        }
      };
      timer.current = setTimeout(drain, 850 + Math.random() * 650);
    },
    [cancelChanges, load, answered],
  );

  // The frame carries the new message's whole row (20261213000000), so its
  // conversation's line shows it now rather than after the jittered re-read
  // above, which the caller still asks for (messageChanged).
  const messageArrived = useCallback(
    (row: Record<string, unknown>) => {
      if (pageHidden()) return;
      const message = arrivedMessage(row, readerId, arrivals.current + 1);
      if (!message) return;
      arrivals.current = message.seq;
      arrived.current.set(message.threadId, message);
      setThreads((previous) => {
        const at = previous.findIndex((t) => t.id === message.threadId);
        const line = previous[at];
        if (!line) return previous;
        const shown = showArrived(line, message);
        if (shown === line) return previous;
        const next = [...previous];
        next[at] = shown;
        return next.sort(byActivity);
      });
    },
    [readerId],
  );

  useEffect(() => {
    // A kept tab shown again within the minute (lib/kept-reads.ts).
    if (!kept.fresh('threads')) void load();
    return () => {
      cancelChanges();
      inFlight.current?.abort();
    };
  }, [load, kept, cancelChanges]);

  const reload = useCallback(() => {
    void load();
  }, [load]);

  return { threads, loading, error, reload, messageChanged, messageArrived };
}

/**
 * Whether this database has `chat_thread_details(thread)`. Unknown until the
 * first call; false once PostgREST says it has no such function (PGRST202),
 * so an older database is asked for the whole list from then on, not twice.
 */
let threadDetailsMissing = false;

/** For tests: forget what the last database said. */
export function resetThreadDetailsForTest() {
  threadDetailsMissing = false;
}

/**
 * One conversation's list row, or null when the viewer is not in it. Read on
 * its own (`chat_thread_details`, the same row as `chat_my_threads`, scoped by
 * the same membership and visibility checks), not by reading every conversation to find one. Only a missing
 * function falls back to the whole list; any other failure is the caller's.
 */
async function readThreadRow(
  threadId: string,
  signal: AbortSignal,
): Promise<Result<ThreadRow | null>> {
  if (!threadDetailsMissing) {
    const { data, error } = (await getSupabase()
      .rpc('chat_thread_details', { thread: threadId })
      .abortSignal(signal)) as Result<ThreadRow[]>;
    if (error?.code !== 'PGRST202') {
      if (error) return { data: null, error };
      return { data: (data ?? []).find((row) => row.id === threadId) ?? null, error: null };
    }
    threadDetailsMissing = true;
  }
  const { data, error } = (await getSupabase()
    .rpc('chat_my_threads')
    .abortSignal(signal)) as Result<ThreadRow[]>;
  if (error) return { data: null, error };
  return { data: (data ?? []).find((row) => row.id === threadId) ?? null, error: null };
}

/**
 * How long to wait before re-reading after the `failures`th failure in a row:
 * 2 s doubling to 30 s, each somewhere in its upper half, so the members of a
 * group who all failed on the same message do not all come back together.
 */
export const recoveryDelay = pacedDelay;

/** How many messages Show earlier, and a catch-up, read at a time. */
export const MESSAGE_PAGE = 100;

/**
 * An open conversation renews its viewing mark this often (20261212110000); the
 * database forgets it 45 s after the last renewal.
 */
export const VIEWING_EVERY = 30_000;

/** Opening a conversation waits this long for its first read mark to send with the viewing mark. */
const VIEWING_GRACE = 1_000;

/**
 * How many messages a conversation opens with, newest first: about three
 * screens. A hundred drew a hundred bubbles before the first was seen.
 */
export const FIRST_PAGE = 40;

/** A conversation is saved on the device this long after it last changed on screen. */
export const KEEP_AFTER_MS = 1_500;
/**
 * How long opening waits for the device's copy before reading as if there
 * were none: IndexedDB answers in milliseconds, but a WebView waking up can
 * take longer, and the network is not kept waiting for it.
 */
export const KEPT_WAIT_MS = 150;

async function keptWithin<T>(asked: Promise<T | undefined>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      asked.catch(() => undefined),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          resolve(undefined);
        }, KEPT_WAIT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** The server's order: oldest first, by time and then id. */
export function messageOrder(a: ChatMessage, b: ChatMessage): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}

/** What is on screen: a run of the newest messages, and whether more lie before it. */
export interface LoadedMessages {
  messages: ChatMessage[];
  earlier: boolean;
}

function split(messages: readonly ChatMessage[]) {
  return {
    confirmed: messages.filter((m) => !m.pending),
    pending: messages.filter((m) => m.pending),
  };
}

// A live edit or removal may beat the older database response to the screen.
// Take identity and other metadata from the read even when retaining newer text.
function reconcileMessage(previous: ChatMessage | undefined, incoming: ChatMessage): ChatMessage {
  if (!previous || incoming.removedAt) return incoming;
  if (previous.removedAt) {
    return {
      ...incoming,
      body: '',
      attachments: [],
      linkPreview: null,
      removedAt: previous.removedAt,
      removedByAdmin: previous.removedByAdmin,
    };
  }
  if (previous.editedAt && (!incoming.editedAt || later(previous.editedAt, incoming.editedAt))) {
    return {
      ...incoming,
      body: previous.body,
      editedAt: previous.editedAt,
      linkPreview: previous.linkPreview,
    };
  }
  return incoming;
}

function reconcilePage(current: LoadedMessages, page: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map(current.messages.map((m) => [m.id, m]));
  return page.map((m) => reconcileMessage(byId.get(m.id), m));
}

/**
 * The newest page laid over what is loaded. Older messages already loaded stay
 * when the page reaches back to them; with a gap between (a long time
 * offline) only the page stays. Bubbles still sending are kept at the end.
 */
export function mergeNewest(
  current: LoadedMessages,
  page: readonly ChatMessage[],
  more: boolean,
): LoadedMessages {
  const { confirmed, pending } = split(current.messages);
  const checked = reconcilePage(current, page);
  const oldest = page[0];
  if (!oldest || !more) return { messages: [...checked, ...pending], earlier: false };
  const newest = confirmed.at(-1);
  if (!newest || messageOrder(newest, oldest) < 0) {
    return { messages: [...checked, ...pending], earlier: true };
  }
  const older = confirmed.filter((m) => messageOrder(m, oldest) < 0);
  return { messages: [...older, ...checked, ...pending], earlier: current.earlier };
}

/**
 * Earlier messages put in front, if the list still starts where they were read
 * back from (`before`); otherwise the list changed meanwhile and they wait.
 */
export function mergeEarlier(
  current: LoadedMessages,
  page: readonly ChatMessage[],
  more: boolean,
  before: string | null,
): LoadedMessages {
  const { confirmed } = split(current.messages);
  if ((confirmed[0]?.id ?? null) !== before) return current;
  const have = new Set(current.messages.map((m) => m.id));
  return {
    messages: [...page.filter((m) => !have.has(m.id)), ...current.messages],
    earlier: more,
  };
}

/**
 * One message added or replaced in place. One older than the loaded run is
 * left for Show earlier to bring.
 */
export function upsertMessage(current: LoadedMessages, message: ChatMessage): LoadedMessages {
  if (current.messages.some((m) => m.id === message.id)) {
    return {
      ...current,
      messages: current.messages.map((m) =>
        m.id === message.id ? reconcileMessage(m, message) : m,
      ),
    };
  }
  const { confirmed, pending } = split(current.messages);
  const first = confirmed[0];
  if (current.earlier && first && messageOrder(message, first) < 0) return current;
  const at = confirmed.findIndex((m) => messageOrder(message, m) < 0);
  const next = [...confirmed];
  next.splice(at === -1 ? next.length : at, 0, message);
  return { ...current, messages: [...next, ...pending] };
}

/** A message the reader can no longer see (a block, a removal from view). */
export function dropMessage(current: LoadedMessages, id: string): LoadedMessages {
  return current.messages.some((m) => m.id === id)
    ? { ...current, messages: current.messages.filter((m) => m.id !== id) }
    : current;
}

/** PostgREST's "strictly before this message", in server order. */
export function beforeFilter(message: Pick<ChatMessage, 'createdAt' | 'id'>): string {
  const at = `"${message.createdAt}"`;
  return `created_at.lt.${at},and(created_at.eq.${at},id.lt.${message.id})`;
}

/** PostgREST's "strictly after this message", in server order. */
export function afterFilter(message: Pick<ChatMessage, 'createdAt' | 'id'>): string {
  const at = `"${message.createdAt}"`;
  return `created_at.gt.${at},and(created_at.eq.${at},id.gt.${message.id})`;
}

/** PostgREST's "written, edited or removed after this time". */
export function sinceFilter(at: string): string {
  const quoted = `"${at}"`;
  return `created_at.gt.${quoted},edited_at.gt.${quoted},removed_at.gt.${quoted}`;
}

/**
 * How long after a message was written or edited its link card may still be
 * filled in: link_preview_retry asks again 5 to 10 minutes after
 * (20261201210000), and the page takes a moment to answer.
 */
export const CARD_PENDING_MS = 20 * 60_000;
const HAS_LINK = /(https?:\/\/|www\.)/i;

/**
 * The kept messages a read of what changed cannot vouch for, asked for by id
 * beside it (lib/chat/device-cache.ts). A block, either way, hides every
 * message of one author and moves no time: one of each other author's is
 * asked for, and a missing one says the kept copy is not to be trusted. A
 * link card filled in after sending moves no time either: a link without one,
 * written or edited within CARD_PENDING_MS of the save, is asked for too. So
 * is every `added` line naming a member: a deleted account's line loses its
 * subject and has its words written again, and no time moves.
 */
export function keptProbes(
  kept: Pick<KeptConversation, 'messages' | 'from'>,
  memberId: string,
): string[] {
  // The server's clock on both sides: the kept point against the message's times.
  const keptFrom = Date.parse(kept.from);
  const byAuthor = new Map<string, string>();
  const ids = new Set<string>();
  // Oldest first, so each author's newest is the one asked for.
  for (const message of kept.messages) {
    if (message.authorId && message.authorId !== memberId)
      byAuthor.set(message.authorId, message.id);
    if (message.notice === 'added' && message.subjectId) ids.add(message.id);
    if (
      !message.linkPreview &&
      !message.removedAt &&
      HAS_LINK.test(message.body) &&
      keptFrom - Date.parse(message.editedAt ?? message.createdAt) < CARD_PENDING_MS
    ) {
      ids.add(message.id);
    }
  }
  for (const id of byAuthor.values()) ids.add(id);
  return [...ids].sort();
}

/** PostgREST's "changed since the kept point (less the slack), or one of these". */
export function keptFilter(from: string, probes: readonly string[]): string {
  const since = sinceFilter(new Date(Date.parse(from) - 10_000).toISOString());
  return probes.length > 0 ? `${since},id.in.(${probes.join(',')})` : since;
}

/**
 * Whether what changed since a kept copy can be laid over it: everything that
 * changed came in one read (`more` says it did not), every message asked for
 * by id came back, and every one that came back still has the author it was
 * kept with, and an `added` line its subject and words. A deleted account's
 * messages lose their author (ON DELETE SET NULL) and move no time: the rest
 * of theirs, kept, would still name them; so would the kept byline of an
 * `added` line's subject. Otherwise the newest page replaces it.
 */
type Checked = Pick<ChatMessage, 'id' | 'authorId' | 'body' | 'notice' | 'subjectId'>;
export function keptStillGood(
  rows: readonly Checked[],
  probes: readonly string[],
  more: boolean,
  kept: readonly Checked[],
): boolean {
  if (more) return false;
  const was = new Map(kept.map((message) => [message.id, message]));
  for (const row of rows) {
    const before = was.get(row.id);
    if (!before) continue;
    if (before.authorId !== row.authorId) return false;
    if (
      before.notice === 'added' &&
      ((before.subjectId ?? null) !== (row.subjectId ?? null) || before.body !== row.body)
    ) {
      return false;
    }
  }
  const came = new Set(rows.map((row) => row.id));
  return probes.every((id) => came.has(id));
}

/** What the header keeps of a conversation: never its roster or read positions. */
export function toKeptHeader(thread: ChatThread, notify: ThreadNotify): KeptHeader {
  return {
    id: thread.id,
    kind: thread.kind,
    name: thread.name ?? null,
    event_id: thread.eventId ?? null,
    photo_path: thread.photoPath ?? null,
    memberCount: thread.memberCount,
    otherMemberId: thread.otherMemberId ?? null,
    notify,
  };
}

function fromKeptHeader(header: KeptHeader): ChatThread {
  return {
    id: header.id,
    kind: header.kind,
    name: header.name,
    eventId: header.event_id,
    // Not kept, and not drawn by the conversation's screen.
    createdAt: '',
    lastMessageAt: '',
    memberCount: header.memberCount,
    otherMemberId: header.otherMemberId,
    lastBody: null,
    lastAuthorId: null,
    lastAt: null,
    lastRemoved: false,
    unread: false,
    photoPath: header.photo_path,
    lastNotice: null,
  };
}

/** A byline's columns: what the device keeps of an author. */
function toKeptAuthor(row: ChatAuthorRow): KeptAuthor {
  return {
    id: row.id,
    display_name: row.display_name,
    username: row.username ?? null,
    photo_path: row.photo_path,
    photo_alt: row.photo_alt,
    avatar_color: row.avatar_color,
    is_admin: row.is_admin,
  };
}

/** A kept byline as a chat_authors row: no injury fields, no directory link. */
function fromKeptAuthor(author: KeptAuthor): ChatAuthorRow {
  return {
    ...author,
    level_range: null,
    exact_level: null,
    injury_type: null,
    condition_name: null,
    injury_stage: null,
    injury_band: null,
    has_profile: false,
  };
}

export interface ThreadMessagesState {
  /** The thread itself, or null while loading and when it cannot be read. */
  thread: ChatThread | null;
  messages: ChatMessage[];
  loading: boolean;
  /** Only when the first read fails: there is nothing to show. */
  error: string | null;
  /** A later read failed; what is on screen stays. */
  stale: string | null;
  /** Older messages exist than the ones loaded. */
  hasEarlier: boolean;
  loadingEarlier: boolean;
  earlierError: string | null;
  /** Read the page before the oldest loaded. */
  loadEarlier: () => Promise<void>;
  /** Load back to one message (a link to it); false if it cannot be found. */
  reveal: (messageId: string) => Promise<boolean>;
  reload: () => void;
  /** First-subscribe catch-up: read only messages newer than the newest shown. */
  catchUp?: () => void;
  /** Back on the screen: read only what changed while away, and the roster. */
  returned: () => void;
  /** A live change to one row: applied as it came, or that message read back. */
  changed: (row: Record<string, unknown>, event?: 'INSERT' | 'UPDATE') => void;
  /** member → last_read_at, read with the thread; null until it is. */
  roster: ReadonlyMap<string, string> | null;
  /** Read the thread and its roster again. */
  rereadThread: () => void;
  /** The reader's notification choice, read with the thread. */
  notify: ThreadNotify | null;
  /** The reactions each read of messages brought, by message. */
  reactions: ReadonlyMap<string, readonly ReactionRow[]>;
  /**
   * Append a bubble, write it, and take it back out if it is refused. Words,
   * the paths of photographs already uploaded under this thread, and the
   * message this one answers, if any.
   */
  send: (
    body: string,
    attachments?: string[],
    replyTo?: string | null,
    identity?: string,
  ) => Promise<string | null>;
  /** Change the words of the reader's own message. Not optimistic: see below. */
  edit: (messageId: string, body: string) => Promise<string | null>;
  /** Remove a message: the reader's own, or anybody's for an administrator. */
  remove: (messageId: string) => Promise<string | null>;
  /**
   * What is on screen came from the device and is not checked yet: nothing
   * is read for it (reactions, photographs, shared posts) until it is.
   */
  keptOnly: boolean;
}

const NO_PEER_READS = { current: false } as const;

/**
 * One conversation, kept as data: the thread and its roster, the newest FIRST_PAGE messages with
 * their reactions, and Show earlier for the rest. Opening is two reads side by side (the thread
 * with its roster and the reader's notification choice; the messages with their reactions), not
 * the reader's whole list of conversations. A live change arrives as its row and is applied as it
 * came (20261213000000); only a frame without the row is read back. A return reads only what
 * changed while away. The thread is marked read by the server's clock, at most every few seconds.
 * A thread the viewer is not in is `thread: null` with no error: an absence, not a refusal.
 */
export function useThreadMessages(
  threadId: string | undefined,
  /**
   * Whether read marks may also go phone to phone (sayRead): the screen sets
   * it once the roster and the reader's blocks are known. Read when a mark
   * is made, so it can follow this hook's own read of the roster.
   */
  peerReads: { readonly current: boolean } = NO_PEER_READS,
  largeGroup: { readonly current: boolean } = NO_PEER_READS,
): ThreadMessagesState {
  // Held in a ref of its own, so the callbacks below read it as it is now.
  const peerAllowed = useRef(peerReads);
  peerAllowed.current = peerReads;
  const groupSizeFlag = useRef(largeGroup);
  groupSizeFlag.current = largeGroup;
  const account = useAccount();
  const memberId = account.status === 'member' ? account.userId : null;
  // Let in on what this device last saw, the door's own read still out
  // (lib/account.tsx): nothing kept is drawn until it says who this is.
  const provisional = useRef(false);
  provisional.current = account.status === 'member' && account.provisional === true;

  const [thread, setThread] = useState<ChatThread | null>(null);
  // Drawn from the device and not yet checked (keptOnly below), for the screen.
  const [fromDevice, setFromDevice] = useState(false);
  const [roster, setRoster] = useState<ReadonlyMap<string, string> | null>(null);
  const [notify, setNotify] = useState<ThreadNotify | null>(null);
  const [reactions, setReactions] = useState<ReadonlyMap<string, readonly ReactionRow[]>>(
    () => new Map(),
  );
  const [loaded, setLoaded] = useState<LoadedMessages>({ messages: [], earlier: false });
  // Resolved once messages just set are on screen (the next commit), so a
  // return held on a read settles after the screen's other hooks have seen
  // them (reactions).
  const drawn = useRef<(() => void) | null>(null);
  useEffect(() => {
    drawn.current?.();
    drawn.current = null;
  });
  // A photograph removed or edited off a message leaves this device's copies.
  useForgetTakenOff(loaded.messages);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState<string | null>(null);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [earlierError, setEarlierError] = useState<string | null>(null);
  // Latest list for reads that need it outside a setState.
  const now = useRef(loaded);
  now.current = loaded;
  // Aborted when the conversation changes or the screen goes.
  const life = useRef<AbortController | null>(null);
  const shown = useRef(false);
  const refreshing = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  // The catch-up a return set off, until it is on screen (reveal waits for it).
  const catchingUp = useRef<Promise<void> | null>(null);
  const marked = useRef<string | null>(null);

  const fetches = useRef(new Map<string, number>());
  const threadReads = useRef(0);
  // Only ever incremented, so two pending bubbles cannot collide on a key.
  const pendingCount = useRef(0);

  /*
   * The database is told this conversation is on screen (20261212110000):
   * on opening and on coming back to the app, every VIEWING_EVERY while it
   * stays, and on leaving or hiding it. While it is, the member gets no push,
   * bell row or dot for its messages. How far they have read goes along in
   * the same request: the first mark since it came on screen at once, so the
   * unread dot clears on opening, the rest with the next renewal or on
   * leaving. The others hear each mark at once, phone to phone
   * (src/lib/chat/typing.ts). In a busy conversation that is about two small
   * writes a minute for each phone, not one for every message by every member.
   */
  const unwritten = useRef<{ id: string; at: string } | null>(null);
  const readTold = useRef(false);
  const tell = useRef<((viewing: boolean) => void) | null>(null);
  // How far the reader has read, by time: a mark never goes back.
  const markedAt = useRef<string | null>(null);
  /*
   * Opening (and coming back) reads the conversation with chat_open_thread,
   * which says it is on screen and marks it read through its newest message
   * in the same call, and brings the badges counted after that
   * (20261215200000). While that call is out, a mark waits for its answer;
   * after it, the viewing loop goes on as if it had said so itself.
   */
  const opening = useRef<Promise<unknown> | null>(null);
  const viewingSaid = useRef<(() => void) | null>(null);
  /*
   * Conversations kept on the device (lib/chat/device-cache.ts). Opening one
   * draws the kept copy at once (`keptOnly` while it is all there is), and
   * reads beside chat_open_thread only what changed since it was saved. Until
   * that read lands nothing kept counts: nothing is
   * marked read from it, and a refusal or a failure takes it off the screen.
   */
  const keptOnly = useRef(false);
  const trusted = useRef<string | null>(null);
  const replaceNext = useRef(false);
  // The next newest read may start from the kept copy (the first, on opening).
  const openKept = useRef(false);
  // The last read that vouches for what is loaded: the device store's token
  // as it started (a wipe after it refuses the save), and its oldest message.
  const vouched = useRef<{
    token: KeptToken | undefined;
    from: ChatMessage | undefined;
  } | null>(null);
  // What a save keeps besides the messages: the header as read (never the
  // roster), and the bylines the reads brought (never the @names).
  const header = useRef<KeptHeader | null>(null);
  const authorRows = useRef(new Map<string, KeptAuthor>());

  const markThrough = useCallback(
    (through: ChatMessage | undefined) => {
      if (!threadId || !through || document.visibilityState !== 'visible') return;
      if (marked.current === through.id) return;
      if (markedAt.current && Date.parse(through.createdAt) <= Date.parse(markedAt.current)) {
        return;
      }
      marked.current = through.id;
      markedAt.current = through.createdAt;
      if (memberId && peerAllowed.current.current)
        sayRead(threadId, memberId, through.createdAt, groupSizeFlag.current.current);
      unwritten.current = { id: through.id, at: through.createdAt };
      if (opening.current) return;
      if (!readTold.current) tell.current?.(true);
    },
    [threadId, memberId],
  );

  // chat_open_thread's answer: its mark and badges taken as if sent from here.
  const opened = useCallback(
    (answer: OpenedRow | null, askedAt: number) => {
      if (!threadId || !answer?.thread) {
        // Nothing marked: a mark waiting goes the usual way.
        if (unwritten.current && !readTold.current) tell.current?.(true);
        return;
      }
      const through = answer.read_through;
      if (
        through &&
        !(markedAt.current && Date.parse(through.created_at) < Date.parse(markedAt.current))
      ) {
        marked.current = through.id;
        markedAt.current = through.created_at;
        if (memberId && peerAllowed.current.current)
          sayRead(threadId, memberId, through.created_at, groupSizeFlag.current.current);
      }
      const waiting = unwritten.current;
      if (waiting && through && Date.parse(waiting.at) <= Date.parse(through.created_at)) {
        unwritten.current = null;
      }
      viewingSaid.current?.();
      if (answer.badges) takeBadgeCounts(answer.badges, askedAt);
      // Other tabs of this app count again; this one has its numbers.
      tellOtherTabs();
    },
    [threadId, memberId],
  );

  useEffect(() => {
    if (!threadId || !memberId) return;
    let viewing = false;
    let next: ReturnType<typeof setTimeout> | undefined;
    const visible = () => document.visibilityState === 'visible';
    // Silent on failure: unread is a convenience. The tab bar's dot is told.
    const say = (on: boolean) => {
      clearTimeout(next);
      next = undefined;
      // Never suppress notifications while a conversation has failed to open.
      if (on && !shown.current) {
        next = setTimeout(() => {
          if (visible()) say(true);
        }, VIEWING_EVERY);
        return;
      }
      const held = unwritten.current;
      const through = held?.id ?? null;
      // Keep the latest position until the database confirms it. The next
      // heartbeat or exit can then carry it even if the network drops.
      if (through) readTold.current = true;
      viewing = on;
      const told = Promise.resolve(
        getSupabase().rpc('chat_viewing', {
          p_thread: threadId,
          p_viewing: on,
          p_read_through: through,
        }),
      )
        .then(({ error }) => {
          if (!through || tell.current !== say || unwritten.current !== held) return;
          if (error) {
            readTold.current = false;
            marked.current = null;
            return;
          }
          unwritten.current = null;
          unreadChanged();
          // Its notifications are seen now, so the icon drops by them.
          announceNotificationsChanged();
        })
        .catch(() => {
          if (through && tell.current === say && unwritten.current === held) {
            readTold.current = false;
            marked.current = null;
          }
        });
      // Renewed VIEWING_EVERY after the last word, while it stays in front.
      if (on) {
        next = setTimeout(() => {
          if (visible()) say(true);
        }, VIEWING_EVERY);
      }
      if (!through) return;
      // The badges wait for it, so the new message's own count sees it read.
      holdBadgesFor(told);
      holdReturn(told);
    };
    tell.current = say;
    // chat_open_thread said it, with the mark: renewed VIEWING_EVERY from now.
    const said = () => {
      readTold.current = true;
      viewing = true;
      clearTimeout(next);
      next = setTimeout(() => {
        if (visible()) say(true);
      }, VIEWING_EVERY);
    };
    viewingSaid.current = said;
    // On screen: told after a moment, so the first read mark (the page or the
    // return's catch-up) goes in the same request, unless it comes sooner. An
    // open call out then says it itself (`opened`).
    const enter = () => {
      readTold.current = false;
      viewing = true;
      clearTimeout(next);
      next = setTimeout(() => {
        if (!opening.current) say(true);
      }, VIEWING_GRACE);
    };
    if (visible()) enter();
    const onVisibility = () => {
      if (visible()) {
        if (!viewing) enter();
      } else if (viewing || unwritten.current) say(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearTimeout(next);
      document.removeEventListener('visibilitychange', onVisibility);
      if (tell.current === say) tell.current = null;
      if (viewingSaid.current === said) viewingSaid.current = null;
      if (viewing || unwritten.current) say(false);
      unwritten.current = null;
      readTold.current = false;
    };
  }, [threadId, memberId]);

  const messagesQuery = useCallback(
    (signal: AbortSignal) =>
      getSupabase()
        .from('chat_messages')
        .select(MESSAGE_SELECT)
        .eq('thread_id', threadId ?? '')
        .abortSignal(signal),
    [threadId],
  );

  // A failed single read or catch-up re-reads the newest page once, later,
  // not at once: in a busy group under a struggling database each live
  // message would otherwise send a whole page read back to it (2026-12-11).
  const recovery = useRef<ReturnType<typeof setTimeout> | null>(null);
  const failures = useRef(0);
  const recovered = useCallback(() => {
    failures.current = 0;
    if (recovery.current) clearTimeout(recovery.current);
    recovery.current = null;
  }, []);

  // The reactions each read brought, for useReactions to take as read.
  const remember = useCallback((rows: readonly MessageRow[]) => {
    const authors = rows.flatMap((row) => (row.author ? [row.author] : []));
    if (authors.length > 0) rememberChatAuthors(authors);
    for (const author of authors) authorRows.current.set(author.id, toKeptAuthor(author));
    const read = rows.filter((row) => Array.isArray(row.mentioned));
    if (read.length > 0) {
      rememberMentions(
        read.map((row) => row.body),
        read.flatMap((row) => row.mentioned ?? []),
      );
    }
    const embedded = rows.filter((row) => Array.isArray(row.chat_message_reactions));
    if (embedded.length === 0) return;
    setReactions((old) => {
      const next = new Map(old);
      for (const row of embedded) next.set(row.id, row.chat_message_reactions ?? []);
      return next;
    });
  }, []);

  // The thread with its roster; `mark` (on screen) marks it read and counts
  // the badges in the same call (chat_open_thread, 20261215200000).
  const readThread = useCallback(
    async (signal: AbortSignal, mark: boolean): Promise<Result<OneThreadRow>> => {
      const marking = mark && document.visibilityState === 'visible';
      const askedAt = Date.now();
      const call = Promise.resolve(
        getSupabase()
          .rpc('chat_open_thread', { p_thread: threadId ?? '', p_mark: marking })
          .abortSignal(signal),
      ) as Promise<Result<OpenedRow>>;
      if (marking) {
        opening.current = call;
        holdReturn(call);
      }
      let answer: Result<OpenedRow> = { data: null, error: null };
      try {
        answer = await call;
        return { data: answer.data?.thread ?? null, error: answer.error };
      } finally {
        if (marking) {
          if (opening.current === call) opening.current = null;
          if (!signal.aborted) opened(answer.error ? null : answer.data, askedAt);
        }
      }
    },
    [threadId, opened],
  );

  const takeThread = useCallback(
    (row: OneThreadRow | null) => {
      if (!row) {
        header.current = null;
        setThread(null);
        setRoster(null);
        setNotify(null);
        // Not (or no longer) in it: nothing of it stays on the device.
        if (threadId) void keptConversations().drop(threadId);
        return;
      }
      const one = toOneThread(row, memberId);
      header.current = toKeptHeader(one.thread, one.notify);
      setThread(one.thread);
      setRoster(one.roster);
      setNotify(one.notify);
    },
    [memberId, threadId],
  );

  // The thread alone: a rename or new picture, or a roster a live frame
  // could not update. The newest of overlapping reads wins.
  const rereadThread = useCallback(() => {
    const signal = life.current?.signal;
    if (!threadId || !signal || !shown.current) return;
    threadReads.current += 1;
    const turn = threadReads.current;
    void readThread(signal, false)
      .then(({ data, error: failure }) => {
        if (signal.aborted || turn !== threadReads.current || failure) return;
        takeThread(data);
      })
      .catch(() => undefined);
  }, [threadId, readThread, takeThread]);

  // The kept copy taken off unchecked: as if there had been none.
  const unshowKept = useCallback(() => {
    if (!keptOnly.current) return;
    keptOnly.current = false;
    setFromDevice(false);
    header.current = null;
    setThread(null);
    setRoster(null);
    setNotify(null);
    setLoaded((current) => ({ messages: split(current.messages).pending, earlier: false }));
  }, []);

  useEffect(() => {
    if (!fromDevice) return;
    const timeout = setTimeout(() => {
      if (!keptOnly.current) return;
      unshowKept();
      setLoading(true);
    }, 3000);
    return () => {
      clearTimeout(timeout);
    };
  }, [fromDevice, unshowKept]);

  const fetchNewest = useCallback(
    async (signal: AbortSignal) => {
      if (!threadId) return;
      const aborted = () => signal.aborted;
      const failed = (text: string) => {
        unshowKept();
        if (shown.current) setStale(text);
        else setError(text);
        setLoading(false);
      };
      const store = keptConversations();
      // Not offline, and not back from long away before the account is read
      // again: a member paused meanwhile must not see what was kept.
      const fromKept =
        openKept.current &&
        memberId !== null &&
        !provisional.current &&
        mayDrawKept(BROADCAST_HIDDEN_CLOSE_MS);
      openKept.current = false;
      // One deadline for both the page and its stamp. Get the stamp before
      // starting the server read so even a wipe we never hear refuses its save.
      const snapshot =
        fromKept && memberId ? await keptWithin(store.open(memberId, threadId)) : null;
      const token = snapshot === null ? await keptWithin(store.token()) : snapshot?.token;
      if (aborted()) return;
      // One more than a page says whether there is anything before it.
      const newestPage = () =>
        messagesQuery(signal)
          .order('created_at', { ascending: false })
          .order('id', { ascending: false })
          .range(0, FIRST_PAGE) as unknown as Promise<Result<MessageRow[]>>;
      try {
        threadReads.current += 1;
        // The server is authoritative even when the device has a copy.
        const opening = readThread(signal, true);
        let replacing = replaceNext.current;
        replaceNext.current = false;
        const kept = snapshot?.entry;
        if (aborted()) return;
        let one: Result<OneThreadRow>;
        let rows: Result<MessageRow[]>;
        if (kept && memberId) {
          // Drawn now, checked by the reads below before anything counts.
          // The timeout can clear this ref while the reads below are in flight.
          const stillShowingCopy = () => keptOnly.current;
          keptOnly.current = true;
          setFromDevice(true);
          // Bylines only, read again once shown (authors.ts): never taken
          // over anything this session has read since.
          if (kept.authors.length > 0) {
            rememberChatAuthors(kept.authors.map(fromKeptAuthor), { keepKnown: true });
          }
          for (const author of kept.authors) {
            if (!authorRows.current.has(author.id)) authorRows.current.set(author.id, author);
          }
          // The header only: no roster, so no read mark or typing goes phone
          // to phone (thread-page.tsx) until the conversation's own read says
          // who is in it now.
          header.current = kept.header;
          setThread(fromKeptHeader(kept.header));
          setNotify(kept.header.notify);
          setLoaded((current) => ({
            messages: [...kept.messages, ...split(current.messages).pending],
            earlier: kept.earlier,
          }));
          setLoading(false);

          const probes = keptProbes(kept, memberId);
          const cap = FIRST_PAGE + probes.length;
          // With more before the oldest kept, only from it on: an older
          // message would not be on screen (upsertMessage), and the bound
          // keeps the read an index range in a conversation of thousands
          // of messages. With nothing before it, not bounded: a message
          // that committed late carries a created_at from before it went in,
          // and may be older than the oldest kept.
          const since = messagesQuery(signal);
          const [opened, changed] = await Promise.all([
            opening,
            (kept.earlier && kept.messages[0]
              ? since.gte('created_at', kept.messages[0].createdAt)
              : since
            )
              .or(keptFilter(kept.from, probes))
              .order('created_at')
              .order('id')
              .range(0, cap) as unknown as Promise<Result<MessageRow[]>>,
          ]);
          if (aborted()) return;
          const failure = opened.error ?? changed.error;
          if (failure) {
            failed(describeError(failure, 'Could not load the conversation.'));
            return;
          }
          if (!opened.data) {
            // Not in it (left, removed, or it is gone): nothing kept stays.
            unshowKept();
            takeThread(null);
            shown.current = false;
            setError(null);
            setLoading(false);
            return;
          }
          const all = changed.data ?? [];
          const arrived = all.map(toMessage);
          if (keptStillGood(arrived, probes, all.length > cap, kept.messages)) {
            recovered();
            takeThread(opened.data);
            remember(all);
            const stillDisplayed = stillShowingCopy();
            setLoaded((current) => {
              // A slow check can outlive the provisional display. Restore the
              // checked page with its changes, preserving concurrent arrivals.
              const base = stillDisplayed
                ? current
                : current.messages.reduce((acc, message) => upsertMessage(acc, message), {
                    messages: [...kept.messages],
                    earlier: kept.earlier,
                  });
              return arrived.reduce((acc, message) => upsertMessage(acc, message), base);
            });
            keptOnly.current = false;
            setFromDevice(false);
            const newest = [...kept.messages, ...arrived].reduce<ChatMessage | undefined>(
              (top, m) => (!top || messageOrder(m, top) > 0 ? m : top),
              undefined,
            );
            // Read now, as a newest page would be: everything to here is in.
            if (newest) trusted.current = newest.createdAt;
            // From the oldest now on screen: a late one may be older than
            // the oldest kept (only when nothing lies before it).
            const oldest = [...kept.messages, ...arrived].reduce<ChatMessage | undefined>(
              (low, m) => (!low || messageOrder(m, low) < 0 ? m : low),
              undefined,
            );
            vouched.current = { token, from: kept.earlier ? kept.messages[0] : oldest };
            shown.current = true;
            setError(null);
            setStale(null);
            setLoading(false);
            markThrough(newest);
            return;
          }
          // Too much changed, or something kept is hidden, gone or no longer
          // theirs: off the screen at once, and the newest page in its place,
          // beside the thread already read.
          unshowKept();
          setLoading(true);
          one = opened;
          replacing = true;
          rows = await newestPage();
          if (aborted()) return;
        } else {
          [one, rows] = await Promise.all([opening, newestPage()]);
          if (aborted()) return;
        }
        const failure = one.error ?? rows.error;
        if (failure) {
          failed(describeError(failure, 'Could not load the conversation.'));
          return;
        }
        recovered();
        const found = one.data ?? null;
        const all = rows.data ?? [];
        const page = all.slice(0, FIRST_PAGE).reverse().map(toMessage);
        keptOnly.current = false;
        setFromDevice(false);
        takeThread(found);
        remember(all);
        setLoaded((current) =>
          replacing
            ? {
                messages: [...reconcilePage(current, page), ...split(current.messages).pending],
                earlier: all.length > FIRST_PAGE,
              }
            : mergeNewest(current, page, all.length > FIRST_PAGE),
        );
        // Everything up to this page's newest is on screen now.
        const newest = page.at(-1);
        if (newest) trusted.current = newest.createdAt;
        vouched.current = { token, from: page[0] };
        shown.current = found !== null;
        setError(null);
        setStale(null);
        setLoading(false);
        if (found) markThrough(page.at(-1));
      } catch (e) {
        if (aborted()) return;
        failed(describeThrown(e, 'Could not load the conversation.'));
      }
    },
    [
      threadId,
      memberId,
      readThread,
      messagesQuery,
      markThrough,
      takeThread,
      remember,
      recovered,
      unshowKept,
    ],
  );

  /*
   * Kept on the device (lib/chat/device-cache.ts): the newest FIRST_PAGE
   * messages the last vouching read covered or that came after it, as long as
   * no wipe came since it started. Saved a moment after the screen changes,
   * on hiding, and on leaving.
   */
  const keep = useCallback(() => {
    const held = vouched.current;
    const kept = header.current;
    const from = trusted.current;
    if (!memberId || !threadId || !held || !kept || !from) return;
    if (!shown.current || keptOnly.current) return;
    const confirmed = split(now.current.messages).confirmed.filter((m) => m.threadId === threadId);
    const start = held.from;
    const covered = start ? confirmed.filter((m) => messageOrder(m, start) >= 0) : confirmed;
    const messages = covered.slice(-FIRST_PAGE).map(({ pending: _pending, ...m }) => m);
    const first = messages[0];
    if (!first) return;
    const named = new Set<string>();
    for (const m of messages) {
      if (m.authorId) named.add(m.authorId);
      if (m.subjectId) named.add(m.subjectId);
    }
    void keptConversations().write(
      {
        v: KEPT_VERSION,
        member: memberId,
        thread: threadId,
        savedAt: Date.now(),
        from,
        earlier: now.current.earlier || confirmed[0]?.id !== first.id,
        header: kept,
        messages,
        authors: [...named].flatMap((id) => authorRows.current.get(id) ?? []),
      },
      held.token,
    );
  }, [memberId, threadId]);
  const keepSoon = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    // Nothing on screen yet, or nothing to say whose: nothing to keep.
    if (!threadId || !memberId || !thread || loaded.messages.length === 0) return;
    if (keepSoon.current) clearTimeout(keepSoon.current);
    keepSoon.current = setTimeout(() => {
      keepSoon.current = null;
      keep();
    }, KEEP_AFTER_MS);
  }, [loaded, thread, threadId, memberId, keep]);
  // On screen here: a removal heard for it is applied, not a reason to drop it.
  useEffect(() => (threadId ? holdOnScreen(threadId) : undefined), [threadId]);
  useEffect(() => {
    if (!threadId || !memberId) return;
    const onHide = () => {
      if (pageHidden()) keep();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      if (keepSoon.current) clearTimeout(keepSoon.current);
      keepSoon.current = null;
      keep();
    };
  }, [threadId, memberId, keep]);

  // One at a time; a request meanwhile runs once more after it.
  const refresh = useCallback((): Promise<void> => {
    if (refreshing.current) {
      again.current = true;
      holdReturn(refreshing.current);
      return refreshing.current;
    }
    const signal = life.current?.signal;
    if (!signal) return Promise.resolve();
    // Read through a function: it changes while the read is awaited.
    const queued = () => again.current && !signal.aborted;
    const run = (async () => {
      do {
        again.current = false;
        await fetchNewest(signal);
      } while (queued());
    })().finally(() => {
      if (refreshing.current === run) refreshing.current = null;
    });
    refreshing.current = run;
    // A return's catch-up: what counts after it waits for it and its mark.
    holdReturn(run);
    return run;
  }, [fetchNewest]);

  useEffect(() => {
    if (!threadId) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    life.current = controller;
    shown.current = false;
    marked.current = null;
    keptOnly.current = false;
    setFromDevice(false);
    openKept.current = true;
    trusted.current = null;
    replaceNext.current = false;
    vouched.current = null;
    header.current = null;

    refreshing.current = null;
    failures.current = 0;
    void refresh();
    return () => {
      controller.abort();
      if (recovery.current) clearTimeout(recovery.current);
      recovery.current = null;
    };
  }, [threadId, refresh]);

  const reload = useCallback(() => {
    void refresh();
  }, [refresh]);

  // Once at a time, and later after each failure in a row; a success resets it.
  // Reconnects and returns still read at once (reload): they cover a gap.
  const recover = useCallback(() => {
    if (recovery.current || !life.current || life.current.signal.aborted) return;
    failures.current += 1;
    recovery.current = setTimeout(() => {
      recovery.current = null;
      void refresh();
    }, recoveryDelay(failures.current));
  }, [refresh]);

  /**
   * Missed messages, oldest first, laid over what is loaded. The
   * thread is read beside them when `withThread`, and after them when one of
   * them is a change to the group. More than a page, a failure, or nothing
   * shown yet: the newest page is read again instead.
   */
  const readSince = useCallback(
    async (withThread: boolean) => {
      if (refreshing.current) await refreshing.current;
      const signal = life.current?.signal;
      if (!threadId || !signal) return;
      const aborted = () => signal.aborted;
      if (aborted()) return;
      if (!shown.current) {
        // Opening failed: a return reads at once, as it covers a gap; a
        // catch-up later, not once per subscribe (recover).
        if (withThread) void refresh();
        else recover();
        return;
      }
      const confirmed = split(now.current.messages).confirmed;
      // Live frames can arrive past a missed edit. Only a complete server
      // read can advance the point used by the next return and device save.
      const start = trusted.current;
      const last = confirmed.at(-1);
      const kept = confirmed.slice(-FIRST_PAGE);
      const probes =
        withThread && start && memberId
          ? keptProbes({ messages: kept, from: start }, memberId)
          : [];
      const narrowing = withThread ? start && keptFilter(start, probes) : last && afterFilter(last);
      const oldest = confirmed[0];
      try {
        // With more before the oldest loaded, what changed before it is not on
        // screen (upsertMessage leaves it out): bounded, the read is an index
        // range in a conversation of thousands, whatever plan the database
        // settles on. With nothing before it, not bounded: a
        // message that committed late (its created_at is from before it went
        // in) may be older than the oldest shown, and belongs on screen.
        const base =
          narrowing && oldest && now.current.earlier
            ? messagesQuery(signal).gte('created_at', oldest.createdAt)
            : messagesQuery(signal);
        if (withThread) threadReads.current += 1;
        const turn = threadReads.current;
        const [found, one] = await Promise.all([
          (narrowing ? base.or(narrowing) : base)
            .order('created_at')
            .order('id')
            .range(0, MESSAGE_PAGE) as unknown as Promise<Result<MessageRow[]>>,
          withThread ? readThread(signal, true) : Promise.resolve(null),
        ]);
        if (aborted()) return;
        if (found.error || one?.error) {
          recover();
          return;
        }
        if (one && turn === threadReads.current) takeThread(one.data);
        if (one && !one.data) return;
        const rows = found.data ?? [];
        const arrived = rows.map(toMessage);
        if (
          rows.length > MESSAGE_PAGE ||
          (withThread && !keptStillGood(arrived, probes, false, kept))
        ) {
          replaceNext.current = true;
          void refresh();
          return;
        }
        remember(rows);
        // Unbounded (nothing before the oldest shown): a late message older
        // than the oldest the last vouching read covered is covered now too.
        const covered = vouched.current;
        if (covered?.from && !now.current.earlier) {
          for (const message of arrived) {
            if (messageOrder(message, covered.from) < 0) covered.from = message;
          }
        }
        if (arrived.length > 0) {
          setLoaded((current) =>
            arrived.reduce((acc, message) => upsertMessage(acc, message), current),
          );
        }
        const newest = [...confirmed, ...arrived].reduce<ChatMessage | undefined>(
          (top, m) => (!top || messageOrder(m, top) > 0 ? m : top),
          undefined,
        );
        markThrough(newest);
        if (!withThread && arrived.some((message) => message.notice !== null)) rereadThread();
        if (arrived.length > 0) {
          const committed = await new Promise<boolean>((resolve) => {
            drawn.current = () => {
              resolve(true);
            };
            setTimeout(() => {
              resolve(false);
            }, 100);
          });
          if (!committed) return;
        }
        // Do not stamp a save until the merged rows are on screen. A
        // superseded read or insert-only subscription cannot vouch for edits.
        if (
          one?.data &&
          newest &&
          !aborted() &&
          turn === threadReads.current &&
          covered &&
          vouched.current === covered &&
          trusted.current === start &&
          (!start || later(newest.createdAt, start))
        ) {
          trusted.current = newest.createdAt;
        }
      } catch {
        if (!aborted()) recover();
      }
    },
    [
      threadId,
      memberId,
      refresh,
      recover,
      messagesQuery,
      markThrough,
      readThread,
      takeThread,
      remember,
      rereadThread,
    ],
  );

  // First-subscribe catch-up: the opening read ran moments before the socket
  // subscribed, so ask only for messages strictly newer than the newest shown.
  const catchUp = useCallback(() => {
    void readSince(false);
  }, [readSince]);

  // Back on the screen: what was written, edited or removed while away, and
  // the thread with its roster (read positions, the reader's notification
  // choice), instead of the newest page and the whole list of conversations.
  const returned = useCallback(() => {
    const read = readSince(true).finally(() => {
      if (catchingUp.current === read) catchingUp.current = null;
    });
    catchingUp.current = read;
    holdReturn(read);
  }, [readSince]);

  const changed = useCallback(
    (row: Record<string, unknown>, event?: 'INSERT' | 'UPDATE') => {
      const id = row.id;
      const signal = life.current?.signal;
      if (typeof id !== 'string' || !signal) {
        void refresh();
        return;
      }
      // The latest word on a message wins, whatever order fetches come back in.
      const turn = (fetches.current.get(id) ?? 0) + 1;
      fetches.current.set(id, turn);
      const apply = (message: ChatMessage) => {
        // Unbounded (nothing before the oldest shown): a late message older
        // than the oldest the last vouching read covered is covered now too,
        // as readSince takes it.
        const covered = vouched.current;
        if (covered?.from && !now.current.earlier && messageOrder(message, covered.from) < 0) {
          covered.from = message;
        }
        setLoaded((current) => upsertMessage(current, message));
        const newest = split(now.current.messages).confirmed.at(-1);
        if (!newest || messageOrder(message, newest) >= 0) markThrough(message);
        // A rename or a new picture changes the header.
        if (message.notice) rereadThread();
      };
      // The frame carries the row (20261213000000), already limited to those
      // who may read it: applied as it came, nothing read back.
      if (isWholeMessageRow(row)) {
        if (row.thread_id !== threadId) return;
        // Just written, so nobody has reacted to it yet: nothing to read.
        if (event === 'INSERT') remember([{ ...row, chat_message_reactions: [] }]);
        apply(toMessage(row));
        return;
      }
      if (!shown.current) {
        // Still opening: read once more after it, as the change may be newer.
        // Opening failed: later, not once per message.
        if (refreshing.current) void refresh();
        else recover();
        return;
      }
      void (async () => {
        try {
          const { data, error: failure } = (await messagesQuery(signal)
            .eq('id', id)
            .maybeSingle()) as Result<MessageRow>;
          if (signal.aborted || fetches.current.get(id) !== turn) return;
          if (failure) {
            recover();
            return;
          }
          if (!data) {
            setLoaded((current) => dropMessage(current, id));
            return;
          }
          remember([data]);
          apply(toMessage(data));
        } catch {
          if (!signal.aborted) recover();
        }
      })();
    },
    [threadId, refresh, recover, messagesQuery, markThrough, rereadThread, remember],
  );

  /** Everything from `from` (inclusive, by time) up to the oldest loaded. */
  const readBefore = useCallback(
    async (from: ChatMessage | null): Promise<string | null> => {
      const signal = life.current?.signal;
      if (!threadId || !signal) return null;
      const oldest = split(now.current.messages).confirmed[0];
      if (!oldest) return null;
      if (from) {
        const result = await readPages<MessageRow>(
          (first, last) =>
            messagesQuery(signal)
              .gte('created_at', from.createdAt)
              .or(beforeFilter(oldest))
              .order('created_at')
              .order('id')
              .range(first, last) as unknown as Promise<Result<MessageRow[]>>,
        );
        if (signal.aborted) return null;
        if (result.error) return describeError(result.error, 'Could not load earlier messages.');
        remember(result.data ?? []);
        const page = (result.data ?? []).map(toMessage);
        setLoaded((current) => mergeEarlier(current, page, true, oldest.id));
        return null;
      }
      const { data, error: failure } = (await messagesQuery(signal)
        .or(beforeFilter(oldest))
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(0, MESSAGE_PAGE)) as Result<MessageRow[]>;
      if (signal.aborted) return null;
      if (failure) return describeError(failure, 'Could not load earlier messages.');
      const all = data ?? [];
      remember(all);
      const page = all.slice(0, MESSAGE_PAGE).reverse().map(toMessage);
      setLoaded((current) => mergeEarlier(current, page, all.length > MESSAGE_PAGE, oldest.id));
      return null;
    },
    [threadId, messagesQuery, remember],
  );

  const loadEarlier = useCallback(async () => {
    setLoadingEarlier(true);
    setEarlierError(null);
    try {
      setEarlierError(await readBefore(null));
    } catch (e) {
      setEarlierError(describeThrown(e, 'Could not load earlier messages.'));
    } finally {
      setLoadingEarlier(false);
    }
  }, [readBefore]);

  const reveal = useCallback(
    async (messageId: string): Promise<boolean> => {
      const signal = life.current?.signal;
      if (now.current.messages.some((m) => m.id === messageId)) return true;
      if (!signal || !now.current.earlier) return false;
      // A pressed notification brings the app back and asks for its message at
      // once: the catch-up already out usually has it. Asked for on its own, it
      // was a second read, and one answered first left the reader short of it.
      if (catchingUp.current) {
        let giveUp: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          catchingUp.current,
          new Promise<void>((resolve) => {
            giveUp = setTimeout(resolve, RETURN_WAIT_MS);
          }),
        ]);
        clearTimeout(giveUp);
        if (signal.aborted) return false;
        if (now.current.messages.some((m) => m.id === messageId)) return true;
      }
      setLoadingEarlier(true);
      try {
        const { data } = (await messagesQuery(signal)
          .eq('id', messageId)
          .maybeSingle()) as Result<MessageRow>;
        if (!data || signal.aborted) return false;
        const target = toMessage(data);
        const oldest = split(now.current.messages).confirmed[0];
        if (oldest && messageOrder(target, oldest) >= 0) return false;
        const problem = await readBefore(target);
        if (problem) setEarlierError(problem);
        return problem === null;
      } catch {
        return false;
      } finally {
        if (!signal.aborted) setLoadingEarlier(false);
      }
    },
    [messagesQuery, readBefore],
  );

  const send = useCallback(
    async (
      body: string,
      attachments: string[] = [],
      replyTo: string | null = null,
      identity?: string,
    ): Promise<string | null> => {
      if (!threadId || !memberId) {
        if (attachments.length) void deleteAttachments(attachments);
        return !threadId ? 'This conversation is gone.' : 'You are signed out.';
      }

      pendingCount.current += 1;
      const pendingId = `pending:${pendingCount.current}`;
      setLoaded((current) => ({
        ...current,
        messages: [
          ...current.messages,
          {
            id: pendingId,
            threadId,
            authorId: memberId,
            body,
            attachments,
            // The reader's own clock, only for the second this bubble exists.
            createdAt: new Date().toISOString(),
            removedAt: null,
            removedByAdmin: false,
            editedAt: null,
            replyTo,
            notice: null,
            linkPreview: null,
            sharedPostId: null,
            subjectId: null,
            pending: true,
          },
        ],
      }));

      // Bound the wait even if the SDK is waiting for a session before fetch.
      // This starts after uploads. Aborting cannot prove the insert rolled back.
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const deadline = new Promise<ReturnType<typeof unconfirmedSend>>((resolve) => {
        timer = setTimeout(() => {
          resolve(unconfirmedSend());
          controller.abort();
        }, 40_000);
      });
      const result = await Promise.race([
        sendMessage(
          threadId,
          memberId,
          body,
          attachments,
          replyTo,
          null,
          controller.signal,
          identity,
        ).catch(unconfirmedSend),
        deadline,
      ]);
      clearTimeout(timer);
      if (!result.ok) {
        // The undo: a bubble must never stay on screen having never been saved.
        setLoaded((current) => dropMessage(current, pendingId));
        // The insert may have committed before its response was lost. Keep
        // uploaded photos and reconcile via a read, never a second write.
        if ('unconfirmed' in result) recover();
        else if (attachments.length) void deleteAttachments(attachments);
        return result.error;
      }
      const saved = result.value;
      // Swap the pending bubble for the saved row, unless the live change
      // already brought that row in.
      setLoaded((current) =>
        current.messages.some((m) => m.id === saved.id)
          ? dropMessage(current, pendingId)
          : upsertMessage(dropMessage(current, pendingId), saved),
      );
      return null;
    },
    [threadId, memberId, recover],
  );

  const edit = useCallback(async (messageId: string, body: string): Promise<string | null> => {
    const result = await editMessage(messageId, body);
    if (!result.ok) return result.error;
    // Not optimistic, unlike sending: the live change brings the database's
    // row; this only stops the old words flashing back first.
    setLoaded((current) => ({
      ...current,
      messages: current.messages.map((message) =>
        message.id === messageId
          ? { ...message, body, editedAt: new Date().toISOString() }
          : message,
      ),
    }));
    return null;
  }, []);

  const remove = useCallback(async (messageId: string): Promise<string | null> => {
    const result = await removeMessage(messageId);
    if (!result.ok) return result.error;
    // The row is blanked by the function; the files go through the storage
    // API, which no SQL can reach — see 20260918200000. Best effort.
    const target = now.current.messages.find((message) => message.id === messageId);
    if (target && target.attachments.length > 0) void deleteAttachments(target.attachments);
    // Not optimistic: the sentence that replaces the body is the database's.
    setLoaded((current) => ({
      ...current,
      messages: current.messages.map((message) =>
        message.id === messageId
          ? { ...message, body: '', attachments: [], removedAt: new Date().toISOString() }
          : message,
      ),
    }));
    return null;
  }, []);

  return {
    thread,
    messages: loaded.messages,
    loading,
    error,
    stale,
    hasEarlier: loaded.earlier,
    loadingEarlier,
    earlierError,
    loadEarlier,
    reveal,
    reload,
    catchUp,
    returned,
    changed,
    roster,
    rereadThread,
    notify,
    reactions,
    keptOnly: fromDevice,
    send,
    edit,
    remove,
  };
}

/**
 * The conversation between the viewer and one other member, made if it is not
 * there.
 *
 * Returns the thread id so the caller can navigate straight to it. Calling it
 * twice is harmless — `direct_key` is unique and the function re-selects — so
 * the Message button does not have to guard against a double tap.
 */
export async function openDirect(memberId: string): Promise<ChatWriteResult<string>> {
  const { data, error } = (await getSupabase().rpc('chat_open_direct', {
    other: memberId,
  })) as Result<string>;
  if (error) return { ok: false, error: describeError(error, 'The conversation was not opened.') };
  if (!data) return { ok: false, error: 'The conversation was not opened.' };
  return { ok: true, value: data };
}

/**
 * What the row can be refused for, in the composer's words. The policy is
 * the membership and the thread; the two constraints are the row's own shape.
 * The composer stops the length and the count before sending, so reaching
 * either here means a second tab or an older build got past it.
 */
const MESSAGE_REFUSALS = {
  attempt: 'Your message was not sent.',
  refused: 'You cannot write in this conversation.',
  constraints: {
    chat_messages_check:
      'A message needs some words or a photograph, and at most 4,000 characters.',
    chat_messages_attachments_check: `Up to ${MAX_ATTACHMENTS} photographs on one message.`,
  },
};

// Keep the original files intact but retire their paths along with the
// token. A deleted message may have already lost its stored photographs.
function expiredSend() {
  return {
    ...unconfirmedSend(),
    error: 'Check the conversation first. Sending again will create a new message.',
  } as const;
}

function unconfirmedSend() {
  return {
    ok: false,
    unconfirmed: true,
    error: UNCONFIRMED_SEND,
  } as const;
}

/** Say something. The insert policy is what decides; this only asks. */
export function sendMessage(
  ...message: Parameters<typeof writeMessage>
): ReturnType<typeof writeMessage> {
  return trialOutcome(writeMessage(...message), 'message_sent', 'message_failed');
}

async function writeMessage(
  threadId: string,
  authorId: string,
  body: string,
  attachments: string[] = [],
  /** The message this one answers, drawn as a quote, or null. */
  replyTo: string | null = null,
  /** A post from a room to share, drawn as a card (shared-posts.ts). */
  sharedPostId: string | null = null,
  signal?: AbortSignal,
  identity = draftIdentity(`${authorId}:thread:${threadId}`),
): Promise<ChatWriteResult<ChatMessage>> {
  const pending = await pendingSend([
    identity,
    authorId,
    threadId,
    body,
    attachments,
    replyTo,
    sharedPostId,
  ]);
  if (!pending.current() || signal?.aborted) return unconfirmedSend();
  const previous = pending.read();
  const [token, started] = previous?.split('/') ?? [crypto.randomUUID(), String(Date.now())];
  const age = Date.now() - Number(started);
  if (!token || !Number.isFinite(age) || age < 0 || age > 86_400_000) {
    pending.clear();
    return expiredSend();
  }
  pending.write(`${token}/${started}`);
  const request = retrySend(
    (key, attemptSignal) => {
      if (!pending.current()) throw new Error('Session changed');
      const send = getSupabase()
        .rpc('chat_send_once', {
          sender: authorId,
          conversation: threadId,
          token: key,
          words: body,
          photos: attachments,
          reply: replyTo,
          shared: sharedPostId,
        })
        .select(MESSAGE_COLUMNS);
      send.abortSignal(attemptSignal);
      return send.single();
    },
    signal,
    token,
    !!previous,
  );
  holdBadgesFor(request, 'send');
  const result = await request;
  if (!result || !pending.current() || signal?.aborted) return unconfirmedSend();
  if (result.error?.code === '22023') {
    pending.clear();
    return expiredSend();
  }
  const { data, error, status } = result as Result<MessageRow> & { status?: number };
  if (data || (error && status && status < 500 && status !== 408) || error?.code === '57014')
    pending.clear();
  // A PostgreSQL cancellation rolls the transaction back. An HTTP timeout
  // alone cannot tell us whether the message was committed.
  if (error?.code === '57014')
    return {
      ok: false,
      error: 'The server timed out. Your message wasn’t sent. Please try again.',
    };
  if (status === 0 || status === 408 || (status !== undefined && status >= 500))
    return unconfirmedSend();
  if (error) return { ok: false, error: describeError(error, MESSAGE_REFUSALS) };
  if (!data) return unconfirmedSend();
  return { ok: true, value: toMessage(data) };
}

/**
 * Change the words of the reader's own message. `chat_edit_message` decides (author only, while
 * standing, not blank without photographs, not unchanged) and keeps the old words in chat_edits
 * for an administrator reading a report.
 */
export async function editMessage(messageId: string, body: string): Promise<ChatWriteResult<null>> {
  const { error } = await getSupabase().rpc('chat_edit_message', {
    message: messageId,
    new_body: body,
  });
  if (error) {
    return {
      ok: false,
      error: describeError(error, {
        attempt: 'Your edit was not saved.',
        refused: 'You can only edit your own message.',
        missing: 'This message is not there any more.',
      }),
    };
  }
  return { ok: true, value: null };
}

/**
 * Remove a message. The author's own, or anybody's if the caller is an
 * administrator — `chat_remove_message` decides and refuses in a sentence.
 */
export async function removeMessage(messageId: string): Promise<ChatWriteResult<null>> {
  const { error } = await getSupabase().rpc('chat_remove_message', { message: messageId });
  if (error) return { ok: false, error: describeError(error, 'The message was not removed.') };
  return { ok: true, value: null };
}
