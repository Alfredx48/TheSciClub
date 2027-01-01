import { findLinks } from '@/lib/links';
import { type MentionOrganization, splitMentions } from '@/lib/mentions';

/** LinkedText needs its own tap targets outside the link that opens the post. */
export function hasTitleLinks(title: string, organizations: readonly MentionOrganization[]) {
  return (
    findLinks(title).some((piece) => piece.kind === 'link') ||
    splitMentions(title, organizations).some((part) => part.kind !== 'text')
  );
}
