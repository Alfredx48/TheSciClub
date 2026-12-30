import { markdownToPlain } from '@/lib/markdown';

/** How many of the post's first words have to be in the title. */
const OPENING_WORDS = 12;

/** The words alone, so bullets, line breaks and capitals make no difference. */
const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/**
 * Whether a post's words begin by saying its title again, as a pasted text's do: Home then
 * leaves them out under the title (2026-12-30).
 */
export function repeatsTitle(title: string, body: string): boolean {
  const opening = wordsOf(markdownToPlain(body)).slice(0, OPENING_WORDS);
  if (opening.length === 0) return false;
  return ` ${wordsOf(title).join(' ')} `.includes(` ${opening.join(' ')} `);
}
