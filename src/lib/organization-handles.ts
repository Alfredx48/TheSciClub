/**
 * An organization's @name: "NorCal SCI" is @norcalsci. The database keeps them
 * (20261229213000), so that an editor can choose another and no member can
 * take one. Where it does not have them yet, they are worked out here for the
 * whole list, by the rule of private.handle_from_name.
 */

const LONGEST = 24;
/** Not worth a place in a short name, nor to end one with. */
const LEFT_OUT = new Set(['inc', 'llc']);
const NO_ENDING = new Set(['of', 'and', 'for', 'at', 'in', 'a', 'to', 'the', 'with']);

const plain = (words: string) =>
  words
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase();

/** The words of a name that make its @name, the ones in brackets apart. */
function wordsOf(name: string): string[] {
  const words = plain(name.replace(/\(.*?\)/g, ' ').replace(/^\s*the\s+/i, ''))
    .split(/[^a-z0-9]+/)
    .filter((word) => word && !LEFT_OUT.has(word));
  return words.length > 0
    ? words
    : plain(name)
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
}

/** As many whole words as fit. */
function fitted(words: readonly string[], longest: number): string {
  const kept: string[] = [];
  for (const word of words) {
    if (kept.join('').length + word.length > longest) break;
    kept.push(word);
  }
  while (kept.length > 1 && NO_ENDING.has(kept.at(-1) ?? '')) kept.pop();
  return kept.join('') || (words[0] ?? '').slice(0, longest);
}

/** The short name it gives in brackets, as in "(GLASA)", where its whole name does not fit. */
function shortNameOf(name: string, words: readonly string[]): string | undefined {
  if (words.join('').length <= LONGEST) return undefined;
  return /\(([A-Z]{3,12})\)/.exec(name)?.[1]?.toLowerCase();
}

/** One for each, no two the same: a name that is taken gets more of its words, then a number. */
export function organizationHandles(
  organizations: readonly { id: string; name: string; handle?: string }[],
): Map<string, string> {
  const taken = new Set<string>();
  const handles = new Map<string, string>();
  for (const { id, handle } of organizations) {
    if (handle === undefined) continue;
    taken.add(handle);
    handles.set(id, handle);
  }
  for (const { id, name } of organizations.toSorted((a, b) => a.name.localeCompare(b.name))) {
    if (handles.has(id)) continue;
    const words = wordsOf(name);
    let handle = shortNameOf(name, words) ?? fitted(words, LONGEST);
    if (taken.has(handle)) handle = fitted(words, LONGEST * 2);
    const base = handle;
    for (let n = 2; taken.has(handle); n++) handle = `${base}${n}`;
    taken.add(handle);
    handles.set(id, handle);
  }
  return handles;
}
