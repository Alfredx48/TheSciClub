import { Fragment } from 'react';
import { Link } from 'react-router-dom';
import { authorName } from '@/lib/chat/author-name';
import { useChatAuthors } from '@/lib/chat/authors';
import { type MessageHit, snippetAround } from '@/lib/chat/message-search';
import { chatTime } from '@/lib/chat/time';
import { searchWords } from '@/lib/search';

/**
 * Messages a search found, newest first. Each opens its conversation on that
 * message, centred and lit (?message=, as a notification does).
 */
export function MessageResults({
  query,
  hits,
  searching,
  error,
  viewerId,
  titleOf,
  more = false,
  loadingMore = false,
  onMore,
  replace = false,
  onPick,
}: {
  query: string;
  hits: MessageHit[];
  searching: boolean;
  error: string | null;
  viewerId: string | null;
  /** The conversation's name over each hit; left out inside one conversation. */
  titleOf?: (threadId: string) => string;
  /** Older matches are there, read on with onMore. */
  more?: boolean;
  loadingMore?: boolean;
  onMore?: () => void;
  replace?: boolean;
  onPick?: () => void;
}) {
  const authors = useChatAuthors(hits.map((hit) => hit.authorId));
  if (error && hits.length === 0) {
    return <p className="py-4 text-center text-[0.875rem] text-grey leading-relaxed">{error}</p>;
  }
  if (hits.length === 0) {
    return searching ? (
      <Finding className="py-4" />
    ) : (
      <p role="status" className="py-4 text-center text-[0.875rem] text-grey leading-relaxed">
        No message says that.
      </p>
    );
  }
  return (
    <>
      {/* Still looking for the newest words typed: the last ones found stay. */}
      {searching ? <Finding className="pb-2" /> : null}
      <ul className="rounded-[14px] border border-line bg-paper px-3.5">
        {hits.map((hit) => {
          const name =
            hit.authorId === viewerId
              ? 'You'
              : authorName(hit.authorId, hit.authorId ? authors.get(hit.authorId) : null);
          return (
            <li key={hit.id} className="border-line border-b last:border-b-0">
              <Link
                to={{ pathname: `/chat/t/${hit.threadId}`, search: `?message=${hit.id}` }}
                replace={replace}
                onClick={onPick}
                className="block min-h-[44px] py-2.5"
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="min-w-0 truncate font-bold font-head text-[0.875rem] text-ink">
                    {titleOf ? titleOf(hit.threadId) : name}
                  </span>
                  <span className="flex-none text-[0.75rem] text-grey">
                    {chatTime(hit.createdAt)}
                  </span>
                </span>
                <span className="mt-0.5 block text-[0.84375rem] text-ink2 leading-[1.45] [overflow-wrap:anywhere]">
                  {titleOf ? <span className="font-semibold">{name}: </span> : null}
                  <Highlighted text={snippetAround(hit.body, query)} query={query} />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {/* A page that failed to come keeps what is shown, and its button. */}
      {error ? (
        <p className="mt-2 text-center text-[0.8125rem] text-grey leading-relaxed">{error}</p>
      ) : null}
      {more && onMore ? (
        loadingMore ? (
          <Finding className="pt-3" />
        ) : (
          <button
            type="button"
            onClick={onMore}
            className="mx-auto mt-2 flex min-h-[44px] items-center px-4 font-semibold text-[0.875rem] text-emphasis"
          >
            Show older messages
          </button>
        )
      ) : null}
    </>
  );
}

/** A turning ring and Finding messages…, while a search is out; bigger on a phone (the owner, 2026-11-19). */
function Finding({ className }: { className: string }) {
  return (
    <p
      role="status"
      className={`flex items-center justify-center gap-2.5 font-semibold text-[1.0625rem] text-ink2 md:gap-2 md:font-normal md:text-[0.875rem] md:text-grey ${className}`}
    >
      <span
        aria-hidden="true"
        className="h-5 w-5 flex-none rounded-full border-[2.5px] md:h-4 md:w-4 md:border-2 border-line border-t-emphasis border-r-emphasis motion-safe:animate-spin"
      />
      Finding messages…
    </p>
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The typed words marked where they start a word. */
function Highlighted({ text, query }: { text: string; query: string }) {
  const words = searchWords(query);
  if (words.length === 0) return <>{text}</>;
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(${words.map(escapeRegExp).join('|')})`, 'giu');
  // Keyed by where each piece starts in the text, which is unique and fixed.
  let at = 0;
  const parts = text.split(pattern).map((piece, index) => {
    const part = { start: at, piece, marked: index % 2 === 1 };
    at += piece.length;
    return part;
  });
  return (
    <>
      {parts.map(({ start, piece, marked }) =>
        marked ? (
          <mark key={start} className="rounded-[3px] bg-gold/35 px-px text-ink">
            {piece}
          </mark>
        ) : (
          <Fragment key={start}>{piece}</Fragment>
        ),
      )}
    </>
  );
}
