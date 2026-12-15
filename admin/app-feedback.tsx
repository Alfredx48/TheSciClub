import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FilterChip } from '@/components/filter-sheet-shell';
import { useCanChange } from '@/routes/admin/can-change';
import type { Change, ChangeLogData } from './change-log';
import { type Fix, type FixLog, fixOf, resolvedReply, told } from './feedback-fix';
import { AppLink, linkClass, when } from './invite-log';
import { ShareLink } from './share-link';
import { getSupabase } from './supabase';

/**
 * admin.thesciclub.com › App feedback (the owner, 2026-12-03): "all app feedback and be able to
 * triage them. Specify a priority. Also respond to them instead of having to go back in the app.
 * When it has been marked as resolved it should update the thread in the app with details as to
 * when the fix is available on web and when in the app store."
 *
 * Every topic of the App Feedback room (20261204130000), with a status and a priority. A reply
 * here is a reply in the topic, by the administrator, notified as any. Resolving names the change
 * that fixed it, from the change log, and posts when that is on the website and in the App
 * Store (feedback-fix.ts); what is still to come is posted later by a scheduled job
 * (scripts/feedback-fix-updates.mjs).
 *
 * Assigned (the owner, 2026-12-05: "Add an ability to assign app feedback to people. If assigned
 * they get a message."): each can be given to one administrator, who is told in a chat on the
 * club with a link back here, /feedback/ and the first eight of its id (20261205200000).
 */

type Status = 'new' | 'planned' | 'in_progress' | 'resolved' | 'closed';
type Priority = 'urgent' | 'high' | 'normal' | 'low';

const STATUS_LABEL: Record<Status, string> = {
  new: 'New',
  planned: 'Planned',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed, no fix',
};

const PRIORITY_LABEL: Record<Priority, string> = {
  urgent: 'Urgent',
  high: 'High',
  normal: 'Normal',
  low: 'Low',
};

/** Urgent first, then high; feedback nobody has given a priority yet before normal. */
const PRIORITY_RANK: Record<Priority | 'none', number> = {
  urgent: 0,
  high: 1,
  none: 2,
  normal: 3,
  low: 4,
};

interface Feedback {
  topic_id: string;
  room_id: string;
  title: string;
  created_at: string;
  last_post_at: string;
  reply_count: number;
  author_id: string | null;
  author_name: string | null;
  body: string | null;
  attachments: string[] | null;
  last_by_admin: boolean;
  status: Status;
  priority: Priority | null;
  fix_key: string | null;
  fix_title: string | null;
  resolved_at: string | null;
  resolved_by_name: string | null;
  web_told_at: string | null;
  app_told_at: string | null;
  app_version: string | null;
}

interface Post {
  post_id: string;
  created_at: string;
  author_id: string | null;
  author_name: string | null;
  by_admin: boolean;
  body: string;
  attachments: string[] | null;
  removed: boolean;
}

/** Who a piece of feedback is assigned to (admin_app_feedback_assigned). */
interface Assigned {
  topic_id: string;
  assigned_to: string;
  assigned_name: string;
  mine: boolean;
  assigned_at: string | null;
  assigned_by_name: string | null;
}

/** An administrator feedback can be assigned to (admin_app_feedback_people). */
interface Person {
  member_id: string;
  name: string;
  me: boolean;
}

type Show = 'open' | 'mine' | 'reply' | 'resolved' | 'closed' | 'all';

const SHOW: { value: Show; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'mine', label: 'Assigned to you' },
  { value: 'reply', label: 'Needs a reply' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
];

const isOpen = (f: Feedback) => f.status !== 'resolved' && f.status !== 'closed';

function shown(
  list: readonly Feedback[],
  show: Show,
  assigned: ReadonlyMap<string, Assigned>,
): Feedback[] {
  const kept = list.filter((f) =>
    show === 'all'
      ? true
      : show === 'open'
        ? isOpen(f)
        : show === 'mine'
          ? isOpen(f) && assigned.get(f.topic_id)?.mine === true
          : show === 'reply'
            ? isOpen(f) && !f.last_by_admin
            : f.status === show,
  );
  if (show !== 'open' && show !== 'reply' && show !== 'mine') return kept;
  return [...kept].sort(
    (a, b) =>
      PRIORITY_RANK[a.priority ?? 'none'] - PRIORITY_RANK[b.priority ?? 'none'] ||
      b.created_at.localeCompare(a.created_at),
  );
}

const SELECT =
  'min-h-11 rounded-[11px] border-[1.6px] border-line bg-paper px-2.5 text-[0.875rem] text-ink outline-none focus:border-emphasis';
const BUTTON =
  'min-h-11 rounded-full bg-action px-4 font-bold font-head text-[0.875rem] text-white hover:bg-action-hi disabled:opacity-40';
const QUIET =
  'min-h-11 rounded-full px-3 font-bold font-head text-[0.875rem] text-emphasis hover:bg-tint disabled:opacity-40';
const TEXTAREA =
  'block w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 text-[0.9375rem] text-ink leading-[1.45] outline-none focus:border-emphasis';

async function rpcError<T>(
  call: PromiseLike<{ data: T; error: { message: string } | null }>,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const { data, error } = await call;
    return error ? { ok: false, error: error.message } : { ok: true, data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the database.' };
  }
}

export function AppFeedbackSection() {
  const [list, setList] = useState<Feedback[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [show, setShow] = useState<Show>('open');
  const [openId, setOpenId] = useState<string | null>(null);
  // Who has which, and who can be given one. Null until read, and when the database cannot say
  // yet: the rest of the screen works without it.
  const [assigned, setAssigned] = useState<Assigned[] | null>(null);
  const [people, setPeople] = useState<Person[] | null>(null);

  const load = useCallback(async () => {
    const [result, whose] = await Promise.all([
      rpcError(getSupabase().rpc('admin_app_feedback')),
      rpcError(getSupabase().rpc('admin_app_feedback_assigned')),
    ]);
    if (whose.ok) setAssigned((whose.data as Assigned[] | null) ?? []);
    if (result.ok) {
      setList((result.data as Feedback[] | null) ?? []);
      setError(null);
    } else {
      setError(result.error);
    }
  }, []);
  useEffect(() => {
    void load();
    void rpcError(getSupabase().rpc('admin_app_feedback_people')).then((result) => {
      if (result.ok) setPeople((result.data as Person[] | null) ?? []);
    });
  }, [load]);

  const whose = useMemo(() => new Map((assigned ?? []).map((a) => [a.topic_id, a])), [assigned]);
  const all = list ?? [];
  const items = shown(all, show, whose);
  const open = all.filter(isOpen);
  const unanswered = open.filter((f) => !f.last_by_admin).length;
  const unsorted = open.filter((f) => f.status === 'new').length;
  const mine = open.filter((f) => whose.get(f.topic_id)?.mine).length;

  // Here by the link in the chat message that said it was assigned (/feedback/ and the first
  // eight of its id, site.tsx): open that one, once, whatever its status.
  const [params] = useSearchParams();
  const linked = params.get('feedback');
  const led = useRef(false);
  const [bringUp, setBringUp] = useState<string | null>(null);
  useEffect(() => {
    if (!linked || led.current || !list) return;
    led.current = true;
    const found = list.find((f) => f.topic_id.startsWith(linked.toLowerCase()));
    if (!found) return;
    setShow(isOpen(found) ? 'open' : 'all');
    setOpenId(found.topic_id);
    setBringUp(found.topic_id);
  }, [linked, list]);
  // Once it is on the page, bring it to the top.
  useEffect(() => {
    if (!bringUp) return;
    document.getElementById(`feedback-row-${bringUp}`)?.scrollIntoView({ block: 'start' });
    setBringUp(null);
  }, [bringUp]);

  return (
    <>
      <div className="mt-4">
        <h2 className="font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]">
          App feedback
        </h2>
        <p className="mt-1 mb-2 text-[0.75rem] text-grey leading-[1.45]">
          Every post in the App Feedback room. Open ones are sorted by priority (not set comes
          before Normal), then newest. “Needs a reply” means a member wrote last. Replies you write
          here appear in the thread under your name. Resolving one tells the member when the fix is
          on the website and in the App Store.
        </p>
        {list ? (
          <p className="mb-2 text-[0.8125rem] text-ink2">
            {String(open.length)} open · {String(unsorted)} new · {String(unanswered)}{' '}
            {unanswered === 1 ? 'needs' : 'need'} a reply
            {assigned ? ` · ${String(mine)} assigned to you` : ''}
          </p>
        ) : null}
      </div>
      <fieldset className="mb-2 flex flex-wrap gap-1.5">
        <legend className="sr-only">Show</legend>
        {SHOW.filter((choice) => choice.value !== 'mine' || assigned !== null).map((choice) => (
          <FilterChip
            key={choice.value}
            label={choice.label}
            on={show === choice.value}
            onClick={() => {
              setShow(choice.value);
            }}
          />
        ))}
      </fieldset>
      <div className="overflow-hidden rounded-[14px] border border-line bg-paper">
        {error ? (
          <p role="alert" className="p-3 text-[0.8125rem] text-destructive">
            {error}
          </p>
        ) : list === null ? (
          <p role="status" className="p-3 text-[0.8125rem] text-grey">
            Loading…
          </p>
        ) : items.length === 0 ? (
          <p className="p-3 text-[0.8125rem] text-grey">Nothing here.</p>
        ) : (
          <ul>
            {items.map((item) => (
              <FeedbackRow
                key={item.topic_id}
                item={item}
                assigned={whose.get(item.topic_id) ?? null}
                people={assigned ? people : null}
                open={openId === item.topic_id}
                onToggle={() => {
                  setOpenId((id) => (id === item.topic_id ? null : item.topic_id));
                }}
                onChanged={load}
              />
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function Badge({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone: 'plain' | 'strong' | 'warn' | 'outline';
}) {
  const color =
    tone === 'warn'
      ? 'bg-destructive-fill text-white'
      : tone === 'strong'
        ? 'bg-emphasis text-white'
        : tone === 'outline'
          ? 'bg-paper text-emphasis ring-[1.6px] ring-emphasis ring-inset'
          : 'bg-tint text-emphasis';
  return (
    <span className={`rounded-full px-2 py-0.5 font-bold text-[0.6875rem] ${color}`}>
      {children}
    </span>
  );
}

function FeedbackRow({
  item,
  assigned,
  people,
  open,
  onToggle,
  onChanged,
}: {
  item: Feedback;
  assigned: Assigned | null;
  people: Person[] | null;
  open: boolean;
  onToggle: () => void;
  onChanged: () => Promise<void>;
}) {
  const panel = `feedback-${item.topic_id}`;
  return (
    <li
      id={`feedback-row-${item.topic_id}`}
      className="scroll-mt-2 border-line border-b last:border-b-0"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={onToggle}
        className="block w-full px-3 py-2.5 text-left hover:bg-tint/50"
      >
        <span className="flex flex-wrap items-center gap-1.5">
          <b className="mr-1 font-bold text-[0.9375rem] text-ink [overflow-wrap:anywhere]">
            {item.title}
          </b>
          <Badge tone={item.status === 'new' ? 'strong' : 'plain'}>
            {STATUS_LABEL[item.status]}
          </Badge>
          {item.priority ? (
            <Badge tone={item.priority === 'urgent' ? 'warn' : 'plain'}>
              {PRIORITY_LABEL[item.priority]}
            </Badge>
          ) : null}
          {isOpen(item) && !item.last_by_admin ? <Badge tone="plain">Needs a reply</Badge> : null}
          {assigned ? (
            <Badge tone={assigned.mine && isOpen(item) ? 'outline' : 'plain'}>
              {assigned.mine ? 'Assigned to you' : `Assigned to ${assigned.assigned_name}`}
            </Badge>
          ) : null}
        </span>
        <span className="mt-0.5 block text-[0.75rem] text-grey">
          {item.author_name ?? 'A member no longer in the club'} · {when(item.created_at)} ·{' '}
          {item.reply_count === 1 ? '1 reply' : `${String(item.reply_count)} replies`}
          {item.attachments?.length
            ? ` · ${item.attachments.length === 1 ? '1 screenshot' : `${String(item.attachments.length)} screenshots`}`
            : ''}
        </span>
        {item.body && !open ? (
          <span className="mt-1 line-clamp-2 block text-[0.8125rem] text-ink2 leading-[1.45]">
            {item.body}
          </span>
        ) : null}
      </button>
      {open ? (
        <div id={panel} className="border-line border-t bg-tint/40 px-3 pt-2.5 pb-3">
          <FeedbackDetail item={item} assigned={assigned} people={people} onChanged={onChanged} />
        </div>
      ) : null}
    </li>
  );
}

function FeedbackDetail({
  item,
  assigned,
  people,
  onChanged,
}: {
  item: Feedback;
  assigned: Assigned | null;
  /** Who it can be assigned to; null when the database cannot say, and then nothing is offered. */
  people: Person[] | null;
  onChanged: () => Promise<void>;
}) {
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // What the last assigning did: who has it, and whether they were told.
  const [assignedNote, setAssignedNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState('');
  const [resolving, setResolving] = useState(false);
  const canChange = useCanChange();

  const loadPosts = useCallback(async () => {
    const result = await rpcError(
      getSupabase().rpc('admin_app_feedback_posts', { p_topic: item.topic_id }),
    );
    if (result.ok) setPosts((result.data as Post[] | null) ?? []);
    else setProblem(result.error);
  }, [item.topic_id]);
  useEffect(() => {
    void loadPosts();
  }, [loadPosts]);

  const triage = async (status: Status, priority: Priority | null) => {
    setBusy(true);
    setProblem(null);
    const result = await rpcError(
      getSupabase().rpc('admin_triage_app_feedback', {
        p_topic: item.topic_id,
        p_status: status,
        p_priority: priority,
      }),
    );
    if (!result.ok) setProblem(result.error);
    await onChanged();
    setBusy(false);
  };

  const assign = async (member: string | null) => {
    setBusy(true);
    setProblem(null);
    setAssignedNote(null);
    const result = await rpcError(
      getSupabase().rpc('admin_assign_app_feedback', { p_topic: item.topic_id, p_member: member }),
    );
    if (result.ok) {
      const rows = result.data as { assigned_name: string | null; told: boolean }[] | null;
      const row = Array.isArray(rows) ? rows[0] : rows;
      const name = row?.assigned_name ?? null;
      setAssignedNote(
        member === null
          ? 'Not assigned to anybody now. Nobody was told.'
          : people?.find((p) => p.member_id === member)?.me
            ? 'Assigned to you.'
            : row?.told
              ? `Assigned. ${name ?? 'They'} was told in a chat on The SCI Club, with a link to this feedback.`
              : `Assigned, but ${name ?? 'they'} could not be told in a chat. Tell them yourself.`,
      );
    } else {
      setProblem(result.error);
    }
    await onChanged();
    setBusy(false);
  };

  const sendReply = async () => {
    setBusy(true);
    setProblem(null);
    const result = await rpcError(
      getSupabase().rpc('admin_reply_app_feedback', { p_topic: item.topic_id, p_body: reply }),
    );
    if (result.ok) {
      setReply('');
      await Promise.all([loadPosts(), onChanged()]);
    } else {
      setProblem(result.error);
    }
    setBusy(false);
  };

  return (
    <>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-[0.75rem] text-grey">
          Status
          <select
            className={`${SELECT} mt-1 block`}
            value={item.status}
            disabled={busy || !canChange}
            onChange={(event) => {
              const next = event.target.value as Status;
              if (next === 'resolved') setResolving(true);
              else void triage(next, item.priority);
            }}
          >
            {(Object.keys(STATUS_LABEL) as Status[]).map((status) => (
              <option key={status} value={status}>
                {STATUS_LABEL[status]}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[0.75rem] text-grey">
          Priority
          <select
            className={`${SELECT} mt-1 block`}
            value={item.priority ?? ''}
            disabled={busy || !canChange || item.status === 'resolved'}
            onChange={(event) => {
              void triage(item.status, (event.target.value || null) as Priority | null);
            }}
          >
            <option value="">Not set</option>
            {(Object.keys(PRIORITY_LABEL) as Priority[]).map((priority) => (
              <option key={priority} value={priority}>
                {PRIORITY_LABEL[priority]}
              </option>
            ))}
          </select>
        </label>
        {people ? (
          <label className="text-[0.75rem] text-grey">
            Assigned to
            <select
              className={`${SELECT} mt-1 block max-w-[14rem]`}
              value={assigned?.assigned_to ?? ''}
              disabled={busy || !canChange}
              onChange={(event) => {
                void assign(event.target.value || null);
              }}
            >
              <option value="">Nobody</option>
              {/* Somebody who had it and is no longer an administrator stays named until changed. */}
              {assigned && !people.some((p) => p.member_id === assigned.assigned_to) ? (
                <option value={assigned.assigned_to} disabled>
                  {assigned.assigned_name}
                </option>
              ) : null}
              {people.map((person) => (
                <option key={person.member_id} value={person.member_id}>
                  {person.name}
                  {person.me ? ' (you)' : ''}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <span className="mb-1 ml-auto flex flex-wrap items-center justify-end gap-x-3 text-[0.8125rem] sm:mb-3">
          {/* A link to this feedback, to send in a chat (the owner, 2026-12-14): the same short
              address the assigning chat message carries (site.tsx, /feedback/). */}
          <ShareLink
            url={`${window.location.origin}/feedback/${item.topic_id.slice(0, 8)}`}
            title={item.title}
            label={`Share a link to this feedback: ${item.title}`}
            byHandClassName="order-last basis-full"
            look="text-emphasis"
            saidClassName="order-first text-grey"
            word="Share"
          />
          <AppLink
            to={`/chat/rooms/${encodeURIComponent(item.room_id)}/topics/${item.topic_id}`}
            className={`${linkClass} text-emphasis`}
          >
            Open in the app
          </AppLink>
        </span>
      </div>

      {assignedNote ? (
        <p
          role="status"
          className="mt-2 rounded-[11px] bg-paper px-3 py-2 text-[0.8125rem] text-ink leading-[1.45]"
        >
          {assignedNote}
        </p>
      ) : assigned ? (
        <p className="mt-2 text-[0.75rem] text-grey">
          Assigned{assigned.assigned_by_name ? ` by ${assigned.assigned_by_name}` : ''}
          {assigned.assigned_at ? ` · ${when(assigned.assigned_at)}` : ''}
        </p>
      ) : null}

      {item.status === 'resolved' ? <ResolvedNote item={item} /> : null}

      <h3 className="mt-3 font-bold text-[0.75rem] text-grey">The thread</h3>
      {posts === null ? (
        <p role="status" className="mt-1 text-[0.8125rem] text-grey">
          Loading…
        </p>
      ) : (
        <ol className="mt-1 space-y-2">
          {posts.map((post) => (
            <PostItem key={post.post_id} post={post} />
          ))}
        </ol>
      )}

      {resolving ? (
        <Resolve
          item={item}
          onCancel={() => {
            setResolving(false);
          }}
          onDone={async () => {
            setResolving(false);
            await Promise.all([loadPosts(), onChanged()]);
          }}
        />
      ) : canChange ? (
        <form
          className="mt-3"
          onSubmit={(event) => {
            event.preventDefault();
            void sendReply();
          }}
        >
          <label className="block text-[0.75rem] text-grey">
            Reply, posted in the thread under your name
            <textarea
              className={`${TEXTAREA} mt-1`}
              rows={3}
              maxLength={4000}
              value={reply}
              onChange={(event) => {
                setReply(event.target.value);
              }}
            />
          </label>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="submit" className={BUTTON} disabled={busy || reply.trim() === ''}>
              Post reply
            </button>
            {item.status !== 'resolved' ? (
              <button
                type="button"
                className={QUIET}
                disabled={busy}
                onClick={() => {
                  setResolving(true);
                }}
              >
                Resolve…
              </button>
            ) : null}
          </div>
        </form>
      ) : null}
      {problem ? (
        <p role="alert" className="mt-2 text-[0.8125rem] text-destructive">
          {problem}
        </p>
      ) : null}
    </>
  );
}

function ResolvedNote({ item }: { item: Feedback }) {
  const web = item.web_told_at
    ? 'live, member told.'
    : 'not live yet; the member is told when it is.';
  const app = item.app_told_at
    ? `${item.app_version ? `version ${item.app_version} ` : ''}in the App Store, member told.`
    : item.app_version
      ? `waiting for Apple to release version ${item.app_version}; the member is told when it is out.`
      : 'waiting for an App Store version with the fix; the member is told when it is out.';
  return (
    <p className="mt-3 rounded-[11px] bg-paper px-3 py-2 text-[0.8125rem] text-ink2 leading-[1.45]">
      Resolved by {item.resolved_by_name ?? 'an administrator'}
      {item.resolved_at ? ` on ${when(item.resolved_at)}` : ''}.{' '}
      {item.fix_title ? (
        <>
          The fix: <i>{item.fix_title.replace(/[.\s]+$/, '')}</i>.
        </>
      ) : (
        'No code change was needed.'
      )}
      {item.fix_key ? (
        <>
          <br />
          Website: {web}
          <br />
          iPhone app: {app}
        </>
      ) : null}
    </p>
  );
}

function PostItem({ post }: { post: Post }) {
  return (
    <li className="rounded-[11px] bg-paper px-3 py-2">
      <span className="flex flex-wrap items-center gap-1.5 text-[0.75rem] text-grey">
        {post.author_id ? (
          <AppLink to={`/peers/${post.author_id}`} className={`${linkClass} font-bold text-ink`}>
            {post.author_name ?? 'A member'}
          </AppLink>
        ) : (
          <b className="text-ink">Anonymous</b>
        )}
        {post.by_admin ? <Badge tone="plain">Admin</Badge> : null}
        <span>· {when(post.created_at)}</span>
      </span>
      {post.removed ? (
        <p className="mt-0.5 text-[0.8125rem] text-grey italic">Removed</p>
      ) : (
        <p className="mt-0.5 whitespace-pre-wrap text-[0.875rem] text-ink leading-[1.45] [overflow-wrap:anywhere]">
          {post.body}
        </p>
      )}
      {post.attachments?.length ? <Screenshots paths={post.attachments} /> : null}
    </li>
  );
}

/** A post's pictures: the chat bucket is private, so signed for the administrator. */
function Screenshots({ paths }: { paths: string[] }) {
  const [urls, setUrls] = useState<string[]>([]);
  const key = paths.join(',');
  useEffect(() => {
    let live = true;
    void getSupabase()
      .storage.from('chat')
      .createSignedUrls(key.split(','), 3600)
      .then(({ data }) => {
        if (live) setUrls((data ?? []).flatMap((d) => (d.signedUrl ? [d.signedUrl] : [])));
      });
    return () => {
      live = false;
    };
  }, [key]);
  if (urls.length === 0) return null;
  return (
    <span className="mt-1.5 flex flex-wrap gap-1.5">
      {urls.map((url, i) => (
        <a key={url} href={url} target="_blank" rel="noreferrer">
          <img
            src={url}
            alt={`Screenshot ${String(i + 1)}`}
            className="h-28 w-auto rounded-[8px] border border-line object-cover"
          />
        </a>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- resolving

interface Picked {
  change: Change;
  where: 'live' | 'staged' | 'tests';
}

/** The change log as this site's build has it, the test site's fresher list, and the App Store. */
function useFixes() {
  const [log, setLog] = useState<(ChangeLogData & FixLog) | null>(null);
  const [fresh, setFresh] = useState<Change[] | null>(null);
  // The App Store's version: undefined while asking, null when Apple did not say.
  const [store, setStore] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    const read = async <T,>(path: string): Promise<T | null> => {
      try {
        const response = await fetch(path, { cache: 'no-store' });
        return response.ok ? ((await response.json()) as T) : null;
      } catch {
        return null;
      }
    };
    void read<ChangeLogData & FixLog>('/changes.json').then((body) => {
      if (live) setLog(body ?? { built: '', error: 'The change log could not be read.' });
    });
    void read<{ waiting?: Change[] }>('/on-tests/on-tests.json').then((body) => {
      if (live && Array.isArray(body?.waiting)) setFresh(body.waiting);
    });
    void read<{ version?: string | null }>('/app-store').then((body) => {
      if (live) setStore(body?.version ?? null);
    });
    return () => {
      live = false;
    };
  }, []);
  const waiting = useMemo(() => fresh ?? log?.waiting ?? [], [fresh, log]);
  // Each change once, where it is furthest along: live, then staged, then on tests.
  const choices = useMemo(() => {
    if (!log) return [];
    const seen = new Set<string>();
    const out: Picked[] = [];
    const add = (changes: readonly Change[], where: Picked['where']) => {
      for (const change of changes) {
        if (seen.has(change.key)) continue;
        seen.add(change.key);
        out.push({ change, where });
      }
    };
    add(
      (log.releases ?? []).flatMap((r) => r.changes),
      'live',
    );
    add(log.staged ?? [], 'staged');
    add(waiting, 'tests');
    // Newest first, whatever the list.
    return out.sort((a, b) => b.change.at.localeCompare(a.change.at));
  }, [log, waiting]);
  return { log, waiting, store, choices };
}

const WHERE_LABEL: Record<Picked['where'], string> = {
  live: 'live',
  staged: 'staged',
  tests: 'on tests',
};

function Resolve({
  item,
  onCancel,
  onDone,
}: {
  item: Feedback;
  onCancel: () => void;
  onDone: () => Promise<void>;
}) {
  const { log, waiting, store, choices } = useFixes();
  const [search, setSearch] = useState('');
  // A change's key; '' is no code change; null is nothing chosen yet.
  const [picked, setPicked] = useState<string | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const fix: Fix | null = useMemo(
    () => (log && picked ? fixOf(log, waiting, picked, store ?? null) : null),
    [log, waiting, picked, store],
  );
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  // The picked change stays on top, so a new search never hides what the reply is about.
  const chosen = choices.find(({ change }) => change.key === picked);
  const matches = [
    ...(chosen ? [chosen] : []),
    ...choices
      .filter(({ change }) => {
        if (change.key === picked) return false;
        const hay = `${change.entry?.title ?? ''} ${change.title}`.toLowerCase();
        return words.every((word) => hay.includes(word));
      })
      .slice(0, chosen ? 7 : 8),
  ];
  const draft = picked === null ? '' : resolvedReply(picked === '' ? null : fix);
  const body = text ?? draft;

  const resolve = async () => {
    setBusy(true);
    setProblem(null);
    const now = told(picked === '' ? null : fix);
    const result = await rpcError(
      getSupabase().rpc('admin_resolve_app_feedback', {
        p_topic: item.topic_id,
        p_body: body,
        p_priority: item.priority,
        p_fix_key: fix?.key ?? null,
        p_fix_title: fix?.title ?? null,
        p_web_told: now.web,
        p_app_told: now.app,
        p_app_version: now.version,
      }),
    );
    if (result.ok) await onDone();
    else setProblem(result.error);
    setBusy(false);
  };

  return (
    <section aria-label="Resolve" className="mt-3 rounded-[11px] border border-line bg-paper p-3">
      <h3 className="font-bold text-[0.875rem] text-ink [overflow-wrap:anywhere]">
        Resolve “{item.title}”
      </h3>
      <p className="mt-0.5 text-[0.75rem] text-grey leading-[1.45]">
        Pick the change that fixed it. The reply below says whether the fix is on the website and in
        the App Store yet{store ? ` (the App Store has version ${store})` : ''}. Whatever is not out
        yet is posted in the thread when it comes out.
      </p>
      {store === null ? (
        <p role="alert" className="mt-1.5 text-[0.75rem] text-destructive leading-[1.45]">
          The App Store did not say which version it has, so the reply cannot tell whether a built
          version is out yet. Check the iPhone app line before posting.
        </p>
      ) : null}
      <label className="mt-2 block text-[0.75rem] text-grey">
        Find the change
        <input
          type="search"
          className={`${SELECT} mt-1 block w-full`}
          value={search}
          placeholder="Words from its title"
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
      </label>
      <fieldset className="mt-2">
        <legend className="sr-only">The change that fixed it</legend>
        {log === null ? (
          <p role="status" className="text-[0.8125rem] text-grey">
            Reading the change log…
          </p>
        ) : (
          <ul className="space-y-1">
            {matches.map(({ change, where }) => (
              <li key={change.key}>
                <label className="flex min-h-11 cursor-pointer items-start gap-2 rounded-[8px] px-1.5 py-1.5 hover:bg-tint/60">
                  <input
                    type="radio"
                    name={`fix-${item.topic_id}`}
                    className="mt-1"
                    checked={picked === change.key}
                    onChange={() => {
                      setPicked(change.key);
                      setText(null);
                    }}
                  />
                  <span className="text-[0.8125rem] text-ink leading-[1.4]">
                    {change.entry?.title ?? change.title}
                    <span className="block text-[0.6875rem] text-grey">
                      {WHERE_LABEL[where]} · {when(change.at)}
                      {change.app === false ? ' · no app update needed' : ''}
                    </span>
                  </span>
                </label>
              </li>
            ))}
            <li>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-[8px] px-1.5 hover:bg-tint/60">
                <input
                  type="radio"
                  name={`fix-${item.topic_id}`}
                  checked={picked === ''}
                  onChange={() => {
                    setPicked('');
                    setText(null);
                  }}
                />
                <span className="text-[0.8125rem] text-ink">No code change was needed</span>
              </label>
            </li>
          </ul>
        )}
      </fieldset>
      {picked !== null ? (
        <label className="mt-2 block text-[0.75rem] text-grey">
          Reply, posted in the thread under your name
          <textarea
            className={`${TEXTAREA} mt-1`}
            rows={7}
            maxLength={4000}
            value={body}
            onChange={(event) => {
              setText(event.target.value);
            }}
          />
        </label>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          className={BUTTON}
          disabled={busy || picked === null || body.trim() === ''}
          onClick={() => {
            void resolve();
          }}
        >
          Resolve and post
        </button>
        <button type="button" className={QUIET} disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
      {problem ? (
        <p role="alert" className="mt-2 text-[0.8125rem] text-destructive">
          {problem}
        </p>
      ) : null}
    </section>
  );
}
