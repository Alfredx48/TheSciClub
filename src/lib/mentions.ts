import { useEffect, useState } from 'react';
import { organizationHandles } from '@/lib/organization-handles';
import { readInBatches, readPages } from '@/lib/read-pages';
import { matchesSearch } from '@/lib/search';
import { onForgetSharedReads } from '@/lib/shared-reads';
import { getSupabase } from '@/lib/supabase';
import { isValidUsername } from '@/lib/usernames';

/**
 * @mentions in a room's posts (the owner, 2026-10-28; 20261029070000).
 *
 * The database finds the names in a post and tells those members; this finds
 * them the same way (private.mentioned_usernames), for the box's suggestions
 * and for the links in a post. A conversation suggests its own members
 * (the owner, 2026-10-29), though a mention there tells nobody more than the
 * message already does.
 */

/** An @name being typed at the caret: where its "@" is, and what follows, lowercased. */
export interface MentionQuery {
  start: number;
  text: string;
}

const AT_CARET = /(?:^|[^A-Za-z0-9_.@])@([A-Za-z0-9._]{0,20})$/;

export function mentionAt(text: string, caret: number): MentionQuery | null {
  const match = AT_CARET.exec(text.slice(0, caret));
  if (!match) return null;
  const typed = match[1] ?? '';
  return { start: caret - typed.length - 1, text: typed.toLowerCase() };
}

/** The words with `@username ` in place of what was typed, and where the caret goes. */
export function insertMention(
  text: string,
  caret: number,
  query: MentionQuery,
  username: string,
): { value: string; caret: number } {
  const after = text.slice(caret);
  const inserted = `@${username}${after.startsWith(' ') ? '' : ' '}`;
  const value = text.slice(0, query.start) + inserted + after;
  return { value, caret: query.start + inserted.length + (after.startsWith(' ') ? 1 : 0) };
}

export type MentionPiece =
  | { kind: 'text'; text: string }
  | { kind: 'mention'; text: string; username: string }
  | { kind: 'organization'; text: string; id: string };

/** An organization as an @mention knows it: by its full name (the owner, 2026-11-17). */
export interface MentionOrganization {
  id: string;
  name: string;
  handle?: string;
  earlierHandles?: string[];
}

/** As the database reads them: not inside a word or an address, a trailing "." or "_" left off. */
const MENTION = /(?<![A-Za-z0-9_.@])@([A-Za-z0-9._]+)/g;

type Names = { id: string; name: string; length: number }[];
/** What cannot come next: a longer word, or somebody's longer @name, as in "@norcal.maya". */
const GOES_ON = /^[._]*[A-Za-z0-9]/;
const namesRead = new WeakMap<readonly MentionOrganization[], Names>();

/** The organizations' names and @names in small letters, longest first: worked out once for each list. */
function namesOf(organizations: readonly MentionOrganization[]): Names {
  const known = namesRead.get(organizations);
  if (known) return known;
  const handles = organizationHandles(organizations);
  const read = organizations
    .flatMap(({ id, name, earlierHandles = [] }) =>
      [name.trim().toLowerCase(), handles.get(id) ?? '', ...earlierHandles].map((one) => ({
        id,
        name: one,
      })),
    )
    .map((one) => ({ ...one, length: one.name.length }))
    .filter(({ name }) => name !== '')
    .sort((a, b) => b.length - a.length);
  namesRead.set(organizations, read);
  return read;
}

/**
 * The text's @mentions: an organization by its @name ("@norcalsci") or its
 * full name ("@NorCal SCI"), longest first, case aside, not inside a word;
 * then @usernames.
 */
export function splitMentions(
  text: string,
  organizations: readonly MentionOrganization[] = [],
): MentionPiece[] {
  if (organizations.length === 0 || !text.includes('@')) return splitUsernames(text);
  const names = namesOf(organizations);
  const longest = Math.max(0, ...names.map(({ name }) => name.length));
  const pieces: MentionPiece[] = [];
  let from = 0;
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    if (at < from || /[A-Za-z0-9_.@]/.test(text[at - 1] ?? '')) continue;
    const rest = text.slice(at + 1, at + longest + 4).toLowerCase();
    const found = names.find(
      ({ name }) => rest.startsWith(name) && !GOES_ON.test(rest.slice(name.length)),
    );
    if (!found) continue;
    const end = at + 1 + found.length;
    pieces.push(...splitUsernames(text.slice(from, at)));
    pieces.push({ kind: 'organization', text: text.slice(at, end), id: found.id });
    from = end;
  }
  pieces.push(...splitUsernames(text.slice(from)));
  return pieces.filter((piece) => piece.kind !== 'text' || piece.text !== '');
}

function splitUsernames(text: string): MentionPiece[] {
  const pieces: MentionPiece[] = [];
  let at = 0;
  for (const match of text.matchAll(MENTION)) {
    const raw = match[1] ?? '';
    const username = raw.toLowerCase().replace(/(?<![._])[._]+$/, '');
    if (!isValidUsername(username)) continue;
    if (match.index > at) pieces.push({ kind: 'text', text: text.slice(at, match.index) });
    pieces.push({ kind: 'mention', text: `@${raw.slice(0, username.length)}`, username });
    at = match.index + 1 + username.length;
  }
  if (at < text.length) pieces.push({ kind: 'text', text: text.slice(at) });
  return pieces;
}

export function mentionedUsernames(text: string): string[] {
  return [
    ...new Set(
      splitMentions(text).flatMap((piece) => (piece.kind === 'mention' ? [piece.username] : [])),
    ),
  ];
}

/* ------------------------------------------------------------ suggesting */

export interface MentionCandidate {
  id: string;
  displayName: string;
  username: string;
  photoPath: string | null;
  photoAlt: string | null;
}

interface CandidateRow {
  id: string;
  display_name: string;
  username: string | null;
  photo_path: string | null;
  photo_alt: string | null;
}

let candidates: Promise<MentionCandidate[]> | null = null;

/**
 * The members Peers shows (browse_members), but not the viewer: read once.
 * One without an @name has an empty username. Empty if it fails, and asked
 * again.
 */
function loadPeers(): Promise<MentionCandidate[]> {
  candidates ??= (async () => {
    const supabase = getSupabase();
    const { data: session } = await supabase.auth.getSession();
    const me = session.session?.user.id ?? '';
    const { data, error } = await readPages<CandidateRow>((from, to) =>
      supabase
        .from('browse_members')
        .select('id, display_name, username, photo_path, photo_alt')
        .order('display_name')
        .order('id')
        .range(from, to),
    );
    if (error) throw new Error(error.message);
    return (data ?? [])
      .filter((row) => row.id !== me)
      .map((row) => ({
        id: row.id,
        displayName: row.display_name,
        username: row.username ?? '',
        photoPath: row.photo_path,
        photoAlt: row.photo_alt,
      }));
  })().catch(() => {
    candidates = null;
    return [];
  });
  return candidates;
}

/** Those with an @name, for @mentions: read when an "@" is first typed. */
export async function loadMentionCandidates(): Promise<MentionCandidate[]> {
  return (await loadPeers()).filter((member) => member.username !== '');
}

/**
 * Everybody, @name or not, to invite or connect by name (the owner,
 * 2026-11-06: a member without an @name could not be found).
 */
export function loadMemberChoices(): Promise<MentionCandidate[]> {
  return loadPeers();
}

/**
 * Where to look, as the box knows it (the owner, 2026-10-29): `among` keeps to
 * those members, as in a conversation; `first` puts those members ahead of
 * everybody else, as the people already in a topic are.
 */
export interface MentionScope {
  among?: readonly string[] | undefined;
  first?: readonly string[] | undefined;
}

/**
 * The best few for what was typed: @name first, then a word of the name.
 * Nothing until a first letter follows the "@" (the owner, 2026-10-29).
 */
export function suggestMentions(
  members: readonly MentionCandidate[],
  typed: string,
  max = 6,
  scope: MentionScope = {},
): MentionCandidate[] {
  const needle = typed.toLowerCase();
  if (needle === '') return [];
  const among = scope.among ? new Set(scope.among) : null;
  const first = new Set(scope.first ?? []);
  // The start of a word only (the owner, 2026-11-06): the @name, then a word
  // of the name, then a later part of the @name ("parakh" of pranav.parakh).
  const rank = (member: MentionCandidate): number => {
    if (member.username.startsWith(needle)) return 0;
    if (matchesSearch(member.displayName, [needle])) return 1;
    return matchesSearch(member.username, [needle]) ? 2 : -1;
  };
  return members
    .filter((member) => !among || among.has(member.id))
    .map((member) => ({ member, at: rank(member), near: first.has(member.id) ? 0 : 1 }))
    .filter(({ at }) => at >= 0)
    .sort((a, b) => a.near - b.near || a.at - b.at)
    .slice(0, max)
    .map(({ member }) => member);
}

/* -------------------------------------------------------------- linking */

/** Who an @name is, as chat_authors says: a link only where they have a profile. */
export interface MentionedMember {
  id: string;
  hasProfile: boolean;
}

const known = new Map<string, MentionedMember | null>();
let waiting = new Set<string>();
let flushing: Promise<void> | null = null;

export function resetMentions(): void {
  candidates = null;
  known.clear();
  waiting = new Set();
  flushing = null;
}
// At sign-out too, as the authors are.
onForgetSharedReads(resetMentions);

/** The names a screen's posts ask for in one read, a moment after they ask. */
function flush(): Promise<void> {
  flushing ??= new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  }).then(async () => {
    const names = [...waiting];
    waiting = new Set();
    flushing = null;
    // A failure leaves the names as words, and asks again next time.
    const { data, error } = await readInBatches<{
      id: string;
      username: string | null;
      has_profile: boolean;
    }>(names, (batch) =>
      getSupabase().from('chat_authors').select('id, username, has_profile').in('username', batch),
    ).catch(() => ({ data: null, error: { message: 'unread' } }));
    if (error) return;
    for (const name of names) known.set(name, null);
    for (const row of data ?? []) {
      if (row.username) {
        known.set(row.username.toLowerCase(), { id: row.id, hasProfile: row.has_profile });
      }
    }
  });
  return flushing;
}

/**
 * The members some words' @names point to, as another read brought them
 * (a conversation's messages embed them, 20261215200000), so nothing is
 * asked for them. A name found in the words and not among them is nobody;
 * past the database's 20 names a message, the rest are left to be asked.
 */
export function rememberMentions(
  words: readonly string[],
  rows: readonly { id: string; username: string | null; has_profile: boolean }[],
): void {
  for (const row of rows) {
    if (row.username) {
      const name = row.username.toLowerCase();
      known.set(name, { id: row.id, hasProfile: row.has_profile });
    }
  }
  for (const text of words) {
    const names = mentionedUsernames(text);
    if (names.length > 20) continue;
    for (const name of names) if (!known.has(name)) known.set(name, null);
  }
}

export async function resolveMentions(names: readonly string[]): Promise<void> {
  const wanted = names.filter((name) => !known.has(name));
  if (wanted.length === 0) return;
  for (const name of wanted) waiting.add(name);
  await flush();
}

/** The members behind the @names in some words, filling in as they arrive. */
export function useMentionedMembers(text: string): ReadonlyMap<string, MentionedMember> {
  const key = mentionedUsernames(text).sort().join(',');
  const [, setRead] = useState(0);

  useEffect(() => {
    if (!key) return;
    let live = true;
    void resolveMentions(key.split(',')).then(() => {
      if (live) setRead((n) => n + 1);
    });
    return () => {
      live = false;
    };
  }, [key]);

  const found = new Map<string, MentionedMember>();
  for (const name of key ? key.split(',') : []) {
    const member = known.get(name);
    if (member) found.set(name, member);
  }
  return found;
}
