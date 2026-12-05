import { useEffect, useMemo, useState } from 'react';
import { cn } from '@/lib/utils';
import { useCanChange } from '@/routes/admin/can-change';
import {
  type ChangeComment,
  ChangeComments,
  type Commented,
  type Comments,
  CommentsProvider,
  firstName,
  isResolved,
  type Resolution,
  type Unanswered,
  unanswered,
  when,
} from './change-comments';
import { type Change, type ChangeLogData, weekKey, weekOfKey, weekTitle } from './change-log';

/**
 * Discussion (the owner, 2026-12-03: "highlight unanswered comments at the top of the admin
 * page for the user that has unanswered comments, not under changelog. Add a discussion section
 * where we have all comments, can filter unanswered, to who, by who").
 *
 * Every change that has comments, newest talk first, each with its comments open and a box to
 * answer in. A comment is to whoever made the change it is under, and by whoever wrote it, both
 * by first name as the database matches them (admin_comment_on_change).
 */

/** Where a change is now, as the change log lists it; or a week's summary. */
export type Where = 'tests' | 'staged' | 'main' | 'week';
export type Known = Commented & { where: Where };

async function readJson<T>(path: string): Promise<T | null> {
  try {
    const response = await fetch(path, { cache: 'no-store' });
    return response.ok ? ((await response.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Every change the change log knows, by key: what it is called, who made it, where it is. */
export function useKnownChanges(): ReadonlyMap<string, Known> | null {
  const [known, setKnown] = useState<ReadonlyMap<string, Known> | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([
      readJson<ChangeLogData>('/changes.json'),
      // What the test site lists now: this site's own list is as of its last build.
      readJson<{ waiting?: Change[] }>('/on-tests/on-tests.json'),
    ]).then(([log, tests]) => {
      if (!live) return;
      const found = new Map<string, Known>();
      const put = (change: Change, where: Where) => {
        found.set(change.key, {
          key: change.key,
          title: change.entry?.title ?? change.title,
          by: change.by,
          where,
        });
      };
      // The furthest along last, so a change listed twice is named where it is now.
      for (const change of [...(log?.waiting ?? []), ...(tests?.waiting ?? [])])
        put(change, 'tests');
      for (const change of log?.staged ?? []) put(change, 'staged');
      for (const release of log?.releases ?? [])
        for (const change of release.changes) put(change, 'main');
      // Each week's summary, talked about under it in Summary.
      for (const monday of Object.keys(log?.weeks ?? {})) {
        const key = weekKey(monday);
        found.set(key, { key, title: weekTitle(monday), by: '', where: 'week' });
      }
      setKnown(found);
    });
    return () => {
      live = false;
    };
  }, []);
  return known;
}

export interface DiscussionFilter {
  unansweredOnly: boolean;
  /** Whose change, by first name in small letters; null is anybody's. */
  to: string | null;
  /** Who wrote one of its comments, by first name in small letters; null is anybody. */
  by: string | null;
}

export const ALL_TALK: DiscussionFilter = { unansweredOnly: false, to: null, by: null };

export interface Thread {
  change: Known | (Commented & { where: null });
  comments: ChangeComment[];
  /** Set while its last comment waits for an answer. */
  waiting: Unanswered | null;
  /** Set while its comments are resolved: marked so, and nothing written since. */
  resolution: Resolution | null;
}

/** Who wrote a comment, by first name in small letters: the reader's own is theirs. */
const writer = (comment: ChangeComment, reader: string | null) =>
  comment.mine ? firstName(reader) : firstName(comment.author);

/**
 * The changes with comments that the filter asks for, the one talked about last first. A
 * comment under a change the log no longer lists is still shown, named as such.
 */
export function discussionThreads(
  byChange: ReadonlyMap<string, ChangeComment[]>,
  known: ReadonlyMap<string, Known>,
  reader: string | null,
  filter: DiscussionFilter,
  resolved: ReadonlyMap<string, Resolution> | null = null,
): Thread[] {
  const waiting = new Map(
    unanswered(byChange, known, reader, resolved).map((each) => [each.change.key, each]),
  );
  const threads: Thread[] = [];
  for (const [key, comments] of byChange) {
    if (comments.length === 0) continue;
    const change = known.get(key) ?? {
      key,
      title: 'A change the change log no longer lists',
      by: '',
      where: null,
    };
    const marked = resolved?.get(key);
    const thread = {
      change,
      comments,
      waiting: waiting.get(key) ?? null,
      resolution: marked && isResolved(comments, marked) ? marked : null,
    };
    if (filter.unansweredOnly && !thread.waiting) continue;
    if (filter.to !== null && firstName(change.by) !== filter.to) continue;
    if (filter.by !== null && !comments.some((c) => writer(c, reader) === filter.by)) continue;
    threads.push(thread);
  }
  const last = (thread: Thread) => thread.comments.at(-1)?.at ?? '';
  return threads.sort((a, b) => last(b).localeCompare(last(a)));
}

/** How many changes' comments wait on the reader to answer. */
export function forYouToAnswer(
  byChange: Comments['byChange'],
  known: ReadonlyMap<string, Known> | null,
  reader: string | null,
  resolved: ReadonlyMap<string, Resolution> | null = null,
): number {
  if (!known || byChange === null || byChange === 'reading') return 0;
  return unanswered(byChange, known, reader, resolved).filter((each) => each.yours).length;
}

/**
 * Above every part of the admin site, for whoever has comments to answer: how many, and the
 * way to them. Nothing is drawn while there are none.
 */
export function AnswerBanner({ count, onOpen }: { count: number; onOpen: () => void }) {
  if (count === 0) return null;
  return (
    <div
      role="status"
      className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-[14px] border-[1.6px] border-emphasis bg-tint px-3 py-2"
    >
      <p className="font-semibold text-[0.875rem] text-ink">
        {count === 1
          ? 'A comment on your change is waiting for your answer.'
          : `Comments on ${String(count)} of your changes are waiting for your answer.`}
      </p>
      <button
        type="button"
        onClick={onOpen}
        className="min-h-11 rounded-full bg-action px-4 font-bold text-[0.8125rem] text-white md:min-h-9"
      >
        Answer
      </button>
    </div>
  );
}

const WHERE: Record<Where, string> = {
  tests: 'On tests',
  staged: 'Staged',
  main: 'On main',
  week: 'Week summary',
};

const SELECT =
  'mt-1 block min-h-11 w-full rounded-[11px] border-[1.6px] border-line bg-paper px-2.5 font-normal text-[1rem] text-ink outline-none focus:border-emphasis md:min-h-9 md:text-[0.875rem]';

/** The name a first name in small letters is shown as. */
const shown = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

export function Discussion({
  comments,
  known,
  reader,
  filter,
  onFilter,
}: {
  comments: Comments;
  known: ReadonlyMap<string, Known> | null;
  reader: string | null;
  filter: DiscussionFilter;
  onFilter: (filter: DiscussionFilter) => void;
}) {
  const { byChange, resolved } = comments;
  const ready = known !== null && byChange !== null && byChange !== 'reading';
  const everything = useMemo(
    () => (ready ? discussionThreads(byChange, known, reader, ALL_TALK, resolved) : []),
    [ready, byChange, known, reader, resolved],
  );
  const threads = useMemo(
    () => (ready ? discussionThreads(byChange, known, reader, filter, resolved) : []),
    [ready, byChange, known, reader, filter, resolved],
  );
  // The names the filters offer: whoever made a change with comments, whoever wrote one.
  const me = firstName(reader);
  const makers = useMemo(
    () => [...new Set(everything.map((t) => firstName(t.change.by)).filter(Boolean))].sort(),
    [everything],
  );
  const writers = useMemo(
    () =>
      [...new Set(everything.flatMap((t) => t.comments.map((c) => writer(c, reader))))]
        .filter(Boolean)
        .sort(),
    [everything, reader],
  );

  if (byChange === null) {
    return <p className="py-3 text-[0.8125rem] text-grey">Comments could not be read.</p>;
  }
  if (!ready) return <p className="py-3 text-[0.8125rem] text-grey">Loading…</p>;

  // The two counts follow To and By, so they agree with the list below them.
  const counted = discussionThreads(
    byChange,
    known,
    reader,
    { ...filter, unansweredOnly: false },
    resolved,
  );
  const waitingCount = counted.filter((t) => t.waiting).length;
  const person = (name: string) => (name === me ? `${shown(name)} (you)` : shown(name));

  return (
    <div className="pt-3">
      <div className="mb-3 rounded-[14px] border border-line bg-paper px-3 py-2.5">
        <fieldset className="flex flex-wrap gap-2">
          <legend className="sr-only">Which comments</legend>
          {[
            { label: `All (${String(counted.length)})`, value: false },
            { label: `Unanswered (${String(waitingCount)})`, value: true },
          ].map((choice) => (
            <button
              key={choice.label}
              type="button"
              aria-pressed={filter.unansweredOnly === choice.value}
              onClick={() => {
                onFilter({ ...filter, unansweredOnly: choice.value });
              }}
              className={cn(
                'min-h-11 rounded-full border-[1.6px] px-3.5 font-semibold text-[0.8125rem] md:min-h-9',
                filter.unansweredOnly === choice.value
                  ? 'border-emphasis bg-tint text-ink'
                  : 'border-line bg-paper text-ink2',
              )}
            >
              {choice.label}
            </button>
          ))}
        </fieldset>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:max-w-[28rem]">
          <label className="font-semibold text-[0.75rem] text-ink2">
            To (whose change)
            <select
              value={filter.to ?? ''}
              onChange={(event) => {
                onFilter({ ...filter, to: event.target.value || null });
              }}
              className={SELECT}
            >
              <option value="">Anybody</option>
              {makers.map((name) => (
                <option key={name} value={name}>
                  {person(name)}
                </option>
              ))}
            </select>
          </label>
          <label className="font-semibold text-[0.75rem] text-ink2">
            By (who commented)
            <select
              value={filter.by ?? ''}
              onChange={(event) => {
                onFilter({ ...filter, by: event.target.value || null });
              }}
              className={SELECT}
            >
              <option value="">Anybody</option>
              {writers.map((name) => (
                <option key={name} value={name}>
                  {person(name)}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {threads.length === 0 ? (
        <p className="py-3 text-[0.8125rem] text-ink2">
          {everything.length === 0
            ? 'Nobody has commented on a change yet. Comment on one from the change log.'
            : 'No comments match these filters.'}
        </p>
      ) : (
        <CommentsProvider value={comments}>
          {/* Open talk, then what is resolved (the owner, 2026-12-04: "two sections. Open
              comments and resolved"). A comment written after it was resolved opens it again. */}
          {[
            { title: 'Open', list: threads.filter((t) => !t.resolution) },
            { title: 'Resolved', list: threads.filter((t) => t.resolution) },
          ].map(({ title, list }) =>
            list.length === 0 && title === 'Resolved' ? null : (
              <section key={title} aria-labelledby={`talk-${title}`} className="mb-5">
                <h2
                  id={`talk-${title}`}
                  className="mb-2 font-bold font-head text-[0.9375rem] text-ink"
                >
                  {title} ({String(list.length)})
                </h2>
                {list.length === 0 ? (
                  <p className="py-1 text-[0.8125rem] text-ink2">
                    Nothing open: every comment here is resolved.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {list.map((thread) => (
                      <ThreadCard
                        key={thread.change.key}
                        thread={thread}
                        me={me}
                        mayResolve={resolved !== null}
                        onResolve={comments.resolve}
                      />
                    ))}
                  </ul>
                )}
              </section>
            ),
          )}
        </CommentsProvider>
      )}
    </div>
  );
}

function ThreadCard({
  thread: { change, waiting, resolution },
  me,
  mayResolve,
  onResolve,
}: {
  thread: Thread;
  me: string;
  /** Resolving can be had: the database says which are resolved. */
  mayResolve: boolean;
  onResolve: Comments['resolve'];
}) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const canChange = useCanChange();
  const toggle = async () => {
    setBusy(true);
    setRefused(null);
    const problem = await onResolve(change.key, !resolution);
    setBusy(false);
    if (problem) setRefused(problem);
  };
  return (
    <li
      className={cn(
        'rounded-[14px] border bg-paper px-3 pt-2.5',
        waiting?.yours ? 'border-[1.6px] border-emphasis' : 'border-line',
      )}
    >
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[0.75rem] text-grey">
        {resolution ? (
          <span className="rounded-full border border-line px-1.5 py-px font-semibold text-[0.6875rem] text-grey">
            Resolved
            {resolution.by
              ? ` by ${resolution.by === 'You' || firstName(resolution.by) === me ? 'you' : resolution.by}`
              : ''}
            , {when(resolution.at)}
          </span>
        ) : waiting ? (
          <span
            className={cn(
              'rounded-full border px-1.5 py-px font-semibold text-[0.6875rem]',
              waiting.yours ? 'border-emphasis bg-tint text-ink' : 'border-line text-ink2',
            )}
          >
            {waiting.yours
              ? 'For you to answer'
              : waiting.waitingOn
                ? `Waiting on ${waiting.waitingOn}`
                : 'No answer yet'}
          </span>
        ) : (
          <span className="rounded-full border border-line px-1.5 py-px font-semibold text-[0.6875rem] text-grey">
            Answered
          </span>
        )}
        {change.by ? (
          <span>{firstName(change.by) === me ? 'Your change' : `${change.by}’s change`}</span>
        ) : null}
        {change.where ? <span>{WHERE[change.where]}</span> : null}
        <a
          href={
            weekOfKey(change.key)
              ? `/week/${weekOfKey(change.key) ?? ''}`
              : `/?view=changes&change=${change.key}`
          }
          className="font-semibold text-ink2 underline underline-offset-2 sm:ml-auto"
        >
          In the change log
        </a>
      </p>
      <div className="mt-1 flex items-start gap-3">
        <h3 className="min-w-0 flex-1 font-semibold text-[0.875rem] text-ink leading-[1.35]">
          {change.title}
        </h3>
        {mayResolve && canChange ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              void toggle();
            }}
            className={cn(
              'min-h-11 flex-none rounded-full border-[1.6px] px-3.5 font-semibold text-[0.8125rem] disabled:opacity-40 md:min-h-8',
              resolution ? 'border-ink2 bg-paper text-ink' : 'border-emphasis bg-paper text-ink',
            )}
          >
            {busy ? 'Saving…' : resolution ? 'Reopen' : 'Resolve'}
          </button>
        ) : null}
      </div>
      {refused ? (
        <p role="alert" className="mt-1 text-[0.8125rem] text-destructive">
          That was not saved: {refused}
        </p>
      ) : null}
      {/* A resolved one's comments stay a tap away, closed. */}
      <ChangeComments change={change} startOpen={!resolution} />
    </li>
  );
}
