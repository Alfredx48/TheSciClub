import { memo, useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { authorName } from '@/lib/chat/author-name';
import type { InitialPostReactions, ReactionRow, ReactionsState } from '@/lib/chat/reactions';
import type { SharedPost } from '@/lib/chat/shared-posts';
import type { ChatAuthor, ChatMessage } from '@/lib/chat/types';
import { MessageBubble, type Quote } from '@/routes/chat/message-bubble';
import { NoticeLine } from '@/routes/chat/notice-line';
import { ReactionBar } from '@/routes/chat/reaction-bar';

/**
 * The thread page's rows, drawn again only when something they show changed.
 *
 * A conversation with a hundred bubbles redraws on every message, read mark,
 * reaction and typing dot; without this every bubble redrew with it. Each row
 * takes plain values and one set of actions whose identity never changes, so
 * React's shallow comparison skips the rows nothing happened to. The actions
 * always call the page's newest handlers (no stale closures): they are looked
 * up when pressed, not when the row was drawn.
 */

/** What a row's controls do, by message id. The object itself never changes. */
export interface RowActions {
  quoteTap: (messageId: string) => void;
  edit: (messageId: string) => void;
  reply: (message: ChatMessage) => void;
  remove: (messageId: string) => void;
  report: (messageId: string) => void;
  block: (memberId: string, name: string) => void;
  showWho: (messageId: string) => void;
  toggleImportant: (messageId: string) => void;
}

/**
 * Actions that never change identity but always reach the latest `handlers`.
 * `handlers` is read through a ref the page sets after every commit, so a
 * press, which only happens after a commit, finds the newest ones.
 */
export function useRowActions(handlers: RowActions): RowActions {
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });
  return useMemo(
    () => ({
      quoteTap: (id) => {
        latest.current.quoteTap(id);
      },
      edit: (id) => {
        latest.current.edit(id);
      },
      reply: (message) => {
        latest.current.reply(message);
      },
      remove: (id) => {
        latest.current.remove(id);
      },
      report: (id) => {
        latest.current.report(id);
      },
      block: (memberId, name) => {
        latest.current.block(memberId, name);
      },
      showWho: (id) => {
        latest.current.showWho(id);
      },
      toggleImportant: (id) => {
        latest.current.toggleImportant(id);
      },
    }),
    [],
  );
}

const NO_ROWS: readonly ReactionRow[] = [];
const NO_TARGETS: ReadonlySet<string> = new Set();

interface Slice {
  state: ReactionsState;
  rows: readonly ReactionRow[];
  summary: InitialPostReactions | undefined;
  pending: boolean;
  unread: boolean | undefined;
  loadingTarget: boolean | undefined;
  failure: ReactionsState['failure'];
  error: string | null;
  loading: boolean;
  hasCounts: boolean;
  hasLoad: boolean;
}

function sameRows(a: readonly ReactionRow[], b: readonly ReactionRow[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * The screen's reaction state seen from one message: the same answers to
 * everything ReactionBar asks about that message, as an object that stays the
 * same while they do. The whole state is a new object on every render (and
 * `choose` changes with every new message), which would redraw every bubble.
 * Its functions go through `latest`, set after each commit, so they are the
 * newest when pressed.
 */
export function useReactionSlices(state: ReactionsState): (target: string) => ReactionsState {
  const latest = useRef(state);
  useLayoutEffect(() => {
    latest.current = state;
  });
  const stable = useMemo(
    () => ({
      choose: (target: string, emoji: Parameters<ReactionsState['choose']>[1]) =>
        latest.current.choose(target, emoji),
      reload: () => {
        latest.current.reload();
      },
      loadTarget: (target: string) => {
        latest.current.loadTarget?.(target);
      },
    }),
    [],
  );
  const cache = useRef(new Map<string, Slice>());
  // Grouped once per render rather than filtered once per bubble.
  const byTarget = useMemo(() => {
    const grouped = new Map<string, ReactionRow[]>();
    for (const row of state.rows) {
      const list = grouped.get(row.target_id);
      if (list) list.push(row);
      else grouped.set(row.target_id, [row]);
    }
    return grouped;
  }, [state.rows]);

  return (target: string) => {
    const rows = byTarget.get(target) ?? NO_ROWS;
    const summary = state.countsOf?.(target);
    const pending = state.pending.has(target);
    const unread = state.unread ? state.unread.has(target) : undefined;
    // Its own: a longer list reads one more target, not this one again.
    const loading = state.loading && unread !== false;
    const loadingTarget = state.loadingTargets ? state.loadingTargets.has(target) : undefined;
    const failure = state.failure?.target === target ? state.failure : null;
    const hasCounts = state.countsOf !== undefined;
    const hasLoad = state.loadTarget !== undefined;
    const old = cache.current.get(target);
    if (
      old &&
      sameRows(old.rows, rows) &&
      old.summary === summary &&
      old.pending === pending &&
      old.unread === unread &&
      old.loadingTarget === loadingTarget &&
      old.failure === failure &&
      old.error === state.error &&
      old.loading === loading &&
      old.hasCounts === hasCounts &&
      old.hasLoad === hasLoad
    ) {
      return old.state;
    }
    const sliced: ReactionsState = {
      rows,
      loading,
      error: state.error,
      failure,
      pending: pending ? new Set([target]) : NO_TARGETS,
      choose: stable.choose,
      reload: stable.reload,
      ...(state.unread ? { unread: unread ? new Set([target]) : NO_TARGETS } : {}),
      ...(hasCounts
        ? {
            countsOf: (asked: string) =>
              asked === target ? summary : latest.current.countsOf?.(asked),
          }
        : {}),
      ...(hasLoad ? { loadTarget: stable.loadTarget } : {}),
      ...(state.loadingTargets
        ? { loadingTargets: loadingTarget ? new Set([target]) : NO_TARGETS }
        : {}),
    };
    cache.current.set(target, {
      state: sliced,
      rows,
      summary,
      pending,
      unread,
      loadingTarget,
      failure,
      error: state.error,
      loading,
      hasCounts,
      hasLoad,
    });
    return sliced;
  };
}

export interface ThreadMessageProps {
  message: ChatMessage;
  /** Null for a removed member, and also while the name is still loading. */
  author: ChatAuthor | null;
  readerId: string | null;
  /** A pair whose other half has left: nothing to edit in or reply to. */
  gone: boolean;
  photosFirst: boolean;
  /** This message's slice of the reaction state (useReactionSlices); unused on a notice. */
  reactions: ReactionsState;
  sharedPost: SharedPost | null | undefined;
  receipt: string | null;
  /** The quoted message's heading and words, when this one answers another. */
  quoteName: string | null;
  quoteText: string | null;
  flash: boolean;
  editing: boolean;
  removing: boolean;
  reported: boolean;
  /** Marked Important: how many acknowledged, of how many asked; null if not. */
  importantAcknowledged: number | null;
  importantAsked: number;
  /** The reader may mark messages Important here. */
  canMarkImportant: boolean;
  actions: RowActions;
}

/** One message or notice line of the thread page, skipped when its props did not change. */
export const ThreadMessage = memo(function ThreadMessage({
  message,
  author,
  readerId,
  gone,
  photosFirst,
  reactions,
  sharedPost,
  receipt,
  quoteName,
  quoteText,
  flash,
  editing,
  removing,
  reported,
  importantAcknowledged,
  importantAsked,
  canMarkImportant,
  actions,
}: ThreadMessageProps) {
  const id = message.id;
  const mine = message.authorId === readerId;
  const onReport = useCallback(() => {
    actions.report(id);
  }, [actions, id]);
  const onEdit = useCallback(() => {
    actions.edit(id);
  }, [actions, id]);
  const onReply = useCallback(() => {
    actions.reply(message);
  }, [actions, message]);
  const onRemove = useCallback(() => {
    actions.remove(id);
  }, [actions, id]);
  const onShowWho = useCallback(() => {
    actions.showWho(id);
  }, [actions, id]);
  const onToggle = useCallback(() => {
    actions.toggleImportant(id);
  }, [actions, id]);
  const authorId = author?.id;
  const authorShown = author?.displayName;
  const onBlockAuthor = useCallback(() => {
    if (authorId !== undefined && authorShown !== undefined) actions.block(authorId, authorShown);
  }, [actions, authorId, authorShown]);
  const replyTo = message.replyTo;
  const quote = useMemo<Quote | null>(
    () =>
      replyTo && quoteName !== null && quoteText !== null
        ? { id: replyTo, name: quoteName, text: quoteText }
        : null,
    [replyTo, quoteName, quoteText],
  );
  const important = useMemo(
    () =>
      importantAcknowledged === null
        ? null
        : { acknowledged: importantAcknowledged, asked: importantAsked, onShowWho },
    [importantAcknowledged, importantAsked, onShowWho],
  );

  if (message.notice) {
    return (
      <NoticeLine
        message={message}
        notice={message.notice}
        who={mine ? 'You' : authorName(message.authorId, author, 'A deleted member')}
        addedYou={message.subjectId === readerId}
        // As on a bubble: somebody else's, and not a former member's.
        canReport={message.authorId !== null && message.authorId !== readerId}
        reported={reported}
        onReport={onReport}
      />
    );
  }

  return (
    <MessageBubble
      message={message}
      photosFirst={photosFirst}
      reactions={
        <ReactionBar
          target={id}
          what={message.body || (message.sharedPostId ? 'this shared post' : 'this photograph')}
          quoted={Boolean(message.body)}
          state={reactions}
          readerId={readerId}
        />
      }
      author={author}
      mine={mine}
      sharedPost={sharedPost}
      receipt={receipt}
      quote={quote}
      onQuoteTap={actions.quoteTap}
      flash={flash}
      // The author's own, standing, while there is a conversation
      // to edit in. chat_edit_message decides; this only asks.
      canEdit={!gone && mine && !message.pending}
      editing={editing}
      onEdit={onEdit}
      canReply={!gone && !message.pending}
      onReply={onReply}
      // Own messages only, even for an administrator: a thread they could reach as
      // one would not be private. See 20260918100000.
      canRemove={mine}
      onRemove={onRemove}
      removing={removing}
      // Somebody else's, and not a former member's: a report names
      // who wrote it, and they have already left the club.
      canReport={message.authorId !== null && message.authorId !== readerId && !message.pending}
      reported={reported}
      onReport={onReport}
      // Block, on somebody else's message while they are still a member.
      onBlock={author && author.id !== readerId && !message.pending ? onBlockAuthor : undefined}
      important={important}
      onToggleImportant={
        canMarkImportant && !message.pending && message.removedAt === null ? onToggle : undefined
      }
    />
  );
});
