import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { getSupabase } from './supabase';

/**
 * Comments under a change in the change log (the owner, 2026-11-30: "the ability to add
 * comments. Comments should ping the author on theSCIclub in a chat with a link to the comment
 * on admin").
 *
 * Kept in the club's database under the change's key (change_log_comments, 20261130210000), so
 * every administrator reads the same ones and a comment follows its change from tests to main.
 * The database also does the telling: whoever made the change, and whoever commented on it
 * before, gets a chat message from the one who wrote, with a link back here
 * (/comment/<the first eight of its id>, which site.tsx turns into ?view=changes&comment=<those>),
 * which the change log opens on (ChangeLog).
 *
 * The change log's own way to them (the owner, 2026-12-02: "add a section of unanswered
 * comments"): Unanswered comments, above its parts, lists each change whose last comment whoever
 * made the change has not answered, and opens the change log on it. The admin site on a Home
 * Screen cannot be opened by a link in a chat, so this is how a comment is reached from there.
 */
export interface ChangeComment {
  id: string;
  /** The change it is under. */
  key: string;
  /** Who wrote it, by the name they go by on the club; null if they have since left. */
  author: string | null;
  /** Written by whoever is reading. */
  mine: boolean;
  body: string;
  at: string;
}

/** What the database needs to know of a change to keep a comment and say whom it is about. */
export interface Commented {
  key: string;
  /** Its entry's title, or its commit's first line: said in the chat message. */
  title: string;
  /** Who made it, as the change log names them: the one told. */
  by: string;
}

/**
 * A change's comments marked resolved (the owner, 2026-12-04: "add a resolved button on the
 * comments discussion. We can have two sections. Open comments and resolved"), as of a time:
 * a comment written later opens them again (change_log_resolved, 20261204220000).
 */
export interface Resolution {
  /** Who resolved them, by the name they go by on the club; null if they have since left. */
  by: string | null;
  at: string;
}

export interface CommentStore {
  /** Every comment, oldest first. Null when the database could not say (no table yet, say). */
  load: () => Promise<ChangeComment[] | null>;
  /** Writes one. The comment and who was told of it in a chat; or a sentence if it was refused. */
  add: (
    change: Commented,
    body: string,
  ) => Promise<{ comment: ChangeComment; told: string[] } | string>;
  /** Takes back one of the reader's own. A sentence if it was refused. */
  remove: (id: string) => Promise<string | null>;
  /** The changes whose comments are resolved, by key; null when the database could not say. */
  loadResolved: () => Promise<Map<string, Resolution> | null>;
  /** Resolves a change's comments as of now, or opens them: when, or a sentence if refused. */
  resolve: (key: string, resolved: boolean) => Promise<{ at: string | null } | string>;
}

interface Refusal {
  message: string;
}

export const databaseComments: CommentStore = {
  async load() {
    const { data, error } = (await getSupabase().rpc('admin_change_log_comments')) as {
      data:
        | {
            id: string;
            change_key: string;
            author: string | null;
            mine: boolean;
            body: string;
            created_at: string;
          }[]
        | null;
      error: Refusal | null;
    };
    if (error || !data) return null;
    return data.map((row) => ({
      id: row.id,
      key: row.change_key,
      author: row.author,
      mine: row.mine,
      body: row.body,
      at: row.created_at,
    }));
  },
  async add(change, body) {
    const { data, error } = (await getSupabase().rpc('admin_comment_on_change', {
      change: change.key,
      words: body,
      title: change.title,
      made_by: change.by,
    })) as {
      data: { id: string; created_at: string; told: string[] | null }[] | null;
      error: Refusal | null;
    };
    const row = data?.[0];
    if (error || !row) return error?.message ?? 'The comment was not saved.';
    return {
      comment: {
        id: row.id,
        key: change.key,
        author: 'You',
        mine: true,
        body: body.trim(),
        at: row.created_at,
      },
      told: row.told ?? [],
    };
  },
  async remove(id) {
    const { error } = (await getSupabase().rpc('admin_delete_change_comment', {
      comment: id,
    })) as { error: Refusal | null };
    return error ? error.message : null;
  },
  async loadResolved() {
    const { data, error } = (await getSupabase().rpc('admin_change_log_resolved')) as {
      data: { change_key: string; resolved_by: string | null; resolved_at: string }[] | null;
      error: Refusal | null;
    };
    if (error || !data) return null;
    return new Map(
      data.map((row) => [row.change_key, { by: row.resolved_by, at: row.resolved_at }]),
    );
  },
  async resolve(key, resolved) {
    const { data, error } = (await getSupabase().rpc('admin_resolve_change', {
      change: key,
      resolved,
    })) as { data: string | null; error: Refusal | null };
    return error ? error.message : { at: data };
  },
};

/**
 * Whether a change's comments are resolved: marked so, and nothing written since. A change
 * with no comments is never resolved.
 */
export function isResolved(
  comments: readonly ChangeComment[],
  resolution: Resolution | null | undefined,
): boolean {
  const last = comments.at(-1);
  return Boolean(resolution && last && Date.parse(last.at) <= Date.parse(resolution.at));
}

/** The comment a link from a chat message asks for: its change, and the comment itself. */
export interface CommentFocus {
  key: string;
  comment: string | null;
}

export interface Comments {
  /** By change; being read; or null when they are not to be had, and nothing is drawn. */
  byChange: ReadonlyMap<string, ChangeComment[]> | 'reading' | null;
  add: (change: Commented, body: string) => Promise<{ told: string[] } | string>;
  remove: (comment: ChangeComment) => Promise<string | null>;
  /** Which changes' comments are marked resolved; null when that cannot be had (nothing is). */
  resolved: ReadonlyMap<string, Resolution> | null;
  /** Resolves a change's comments, or opens them. A sentence if it was refused. */
  resolve: (key: string, resolved: boolean) => Promise<string | null>;
  focus: CommentFocus | null;
}

const CommentsContext = createContext<Comments>({
  byChange: null,
  add: () => Promise.resolve('Comments are not available.'),
  remove: () => Promise.resolve('Comments are not available.'),
  resolved: null,
  resolve: () => Promise.resolve('Comments are not available.'),
  focus: null,
});

export const CommentsProvider = CommentsContext.Provider;

/** The comments for the whole change log: read once, then kept in step with what is written. */
export function useChangeComments(store: CommentStore, focus: CommentFocus | null): Comments {
  const [all, setAll] = useState<ChangeComment[] | 'reading' | null>('reading');
  const [resolved, setResolved] = useState<ReadonlyMap<string, Resolution> | null>(null);
  useEffect(() => {
    let live = true;
    void store.load().then((found) => {
      if (live) setAll(found);
    });
    void store.loadResolved().then((found) => {
      if (live) setResolved(found);
    });
    return () => {
      live = false;
    };
  }, [store]);

  const byChange = useMemo(() => {
    if (!Array.isArray(all)) return all;
    const found = new Map<string, ChangeComment[]>();
    for (const comment of all) found.set(comment.key, [...(found.get(comment.key) ?? []), comment]);
    return found;
  }, [all]);

  const add = useCallback(
    async (change: Commented, body: string) => {
      const result = await store.add(change, body);
      if (typeof result === 'string') return result;
      setAll((current) => (Array.isArray(current) ? [...current, result.comment] : current));
      return { told: result.told };
    },
    [store],
  );
  const remove = useCallback(
    async (comment: ChangeComment) => {
      const refused = await store.remove(comment.id);
      if (refused) return refused;
      setAll((current) =>
        Array.isArray(current) ? current.filter((other) => other.id !== comment.id) : current,
      );
      return null;
    },
    [store],
  );

  const resolve = useCallback(
    async (key: string, yes: boolean) => {
      const result = await store.resolve(key, yes);
      if (typeof result === 'string') return result;
      setResolved((current) => {
        const next = new Map(current ?? []);
        if (yes && result.at) next.set(key, { by: 'You', at: result.at });
        else next.delete(key);
        return next;
      });
      return null;
    },
    [store],
  );

  return useMemo(
    () => ({ byChange, add, remove, resolved, resolve, focus }),
    [byChange, add, remove, resolved, resolve, focus],
  );
}

const MOST = 2000;

export function when(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/Los_Angeles',
  });
}

function names(told: string[]): string {
  return told.length <= 2
    ? told.join(' and ')
    : `${told.slice(0, -1).join(', ')} and ${told.at(-1) ?? ''}`;
}

/** A change whose last comment is waiting for an answer. */
export interface Unanswered {
  change: Commented;
  /** The comment nobody has answered: the last one under the change. */
  comment: ChangeComment;
  /** How many comments the change has. */
  count: number;
  /** Whoever is reading made the change and somebody else wrote last: theirs to answer. */
  yours: boolean;
  /** Whose answer it waits for, by name; null when whoever made the change is the only writer. */
  waitingOn: string | null;
}

export const firstName = (name: string | null | undefined) =>
  name?.trim().split(/\s+/)[0]?.toLowerCase() ?? '';

/**
 * The changes whose comments are unanswered: the last comment is not by whoever made the
 * change, or they are the only one who has written under it. Their own answer, written last,
 * settles it. Who made a change and who wrote a comment are matched by first name, as the
 * database does to tell them (admin_comment_on_change); `reader` is who is reading, as the club
 * names them, for the comments that are their own. Those theirs to answer come first, then the
 * newest. A comment under a change the change log no longer lists is left out.
 */
export function unanswered(
  byChange: ReadonlyMap<string, ChangeComment[]>,
  changes: ReadonlyMap<string, Commented>,
  reader: string | null,
  /** Resolved ones wait for nobody. */
  resolved: ReadonlyMap<string, Resolution> | null = null,
): Unanswered[] {
  const me = firstName(reader);
  const found: Unanswered[] = [];
  for (const [key, comments] of byChange) {
    const change = changes.get(key);
    const last = comments.at(-1);
    if (!change || !last || isResolved(comments, resolved?.get(key))) continue;
    const maker = firstName(change.by);
    const makerReads = me !== '' && me === maker;
    const byMaker = (comment: ChangeComment) =>
      comment.mine ? makerReads : firstName(comment.author) === maker;
    const onlyMaker = comments.every(byMaker);
    if (byMaker(last) && !onlyMaker) continue;
    found.push({
      change,
      comment: last,
      count: comments.length,
      yours: makerReads && !last.mine,
      waitingOn: onlyMaker ? null : change.by,
    });
  }
  return found.sort(
    (a, b) => Number(b.yours) - Number(a.yours) || b.comment.at.localeCompare(a.comment.at),
  );
}

/**
 * A change's comments: closed, how many (or the offer to write the first); open, each with who
 * wrote it and when, then a box to write one. Drawn only once opened, as its prompts are.
 */
export function ChangeComments({
  change,
  startOpen = false,
}: {
  change: Commented;
  /** Open from the start: Discussion shows every change's comments. */
  startOpen?: boolean;
}) {
  const { byChange, add, remove, focus } = useContext(CommentsContext);
  // What was asked for, if it is this change: a link from a chat, or Unanswered comments. A
  // new one each time it is asked for, so asking again for the same comment shows it again.
  const asked = focus?.key === change.key ? focus : null;
  // A link to a comment opens them; a link to the change itself (Share) leaves them as they are.
  const [open, setOpen] = useState(startOpen || (asked !== null && asked.comment !== null));
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  // What happened to the last one written or taken back.
  const [said, setSaid] = useState<{ text: string; bad: boolean } | null>(null);

  // Asking for a comment opens its change's comments and brings it into view, once it is drawn.
  const wanted = asked?.comment ?? null;
  const ready = byChange !== null && byChange !== 'reading';
  useEffect(() => {
    if (!asked || !ready) return;
    if (asked.comment) setOpen(true);
    const show = () => {
      // All of the comments, with the box to answer in and its button, when a screen holds
      // them; of more than that, the comment asked for.
      const whole = document.getElementById(`comments-${change.key}`);
      const one = asked.comment ? document.getElementById(`comment-${asked.comment}`) : null;
      const fits = (whole?.getBoundingClientRect().height ?? 0) < window.innerHeight - 160;
      // A link to the change itself (its Share link) shows the change, from its title down.
      if (!asked.comment) {
        (whole?.closest('[id^="change-"]') ?? whole)?.scrollIntoView({ block: 'start' });
        return;
      }
      ((fits ? whole : one) ?? whole)?.scrollIntoView({ block: 'center' });
    };
    // At once, and again each time the page grows in its first seconds: the rows above get
    // their ticks, and their pictures load only once they are scrolled near, which pushed the
    // comment back out of view (2026-12-02). Until the reader moves the page themselves.
    const frame = requestAnimationFrame(show);
    const settled = setTimeout(show, 900);
    const growing = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(show);
    growing?.observe(document.body);
    const stop = () => {
      growing?.disconnect();
      clearTimeout(settled);
    };
    const enough = setTimeout(stop, 5000);
    const moved = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
    for (const kind of moved) window.addEventListener(kind, stop, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(enough);
      stop();
      for (const kind of moved) window.removeEventListener(kind, stop);
    };
  }, [asked, ready, change.key]);

  if (byChange === null || byChange === 'reading') return null;
  const comments = byChange.get(change.key) ?? [];

  const post = async () => {
    const body = words.trim();
    if (!body || busy) return;
    setBusy(true);
    setSaid(null);
    const result = await add(change, body);
    setBusy(false);
    if (typeof result === 'string') {
      setSaid({ text: `That comment was not saved: ${result}`, bad: true });
      return;
    }
    setWords('');
    setSaid({
      text:
        result.told.length > 0
          ? `Posted. ${names(result.told)} ${result.told.length === 1 ? 'was' : 'were'} told in a chat on the club.`
          : 'Posted. Nobody was told in a chat: nobody else is part of this change’s comments, or the message could not be sent.',
      bad: false,
    });
  };

  const takeBack = async (comment: ChangeComment) => {
    setSaid(null);
    const refused = await remove(comment);
    if (refused) setSaid({ text: `That comment was not taken back: ${refused}`, bad: true });
  };

  return (
    <details
      id={`comments-${change.key}`}
      open={open}
      className="scroll-mt-32"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      {/* The whole line is pressed, and on a phone it is as tall as a finger needs. */}
      <summary className="min-h-11 cursor-pointer content-center font-semibold text-[0.8125rem] text-ink2 md:min-h-8">
        {comments.length === 0
          ? 'Add a comment'
          : `${String(comments.length)} ${comments.length === 1 ? 'comment' : 'comments'}`}
      </summary>
      {open ? (
        <div className="mb-3 max-w-[38rem]">
          {comments.length > 0 ? (
            <ul className="mb-2.5 space-y-2">
              {comments.map((comment) => (
                <li
                  key={comment.id}
                  id={`comment-${comment.id}`}
                  className={cn(
                    'scroll-mt-32 rounded-[8px] border-line border-l-[3px] bg-canvas px-2.5 py-1.5',
                    comment.id === wanted && 'border-emphasis bg-tint',
                  )}
                >
                  <p className="flex flex-wrap items-baseline gap-x-2 text-[0.75rem] text-grey">
                    <span className="font-semibold text-ink">
                      {comment.mine ? 'You' : (comment.author ?? 'A former administrator')}
                    </span>
                    <span>{when(comment.at)}</span>
                    {comment.mine ? (
                      <button
                        type="button"
                        onClick={() => {
                          void takeBack(comment);
                        }}
                        className="ml-auto font-semibold text-ink2 underline underline-offset-2"
                      >
                        Delete
                      </button>
                    ) : null}
                  </p>
                  {/* As typed, line breaks and all. */}
                  <p className="mt-0.5 whitespace-pre-line break-words text-[0.8125rem] text-ink leading-[1.45]">
                    {comment.body}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
          <label className="block font-semibold text-[0.75rem] text-ink2">
            {comments.length === 0 ? 'Your comment' : 'Add a comment'}
            <textarea
              value={words}
              maxLength={MOST}
              rows={3}
              onChange={(event) => {
                setWords(event.target.value);
              }}
              className="mt-1 block w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 font-normal text-[1rem] text-ink leading-[1.4] outline-none focus:border-emphasis md:text-[0.875rem]"
            />
          </label>
          <p className="mt-1 text-[0.75rem] text-ink2 leading-[1.45]">
            Every administrator can read comments.{' '}
            {change.by
              ? `${change.by}, and anyone who has commented here, gets`
              : 'Anyone who has commented here gets'}{' '}
            a chat message on The SCI Club with a link to yours.
          </p>
          <button
            type="button"
            disabled={busy || words.trim() === ''}
            onClick={() => {
              void post();
            }}
            className="mt-2 min-h-11 rounded-full bg-action px-5 font-bold text-[0.875rem] text-white disabled:opacity-40 md:min-h-9"
          >
            {busy ? 'Posting…' : 'Post comment'}
          </button>
          {said ? (
            <p
              role={said.bad ? 'alert' : 'status'}
              className={cn(
                'mt-1.5 text-[0.8125rem] leading-[1.45]',
                said.bad ? 'text-destructive' : 'text-ink2',
              )}
            >
              {said.text}
            </p>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}
