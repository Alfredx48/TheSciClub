import type { ChatAuthor } from '@/lib/chat/types';

/**
 * The name to draw for whoever wrote something (2026-12-12): their name; "…"
 * while their id is still being looked up, or the lookup failed; `gone` only
 * when there is no id. Deleting an account empties the id on everything its
 * member wrote (`on delete set null`), so an id is always a current member,
 * as Home's bylines already say (src/routes/home/topic-card.tsx). A slow
 * lookup used to read "Deleted member", and on a busy day the people in the
 * conversation showed as deleted.
 */
export function authorName(
  authorId: string | null | undefined,
  author: ChatAuthor | null | undefined,
  gone = 'Deleted member',
): string {
  if (author) return author.displayName;
  return authorId ? '…' : gone;
}
