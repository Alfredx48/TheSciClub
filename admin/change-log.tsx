import { Images } from 'lucide-react';
import {
  type CSSProperties,
  createContext,
  Fragment,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useSearchParams } from 'react-router-dom';
import { PageTabs, TabPanel, useTabParam } from '@/components/page-tabs';
import { cn } from '@/lib/utils';
import { useCanChange } from '@/routes/admin/can-change';
import { bugAnchor, useBugTags } from './bugs';
import {
  ChangeComments,
  type CommentFocus,
  type CommentStore,
  type Comments,
  CommentsProvider,
  databaseComments,
  useChangeComments,
} from './change-comments';
import {
  type DatabaseCall,
  estimateLoad,
  FLAG_PER_DAY,
  FLAG_SHARE,
  goesAway,
  type KeptLoad,
  keptLoad,
  type Load,
  type MeasureContext,
  measurable,
  measureLoad,
  percent,
  type RequestCounts,
  shortName,
  signed,
  toKeep,
} from './load';
import { ShareLink } from './share-link';
import { ScreensViewer } from './shot-viewer';
import { getSupabase } from './supabase';

/**
 * The change log (the owner, 2026-11-25: "keep better track of all the changes we make"), in
 * four parts: what is on the test site and not live yet, every release with what it brought,
 * the same changes by the part of the club they touched, and a few lines a week.
 *
 * All of it is /changes.json, written into this site's build from the repository's history
 * (admin/changes.mjs), which also says how a change comes to have a summary and screenshots:
 * its entry, admin/changes/entries/. This site is built only when main is pushed, so what is
 * waiting on tests is asked of the test site as well (/on-tests/, cloudflare/admin/worker.ts),
 * whose own build lists it on every push to tests; without that answer the list is as of this
 * site's build, and says so.
 */

interface Shot {
  label: string;
  file: string;
}

export interface Change {
  sha: string;
  /** The same for a change on tests and on main: made from its commit's first line. */
  key: string;
  by: string;
  at: string;
  title: string;
  surface: string;
  entry?: {
    title: string;
    type?: 'new' | 'improved' | 'fix';
    summary: string;
    shots: Shot[];
    /** Its entry says it changes how something looks or works (`ux: yes`, or its size). */
    ux?: boolean;
    /** How big a change that is for whoever uses the screen (`ux: large`). */
    uxSize?: UxSize;
    /** Why its entry quotes no prompts (`prompts: none, an automated run`), where it says. */
    noPrompts?: string;
  };
  /** What the person typed that led to it, in order. From its entry, or the past's list. */
  prompts?: string[];
  /**
   * The same prompts with what Claude answered in between, where its entry says so: the whole
   * conversation, in order. Left out when it would be the prompts alone.
   */
  thread?: { by: 'person' | 'claude'; text: string }[];
  /** The iPhone app version built at this change: it has this and everything before it. */
  ios?: string;
  /** Lines of code it added and took out, and the surfaces its files belong to (changes-lib). */
  size?: { lines: number; surfaces: string[] };
  /** Tests it added, less any it took out. */
  tests?: number;
  /** The database calls it adds, takes out or rewrites (load.ts). */
  calls?: DatabaseCall[];
  /** Whether the iPhone app gets it only in a new App Store version (feedback-fix.ts). */
  app?: boolean;
}

export interface Release {
  id: string;
  /** A timed release, a day before releases were timed, or main since the last release. */
  kind: 'release' | 'day' | 'pending';
  at: string;
  /** Its Pacific day, and the Monday of its week. */
  day: string;
  week: string;
  changes: Change[];
}

export interface ChangeLogData {
  built: string;
  error?: string;
  surfaces?: string[];
  releases?: Release[];
  waiting?: Change[];
  /** On staging and not on main: queued for the next release. */
  staged?: Change[];
  weeks?: Record<string, string[]>;
}

type Part = 'tests' | 'staged' | 'main' | 'surface' | 'summary';
const PARTS: readonly Part[] = ['tests', 'staged', 'main', 'surface', 'summary'];
const REPOSITORY = 'https://github.com/Alfredx48/TheSciClub';
const ZONE = 'America/Los_Angeles';
const CARD = 'rounded-[14px] border border-line bg-paper px-3 py-2.5';
const LINK = 'font-semibold text-ink2 underline underline-offset-2';

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: ZONE,
  });
}

/** A day as '2026-11-24', said: Tue, Nov 24. */
function dayName(day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

/** A week by its Monday: Nov 16 to 22, or Nov 30 to Dec 6. */
export function weekName(monday: string): string {
  const first = new Date(`${monday}T12:00:00Z`);
  const last = new Date(first.getTime() + 6 * 86_400_000);
  const month = (date: Date) => date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const end =
    month(first) === month(last)
      ? String(last.getUTCDate())
      : `${month(last)} ${String(last.getUTCDate())}`;
  return `${month(first)} ${String(first.getUTCDate())} to ${end}`;
}

/**
 * A week's summary is talked about like a change (the owner, 2026-12-03: "Allow people to leave
 * comments and discuss"), under a key of its own: eeee and its Monday's digits, twelve
 * characters as a change's key is, and never one, since a change's comes from a hash.
 */
export const weekKey = (monday: string) => `eeee${monday.replaceAll('-', '')}`;

/** The Monday a week's key names, or null for a change's key. */
export function weekOfKey(key: string): string | null {
  const m = /^eeee(\d{4})(\d{2})(\d{2})$/.exec(key);
  return m ? `${m[1] ?? ''}-${m[2] ?? ''}-${m[3] ?? ''}` : null;
}

/** What a week's summary is called where it is talked about. */
export const weekTitle = (monday: string) => `Summary of the week of ${weekName(monday)}`;

const count = (n: number, one: string, many = `${one}s`) => `${String(n)} ${n === 1 ? one : many}`;

function Note({ children }: { children: ReactNode }) {
  return <p className="text-[0.75rem] text-ink2 leading-[1.45]">{children}</p>;
}

async function readJson<T>(path: string): Promise<T | null> {
  try {
    const response = await fetch(path, { cache: 'no-store' });
    return response.ok ? ((await response.json()) as T) : null;
  } catch {
    return null;
  }
}

/** Who marked a waiting change ready for main, and when. */
interface ReadyMark {
  by: string | null;
  at: string;
}

/**
 * The ticks on what is waiting (the owner, 2026-11-25: "a column for ready for push to main"):
 * an administrator ticks a change once it has been tried on the test site. Kept in the club's
 * database (change_log_ready, 20261125140000) under the change's key, so every administrator
 * sees the same ticks and a tick follows its change until it is on main.
 */
export interface ReadyMarks {
  /** The changes ticked, by key. Null when the database could not say (no table yet, say). */
  load: () => Promise<Map<string, ReadyMark> | null>;
  /** Ticks or unticks one. A sentence if it was refused. */
  set: (key: string, ready: boolean) => Promise<string | null>;
}

const databaseMarks: ReadyMarks = {
  async load() {
    const { data, error } = (await getSupabase().rpc('admin_change_log_ready')) as {
      data: { change_key: string; marked_by: string | null; marked_at: string }[] | null;
      error: { message: string } | null;
    };
    if (error || !data) return null;
    return new Map(data.map((row) => [row.change_key, { by: row.marked_by, at: row.marked_at }]));
  },
  async set(key, ready) {
    const { error } = (await getSupabase().rpc('admin_mark_change_ready', {
      change: key,
      ready,
    })) as { error: { message: string } | null };
    return error ? error.message : null;
  },
};

/** How many requests each endpoint took lately (load.ts): null when they could not be read. */
export type ReadCounts = () => Promise<RequestCounts | null>;

const databaseCounts: ReadCounts = async () => {
  const { data, error } = (await getSupabase().rpc('admin_request_counts', { p_days: 21 })) as {
    data: unknown;
    error: { message: string } | null;
  };
  if (error || !data || typeof data !== 'object') return null;
  const counts = data as Partial<RequestCounts>;
  return typeof counts.from === 'string' &&
    typeof counts.hours === 'number' &&
    Array.isArray(counts.total) &&
    counts.endpoints &&
    typeof counts.endpoints === 'object'
    ? (counts as RequestCounts)
    : null;
};

/** The released changes' saved load figures (load.ts, KEEP_AFTER_DAYS). */
export interface KeptLoads {
  /** Every saved figure, by change key; null when they could not be read. */
  load: () => Promise<Map<string, KeptLoad> | null>;
  /** Saves one; a change's first saved figure stays. */
  keep: (row: KeptLoad) => Promise<void>;
}

const databaseKept: KeptLoads = {
  async load() {
    const { data, error } = (await getSupabase().rpc('admin_change_loads')) as {
      data: KeptLoad[] | null;
      error: { message: string } | null;
    };
    if (error || !Array.isArray(data)) return null;
    return new Map(data.map((row) => [row.change_key, row]));
  },
  async keep(row) {
    await getSupabase().rpc('admin_keep_change_load', {
      p_key: row.change_key,
      p_sha: row.sha,
      p_released_at: row.released_at,
      p_per_day: row.per_day,
      p_share: row.share,
      p_days: row.days,
      p_calls: row.calls,
    });
  },
};

/**
 * What a change's row needs to show its load: the counts, when each released change went out,
 * and the saved figures.
 */
interface LoadSource {
  counts: RequestCounts | null;
  releasedAt: ReadonlyMap<string, string>;
  kept: ReadonlyMap<string, KeptLoad> | null;
  /** What else its release and later ones did to a released change's calls (measureLoad). */
  context?: (change: Change) => MeasureContext;
}
const LoadContext = createContext<LoadSource>({ counts: null, releasedAt: new Map(), kept: null });

/**
 * For each released change: how many changes of its release list each of its calls, and when a
 * later release took one of them out (the owner, 2026-12-08: two changes released together were
 * each given the same rise, and a feature taken out still counted as added load).
 */
export function measureContexts(releases: Release[]): (change: Change) => MeasureContext {
  const timeOf = (release: Release, change: Change) =>
    release.kind === 'pending' ? change.at : release.at;
  const releaseOf = new Map<string, Release>();
  // The first release that took each call out, by when.
  const removals: { endpoint: string; at: string }[] = [];
  for (const release of releases) {
    for (const change of release.changes) {
      releaseOf.set(change.sha, release);
      for (const call of change.calls ?? []) {
        if (goesAway(call)) removals.push({ endpoint: call.endpoint, at: timeOf(release, change) });
      }
    }
  }
  return (change) => {
    const release = releaseOf.get(change.sha);
    if (!release) return {};
    const sharedWith = new Map<string, number>();
    for (const other of release.changes) {
      for (const endpoint of new Set(
        (other.calls ?? [])
          .filter((call) => call.kind !== 'fallback' || goesAway(call))
          .map((call) => call.endpoint),
      )) {
        sharedWith.set(endpoint, (sharedWith.get(endpoint) ?? 0) + 1);
      }
    }
    const released = Date.parse(timeOf(release, change));
    const takenOutAt = new Map<string, string>();
    for (const { endpoint, at } of removals) {
      if (Date.parse(at) <= released) continue;
      const known = takenOutAt.get(endpoint);
      if (known === undefined || Date.parse(at) < Date.parse(known)) takenOutAt.set(endpoint, at);
    }
    return { sharedWith, takenOutAt };
  };
}

/**
 * A change's load: its saved figure once it has one; measured once released (and the counts
 * reach back to it); else estimated.
 */
export function loadOf(change: Change, source: LoadSource): Load | null {
  const saved = source.kept?.get(change.key);
  const { counts } = source;
  // A figure saved before taken-away calls were counted (2026-12-14) lacks them: measured
  // again while the request counts still reach back to its release.
  const lacks = (change.calls ?? []).some(
    (call) => goesAway(call) && !saved?.calls.some((c) => c.endpoint === call.endpoint),
  );
  const releasedAt = source.releasedAt.get(change.sha);
  if (saved && releasedAt !== undefined && !(lacks && counts && measurable(releasedAt, counts)))
    return keptLoad(saved);
  if (!counts || !change.calls || change.calls.length === 0) return null;
  const released = source.releasedAt.get(change.sha);
  if (released === undefined) return estimateLoad(change.calls, counts);
  return measurable(released, counts)
    ? measureLoad(change.calls, released, counts, source.context?.(change))
    : null;
}

/** A list less what main has had since it was written, and less what is staged. */
export function notYet(list: Change[], releases: Release[], staged: Change[]): Change[] {
  const done = new Set(
    [...releases.flatMap((release) => release.changes), ...staged].map((c) => c.key),
  );
  return list.filter((change) => !done.has(change.key));
}

export function ChangeLog({
  marks = databaseMarks,
  comments: commentStore = databaseComments,
  shared = null,
  counts: readCounts = databaseCounts,
  kept: keptStore = databaseKept,
}: {
  marks?: ReadyMarks;
  /** The request counts the load figures come from. */
  counts?: ReadCounts;
  /** The saved load figures of released changes. */
  kept?: KeptLoads;
  comments?: CommentStore;
  /**
   * The admin site's own comments, read once for it and for Discussion, so a comment written
   * in either is in both. Without it, the change log reads its own from `comments`.
   */
  shared?: Comments | null;
}) {
  const [part, setPart] = useTabParam(PARTS, 'tests', undefined, 'log');
  const [log, setLog] = useState<ChangeLogData | 'loading' | 'failed'>('loading');
  // The comment asked for: at first the one a chat message's link names, then whichever
  // Unanswered comments is asked to open.
  const [params] = useSearchParams();
  const [asked, setAsked] = useState<CommentFocus | null>(() => {
    const key = params.get('change');
    return key && /^[0-9a-f]{12}$/.test(key) ? { key, comment: params.get('comment') } : null;
  });
  const own = useChangeComments(shared ? NO_COMMENTS : commentStore, asked);
  const comments = useMemo(
    () => (shared ? { ...shared, focus: asked } : own),
    [shared, own, asked],
  );
  const { byChange: commentsByChange } = comments;
  // A link names its comment by the first eight of its id (?comment=, from /comment/<those>:
  // site.tsx), so which change it is under is known once the comments are read. The links of
  // the first days named the change too (?change=<key>&comment=<id>), read above.
  const [named] = useState(() => {
    const comment = params.get('comment') ?? '';
    return !params.get('change') && /^[0-9a-f]{8}/.test(comment) ? comment : null;
  });
  const looked = useRef(false);
  useEffect(() => {
    if (!named || looked.current) return;
    if (commentsByChange === null || commentsByChange === 'reading') return;
    looked.current = true;
    for (const under of commentsByChange.values()) {
      const one = under.find((comment) => comment.id.startsWith(named));
      if (one) {
        setAsked({ key: one.key, comment: one.id });
        return;
      }
    }
  }, [named, commentsByChange]);
  // The time a daily digest's link names (/new/<when>: site.tsx), whose changes since then are
  // shown above the tabs until closed.
  const [since, setSince] = useState(() => sinceOf(params.get('since')));
  // The week a summary's link names (/week/<its Monday>: site.tsx), or a comment under one.
  const [week, setWeek] = useState(() => {
    const asked = params.get('week') ?? '';
    return /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : null;
  });
  const [filter, setFilter] = useState<Filter>(NO_FILTER);
  // What the test site says is waiting now; null until it answers, or if it does not.
  const [fresh, setFresh] = useState<{ built: string; waiting: Change[] } | null>(null);
  // The change By surface was asked to show in On main.
  const [focus, setFocus] = useState<string | null>(null);
  // How tall the site's own tab row is, which stays at the top of the screen: a week's heading
  // in By surface stays just under it (--log-top). Nothing if that row does not stick.
  const [barHeight, setBarHeight] = useState(0);
  useEffect(() => {
    const measure = () => {
      const bar = document.querySelector('[role="tablist"]')?.parentElement;
      const sticks = bar ? getComputedStyle(bar).position === 'sticky' : false;
      setBarHeight(bar && sticks ? Math.floor(bar.getBoundingClientRect().height) : 0);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
    };
  }, []);

  // How many requests each endpoint took lately, for each change's load: read once.
  const [counts, setCounts] = useState<RequestCounts | null>(null);
  // The released changes' saved figures: null until read, or if they cannot be.
  const [kept, setKept] = useState<ReadonlyMap<string, KeptLoad> | null>(null);
  useEffect(() => {
    let live = true;
    void readCounts().then((read) => {
      if (live) setCounts(read);
    });
    void keptStore.load().then((read) => {
      if (live) setKept(read);
    });
    return () => {
      live = false;
    };
  }, [readCounts, keptStore]);

  useEffect(() => {
    let live = true;
    void readJson<ChangeLogData>('/changes.json').then((body) => {
      if (live) setLog(body ?? 'failed');
    });
    void readJson<{ built?: string; waiting?: Change[] }>('/on-tests/on-tests.json').then(
      (body) => {
        if (live && body?.built && Array.isArray(body.waiting)) {
          setFresh({ built: body.built, waiting: body.waiting });
        }
      },
    );
    return () => {
      live = false;
    };
  }, []);

  const releases = useMemo(() => (typeof log === 'object' ? (log.releases ?? []) : []), [log]);
  // What is staged: rebuilt on every push to staging or main (site.yml), less anything on main.
  const staged = useMemo(
    () => (typeof log === 'object' ? notYet(log.staged ?? [], releases, []) : []),
    [log, releases],
  );
  const waiting = useMemo(() => {
    if (typeof log !== 'object') return { changes: [], asOf: null, live: false };
    // The newer of the two lists; and nothing main has had since the test site listed it, nor
    // anything staged, which has its own tab (the owner, 2026-12-01).
    const useFresh = fresh !== null && fresh.built > log.built;
    const source = useFresh ? fresh.waiting : (log.waiting ?? []);
    return {
      changes: notYet(source, releases, staged),
      asOf: useFresh ? fresh.built : log.built,
      live: fresh !== null,
    };
  }, [log, fresh, releases, staged]);

  // The change asked for is shown where it is now: waiting on tests, staged, or on main. Once
  // for each asking, so a list read again later does not take the reader back to it.
  const found = useRef<CommentFocus | null>(null);
  useEffect(() => {
    if (!asked || found.current === asked || typeof log !== 'object') return;
    const monday = weekOfKey(asked.key);
    if (monday) {
      found.current = asked;
      setWeek(monday);
      setPart('summary');
      return;
    }
    if (waiting.changes.some((change) => change.key === asked.key)) {
      found.current = asked;
      setPart('tests');
      return;
    }
    if (staged.some((change) => change.key === asked.key)) {
      found.current = asked;
      setPart('staged');
      return;
    }
    const onMain = releases.flatMap((r) => r.changes).find((change) => change.key === asked.key);
    if (onMain) {
      found.current = asked;
      setFocus(onMain.sha);
      setPart('main');
    }
  }, [asked, log, waiting, staged, releases, setPart]);

  // What the search and the filters leave of each list.
  const filtered = filtering(filter);
  const shownWaiting = useMemo(
    () => (filtered ? waiting.changes.filter((c) => matchesFilter(c, filter)) : waiting.changes),
    [waiting, filter, filtered],
  );
  const shownStaged = useMemo(
    () => (filtered ? staged.filter((c) => matchesFilter(c, filter)) : staged),
    [staged, filter, filtered],
  );
  const shownReleases = useMemo(
    () =>
      filtered
        ? releases
            .map((r) => ({ ...r, changes: r.changes.filter((c) => matchesFilter(c, filter)) }))
            .filter((r) => r.changes.length > 0)
        : releases,
    [releases, filter, filtered],
  );
  // When each change on main went out: a release's time, or for main since the last release,
  // when it was pushed.
  const loadSource = useMemo<LoadSource>(() => {
    const releasedAt = new Map<string, string>();
    for (const release of releases) {
      for (const change of release.changes) {
        releasedAt.set(change.sha, release.kind === 'pending' ? change.at : release.at);
      }
    }
    return { counts, releasedAt, kept, context: measureContexts(releases) };
  }, [counts, releases, kept]);

  // A released change with a week of requests since and no saved figure: saved now, once, by
  // whichever administrator opens the change log first (the owner, 2026-12-03: "keep a
  // permanent record"). Only once the saved ones are read, so none is saved twice over.
  const keeping = useRef(new Set<string>());
  useEffect(() => {
    if (!counts || !kept) return;
    for (const release of releases) {
      for (const change of release.changes) {
        if (kept.has(change.key) || keeping.current.has(change.key)) continue;
        const releasedAt = loadSource.releasedAt.get(change.sha);
        const load = releasedAt ? loadOf(change, loadSource) : null;
        const row = releasedAt && load ? toKeep(change, releasedAt, load) : null;
        if (!row) continue;
        keeping.current.add(change.key);
        void keptStore.keep(row);
      }
    }
  }, [counts, kept, releases, loadSource, keptStore]);

  // Who has made changes, most first: the names the filter offers.
  const people = useMemo(() => {
    const made = new Map<string, number>();
    for (const change of [...waiting.changes, ...staged, ...releases.flatMap((r) => r.changes)]) {
      made.set(change.by, (made.get(change.by) ?? 0) + 1);
    }
    return [...made].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);
  }, [waiting, staged, releases]);

  if (log === 'loading') return <p className="py-3 text-[0.8125rem] text-grey">Loading…</p>;
  if (log === 'failed' || log.error) {
    return (
      <p role="alert" className="py-3 text-[0.8125rem] text-destructive">
        Could not read the change log{typeof log === 'object' && log.error ? `: ${log.error}` : '.'}
      </p>
    );
  }

  // Staged has no tab while nothing is staged: a link to it shows On tests.
  const view: Part = part === 'staged' && staged.length === 0 ? 'tests' : part;

  // Each part puts it under its own few words of explanation, just above its list.
  const bar = (
    <FilterBar
      filter={filter}
      onChange={setFilter}
      people={people}
      unsized={(view === 'tests'
        ? waiting.changes
        : view === 'staged'
          ? staged
          : releases.flatMap((release) => release.changes)
      ).some((change) => isUx(change) && uxLevel(change) === null)}
      shown={
        view === 'tests'
          ? shownWaiting.length
          : view === 'staged'
            ? shownStaged.length
            : changesIn(shownReleases)
      }
      total={
        view === 'tests'
          ? waiting.changes.length
          : view === 'staged'
            ? staged.length
            : changesIn(releases)
      }
    />
  );

  return (
    <div className="pt-3" style={{ '--log-top': `${String(barHeight)}px` } as CSSProperties}>
      <LoadContext.Provider value={loadSource}>
        {since ? (
          <CommentsProvider value={comments}>
            <NewSince
              since={since}
              releases={releases}
              staged={staged}
              waiting={waiting.changes}
              onClose={() => {
                setSince(null);
              }}
            />
          </CommentsProvider>
        ) : null}
        <HeavyChanges
          source={loadSource}
          waiting={waiting.changes}
          staged={staged}
          releases={releases}
        />
        <PageTabs
          id="change-log"
          label="Parts of the change log"
          value={view}
          onChange={setPart}
          nested
          fill
          tabs={[
            { value: 'tests', label: 'On tests' },
            // Only while something is staged.
            ...(staged.length > 0 ? [{ value: 'staged' as const, label: 'Staged' }] : []),
            { value: 'main', label: 'On main' },
            { value: 'surface', label: 'By surface' },
            { value: 'summary', label: 'Summary' },
          ]}
        />
        <CommentsProvider value={comments}>
          <TabPanel id="change-log" value={view} className="pt-3">
            {view === 'tests' ? (
              <OnTests
                changes={shownWaiting}
                total={waiting.changes.length}
                filter={bar}
                asOf={waiting.asOf}
                live={waiting.live}
                lastPush={releases.find((release) => release.kind === 'release')?.at ?? null}
                marks={marks}
              />
            ) : view === 'staged' ? (
              <Staged changes={shownStaged} filtered={filtered} filter={bar} />
            ) : view === 'main' ? (
              <OnMain releases={shownReleases} focus={focus} filtered={filtered} filter={bar} />
            ) : view === 'surface' ? (
              <BySurface
                releases={shownReleases}
                surfaces={log.surfaces ?? []}
                filtered={filtered}
                filter={bar}
                onShow={(sha) => {
                  // Shown in On main whatever the search is: it may be of another list's words.
                  setFilter(NO_FILTER);
                  setFocus(sha);
                  setPart('main');
                }}
              />
            ) : (
              <Summary
                releases={releases}
                weeks={log.weeks ?? {}}
                surfaces={log.surfaces ?? []}
                focus={week}
              />
            )}
          </TabPanel>
        </CommentsProvider>
      </LoadContext.Provider>
    </div>
  );
}

/** Read nothing: the change log is handed the site's comments instead. */
const NO_COMMENTS: CommentStore = {
  load: () => Promise.resolve(null),
  add: () => Promise.resolve('Comments are not available.'),
  remove: () => Promise.resolve('Comments are not available.'),
  loadResolved: () => Promise.resolve(null),
  resolve: () => Promise.resolve('Comments are not available.'),
};

/**
 * The moment a digest's link names: twelve digits, year to minute, in UTC (202612031507 is
 * 3:07 PM UTC on 3 December 2026). Null for anything else, or a time not yet come.
 */
export function sinceOf(text: string | null, now = Date.now()): Date | null {
  const parts = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(text ?? '');
  if (!parts) return null;
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0] = parts.slice(1).map(Number);
  const at = new Date(Date.UTC(year, month - 1, day, hour, minute));
  // A date the calendar does not have (31 February) rolls over: not one asked for.
  if (at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day || hour > 23 || minute > 59) {
    return null;
  }
  return at.getTime() > now ? null : at;
}

/**
 * What changed since a moment, from a daily digest's link (the owner, 2026-12-03: "a link to
 * admin with the changes made highlighted ... I like the short summary, but might want to dive
 * in"): released to live since then, staged and pushed to tests since then, each change open to
 * read as it is in its own tab.
 */
export function changesSince(
  since: Date,
  releases: readonly Release[],
  staged: readonly Change[],
  waiting: readonly Change[],
): { live: Change[]; staged: Change[]; tests: Change[] } {
  const after = (at: string) => new Date(at).getTime() > since.getTime();
  const seen = new Set<string>();
  const once = (change: Change) => {
    if (seen.has(change.key)) return false;
    seen.add(change.key);
    return true;
  };
  // Main since the last release is live too, by its own commits' times.
  const live = releases
    .flatMap((release) =>
      release.kind === 'pending'
        ? release.changes.filter((change) => after(change.at))
        : after(release.at)
          ? release.changes
          : [],
    )
    .filter(once);
  return {
    live,
    staged: staged.filter((change) => after(change.at)).filter(once),
    tests: waiting.filter((change) => after(change.at)).filter(once),
  };
}

function NewSince({
  since,
  releases,
  staged,
  waiting,
  onClose,
}: {
  since: Date;
  releases: readonly Release[];
  staged: readonly Change[];
  waiting: readonly Change[];
  onClose: () => void;
}) {
  const lists = useMemo(
    () => changesSince(since, releases, staged, waiting),
    [since, releases, staged, waiting],
  );
  const when = since.toLocaleString('en-US', {
    timeZone: 'America/Los_Angeles',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const total = lists.live.length + lists.staged.length + lists.tests.length;
  const groups = [
    { name: 'Released to live', list: lists.live, shots: '/change-shots/' },
    { name: 'Staged for the next release', list: lists.staged, shots: '/change-shots/' },
    { name: 'Pushed to tests', list: lists.tests, shots: '/on-tests/shots/' },
  ].filter((group) => group.list.length > 0);
  return (
    <section
      aria-labelledby="new-since"
      className="mb-4 rounded-[14px] border-[1.6px] border-emphasis bg-tint px-3 py-2.5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h2 id="new-since" className="font-semibold text-[0.875rem] text-ink">
          New since {when} Pacific
        </h2>
        <span className="flex items-center gap-x-3">
          <span className="text-[0.75rem] text-grey">{count(total, 'change')}</span>
          <button
            type="button"
            onClick={onClose}
            className="min-h-9 rounded-[9px] border-[1.6px] border-line bg-paper px-3 font-semibold text-[0.75rem] text-ink"
          >
            Close
          </button>
        </span>
      </div>
      {total === 0 ? (
        <p className="mt-0.5 text-[0.75rem] text-ink2">Nothing has changed since then.</p>
      ) : (
        groups.map((group) => (
          <details key={group.name} open className="mt-2 rounded-[10px] bg-paper px-2.5 py-1.5">
            <summary className="cursor-pointer py-1 font-semibold text-[0.8125rem] text-ink">
              {group.name}
              <span className="font-normal text-[0.75rem] text-grey">
                {' · '}
                {count(group.list.length, 'change')}
              </span>
            </summary>
            <ul className="divide-y divide-line">
              {group.list.map((change) => (
                <ChangeRow key={change.sha} change={change} shots={group.shots} />
              ))}
            </ul>
          </details>
        ))
      )}
    </section>
  );
}

/**
 * The search and the filters over On tests, On main and By surface (the owner, 2026-11-30:
 * "a search and filter feature ... Filter by change size or author"). They narrow whichever
 * list is open and stay as the reader moves between the three.
 */
export interface Filter {
  /** What was typed: every word of it must be somewhere in the change. */
  words: string;
  /** The sizes wanted (sizeLevel); none chosen is any size. */
  sizes: readonly Level[];
  /** Who made it, as the change log names them; null is anybody. */
  by: string | null;
  /** Only the UX changes (isUx). */
  ux?: boolean;
  /** Of the UX changes, the sizes wanted (uxLevel); none chosen is any, sized or not. */
  uxSizes?: readonly UxPick[];
}

const NO_FILTER: Filter = { words: '', sizes: [], by: null, ux: false, uxSizes: [] };

const filtering = (filter: Filter) =>
  filter.words.trim() !== '' ||
  filter.sizes.length > 0 ||
  filter.by !== null ||
  !!filter.ux ||
  (filter.uxSizes?.length ?? 0) > 0;

/**
 * A UX change (the owner, 2026-12-07: "a filter up top to select changes that have UX
 * changes"): one whose entry says so, or shows it with screenshots, as every entry with
 * something to look at did before entries said.
 */
export function isUx(change: Change): boolean {
  return !!change.entry && (change.entry.ux === true || change.entry.shots.length > 0);
}

/**
 * How big a UX change is for whoever uses the screen (the owner, 2026-12-07: "categorize the UX
 * changes as small, medium, large, and huge"). Said by its entry, as a person judges it: the
 * size beside it is counted from lines of code, and a few lines can change a screen a lot.
 */
export type UxSize = 'small' | 'medium' | 'large' | 'huge';
const UX_SIZES: readonly UxSize[] = ['small', 'medium', 'large', 'huge'];

/** What each is, for whoever uses the screen: said under On tests and on the chips and pills. */
const UX_MEANS = [
  'A detail on a screen',
  'One screen looks or works differently',
  'A new screen, several screens, or a new way to do something',
  'A whole area new or redone',
] as const;
/** What the filter offers: the four sizes, and the UX changes whose entry says none. */
type UxPick = Level | 'none';
const UX_PICKS: readonly UxPick[] = [0, 1, 2, 3, 'none'];

/** Null for a UX change whose entry does not say, and for a change that is not one. */
export function uxLevel(change: Change): Level | null {
  const at = change.entry?.uxSize ? UX_SIZES.indexOf(change.entry.uxSize) : -1;
  return at < 0 ? null : (at as Level);
}

/** Everything of a change a search reads, in small letters; worked out once for each. */
const searchable = new WeakMap<Change, string>();
function wordsOf(change: Change): string {
  let text = searchable.get(change);
  if (text === undefined) {
    text = [
      change.title,
      change.entry?.title,
      change.entry?.summary,
      change.surface,
      ...(change.size?.surfaces ?? []),
      change.by,
      change.sha,
      ...(change.prompts ?? []),
      // What Claude answered in between is read too: it often names what a prompt only points at.
      ...(change.thread?.filter((turn) => turn.by === 'claude').map((turn) => turn.text) ?? []),
    ]
      .filter(Boolean)
      .join('\n')
      .toLowerCase();
    searchable.set(change, text);
  }
  return text;
}

/**
 * Whether a change is one the search and the filters ask for: made by that person, of one of
 * those sizes, and with every word typed somewhere in its title, summary, surface, author,
 * code or prompts. A change whose size is not known is of no size; a UX change whose entry does
 * not say how big it is has a pick of its own, "Not sized".
 */
export function matchesFilter(change: Change, filter: Filter): boolean {
  if (filter.by !== null && change.by !== filter.by) return false;
  const uxSizes = filter.uxSizes ?? [];
  if ((filter.ux || uxSizes.length > 0) && !isUx(change)) return false;
  if (uxSizes.length > 0) {
    if (!uxSizes.includes(uxLevel(change) ?? 'none')) return false;
  }
  if (filter.sizes.length > 0) {
    if (!change.size || !filter.sizes.includes(sizeLevel(change.size))) return false;
  }
  const typed = filter.words.toLowerCase().split(/\s+/).filter(Boolean);
  if (typed.length === 0) return true;
  const text = wordsOf(change);
  return typed.every((word) => text.includes(word));
}

/** "2,069 changes". */
const many = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'change' : 'changes'}`;

const CHIP =
  'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-2.5 font-semibold text-[0.8125rem] md:min-h-8 md:px-3';
const chip = (on: boolean) =>
  cn(CHIP, on ? 'border-action bg-action text-white' : 'border-line bg-paper text-ink2');

function FilterBar({
  filter,
  onChange,
  people,
  unsized,
  shown,
  total,
}: {
  filter: Filter;
  onChange: (next: Filter) => void;
  people: string[];
  /** Whether the open list has a UX change whose entry says no size, to offer those too. */
  unsized: boolean;
  /** How many of the open list's changes are left, and how many it has. */
  shown: number;
  total: number;
}) {
  const uxSizes = filter.uxSizes ?? [];
  return (
    <search aria-label="Search and filter the changes" className={cn(CARD, 'mt-3 block')}>
      <label className="block font-semibold text-[0.75rem] text-grey">
        Search the changes
        <input
          type="search"
          value={filter.words}
          placeholder="Title, summary, surface or prompt"
          onChange={(event) => {
            onChange({ ...filter, words: event.target.value });
          }}
          className="mt-1 block min-h-11 w-full rounded-[11px] border-[1.6px] border-line bg-paper px-3 py-2 font-normal text-[1rem] text-ink outline-none focus:border-emphasis md:min-h-9 md:text-[0.875rem]"
        />
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-2">
        <fieldset className="flex flex-wrap items-center gap-1 md:gap-1.5">
          {/* Named for what it counts: the UX sizes below have the same four names. */}
          <legend className="mb-1 font-semibold text-[0.75rem] text-grey md:float-left md:mr-2 md:mb-0">
            Code size
          </legend>
          {SIZE_NAMES.map((name, at) => {
            const level = at as Level;
            const on = filter.sizes.includes(level);
            return (
              <button
                key={name}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  onChange({
                    ...filter,
                    sizes: on
                      ? filter.sizes.filter((other) => other !== level)
                      : [...filter.sizes, level],
                  });
                }}
                className={chip(on)}
              >
                <Dot level={level} />
                {name}
              </button>
            );
          })}
        </fieldset>
        {people.length > 1 ? (
          <fieldset className="flex flex-wrap items-center gap-1.5">
            <legend className="float-left mr-2 font-semibold text-[0.75rem] text-grey">
              Pushed by
            </legend>
            {people.map((name) => {
              const on = filter.by === name;
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    onChange({ ...filter, by: on ? null : name });
                  }}
                  className={chip(on)}
                >
                  {name}
                </button>
              );
            })}
          </fieldset>
        ) : null}
        {/* Only the changes that look or work differently, each with its screenshots. On a line
            of its own and last, so its sizes open beside it and move nothing: they have the
            code sizes' names, and a chip that took another's place would be pressed for it. */}
        <div className="flex basis-full flex-wrap items-center gap-x-5 gap-y-2">
          <button
            type="button"
            aria-pressed={!!filter.ux}
            onClick={() => {
              // Their sizes go with them: a size left on would hide everything else unseen.
              onChange({ ...filter, ux: !filter.ux, uxSizes: [] });
            }}
            className={chip(!!filter.ux)}
          >
            <Images className="h-4 w-4" aria-hidden="true" />
            UX changes
          </button>
          {filter.ux ? (
            // How big for whoever uses the screen; only there while the UX changes are asked for.
            <fieldset className="flex flex-wrap items-center gap-1 md:gap-1.5">
              <legend className="mb-1 font-semibold text-[0.75rem] text-grey md:float-left md:mr-2 md:mb-0">
                UX size
              </legend>
              {UX_PICKS.filter((pick) => pick !== 'none' || unsized || uxSizes.includes(pick)).map(
                (pick) => {
                  const on = uxSizes.includes(pick);
                  return (
                    <button
                      key={pick}
                      type="button"
                      aria-pressed={on}
                      title={pick === 'none' ? 'Its entry says no size' : UX_MEANS[pick]}
                      onClick={() => {
                        onChange({
                          ...filter,
                          uxSizes: on
                            ? uxSizes.filter((other) => other !== pick)
                            : [...uxSizes, pick],
                        });
                      }}
                      className={chip(on)}
                    >
                      {/* The picture, not the dot: the mark its pill has on each change. */}
                      <UxMark level={pick === 'none' ? null : pick} />
                      {pick === 'none' ? 'Not sized' : SIZE_NAMES[pick]}
                    </button>
                  );
                },
              )}
            </fieldset>
          ) : null}
        </div>
      </div>
      {filtering(filter) ? (
        <p
          role="status"
          className="mt-1 flex flex-wrap items-center gap-x-3 text-[0.8125rem] text-ink2"
        >
          {shown === 0
            ? `None of the ${many(total)} match.`
            : `Showing ${shown.toLocaleString('en-US')} of ${many(total)}.`}
          <button
            type="button"
            onClick={() => {
              onChange(NO_FILTER);
            }}
            className={cn(LINK, 'inline-flex min-h-11 items-center md:min-h-8')}
          >
            Clear filters
          </button>
        </p>
      ) : null}
    </search>
  );
}

const TYPES = { new: 'New', improved: 'Improved', fix: 'Fix' } as const;
/** Entries were asked for from here on (CLAUDE.md, The change log): midnight Pacific. */
const ENTRIES_FROM = '2026-11-26T08:00:00.000Z';
/** A UX change has screenshots of every screen it changed from here on: midnight Pacific. */
const UX_SHOTS_FROM = '2026-12-07T08:00:00.000Z';
/**
 * A change whose entry quotes no prompts, and says no reason, from when entries were asked for
 * (the owner, 2026-12-15: "I am not seeing the prompts Alfred is using to generate his changes").
 */
export function lacksPrompts(change: Change): boolean {
  return Boolean(
    change.entry &&
      !change.entry.noPrompts &&
      !(change.prompts && change.prompts.length > 0) &&
      change.at >= ENTRIES_FROM,
  );
}
const TAG = 'mr-1.5 rounded-full border border-line px-1.5 py-px font-semibold text-[0.6875rem]';

/**
 * How big a change is and how many tests it added, each a coloured pill (the owner, 2026-11-25:
 * "a couple details, maybe with some color coding. One for change size (lines of code and number
 * of surfaces/tabs impacted), the other for number of tests added"). Green, yellow, orange and
 * red, far enough apart to tell at a glance in light and dark; the words say the same, so the
 * colour is never all there is to go on.
 */
type Level = 0 | 1 | 2 | 3;
const LEVEL_COLOUR: Record<Level, string> = {
  0: '#3fa34d',
  1: '#d9a300',
  2: '#ea6c14',
  3: '#d1302a',
};
const SIZE_NAMES = ['Small', 'Medium', 'Large', 'Huge'] as const;
/** Lines of code up to which a change is small, medium and large; beyond, huge. */
const SIZE_LINES = [50, 250, 1000] as const;
/** From this many surfaces a change is one size bigger than its lines say. */
const MANY_SURFACES = 3;

export function sizeLevel(size: { lines: number; surfaces: string[] }): Level {
  const byLines = SIZE_LINES.filter((most) => size.lines >= most).length;
  return Math.min(3, byLines + (size.surfaces.length >= MANY_SURFACES ? 1 : 0)) as Level;
}

/** Tests added: the rule is usually one a change (CLAUDE.md, Tests), so more is yellow, then orange. */
function testsLevel(tests: number): Level | null {
  if (tests <= 0) return null;
  return tests <= 2 ? 0 : tests <= 5 ? 1 : 2;
}

function Dot({ level }: { level: Level | null }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block h-2 w-2 flex-none rounded-full"
      style={{ backgroundColor: level === null ? 'var(--grey)' : LEVEL_COLOUR[level] }}
    />
  );
}

/** A UX size's mark, wherever a code size has its dot: the filter's picture, in the size's colour. */
function UxMark({ level }: { level: Level | null }) {
  return (
    <Images
      aria-hidden="true"
      className="h-3.5 w-3.5 flex-none"
      style={{ color: level === null ? 'var(--grey)' : LEVEL_COLOUR[level] }}
    />
  );
}

function Pill({
  level,
  picture,
  title,
  children,
}: {
  level: Level | null;
  /** The UX pill: the filter's picture in the place of the dot, to tell it from the code's size. */
  picture?: boolean;
  title?: string;
  children: ReactNode;
}) {
  const colour = level === null ? 'var(--grey)' : LEVEL_COLOUR[level];
  return (
    <span
      title={title}
      className="inline-flex max-w-full items-center gap-1.5 rounded-[9px] border px-2 py-px font-semibold text-[0.6875rem] text-ink"
      style={{
        backgroundColor: `color-mix(in srgb, ${colour} ${level === null ? 8 : 18}%, transparent)`,
        borderColor: `color-mix(in srgb, ${colour} ${level === null ? 40 : 65}%, transparent)`,
      }}
    >
      {picture ? <UxMark level={level} /> : <Dot level={level} />}
      {children}
    </span>
  );
}

/** "● 2 small, ● 1 large, ● 1 not sized": how many of each size, those with none left out. */
function Tally({
  levels,
  picture,
}: {
  levels: readonly (Level | null)[];
  /** UX sizes: the picture their chips and pills have, not the code sizes' dot. */
  picture?: boolean;
}) {
  const names = [...SIZE_NAMES.map((name) => name.toLowerCase()), 'not sized'];
  return ([0, 1, 2, 3, null] as const)
    .map((level, at) => ({
      level,
      name: names[at] ?? '',
      n: levels.filter((one) => one === level).length,
    }))
    .filter(({ n }) => n > 0)
    .map(({ level, name, n }, at) => (
      // The comma is outside the piece that stays whole, so the line can turn after it.
      <Fragment key={name}>
        {at > 0 ? ', ' : ''}
        <span className="whitespace-nowrap">
          <span className="mr-1 inline-flex align-middle">
            {picture ? <UxMark level={level} /> : <Dot level={level} />}
          </span>
          {String(n)} {name}
        </span>
      </Fragment>
    ));
}

const lines = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'line' : 'lines'}`;

function list(names: string[]): string {
  return names.length <= 2
    ? names.join(' and ')
    : `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;
}

/**
 * "Medium UX change", "Large · 232 lines across 3 surfaces (one size up): Events, Home and Chat"
 * and "1 test added".
 */
function SizeAndTests({ change }: { change: Change }) {
  const { size, tests } = change;
  const ux = isUx(change);
  if (!size && tests === undefined && !ux) return null;
  const uxSize = uxLevel(change);
  return (
    <p className="mt-1.5 flex flex-wrap gap-1.5">
      {ux ? (
        <Pill
          level={uxSize}
          picture
          title={uxSize === null ? 'Its entry says no size' : UX_MEANS[uxSize]}
        >
          {uxSize === null ? 'UX change, not sized' : `${SIZE_NAMES[uxSize]} UX change`}
        </Pill>
      ) : null}
      {size ? <Pill level={sizeLevel(size)}>{sizeWords(size, change.surface)}</Pill> : null}
      {tests !== undefined ? (
        <Pill level={testsLevel(tests)}>
          {tests === 0
            ? 'No tests added'
            : tests > 0
              ? `${count(tests, 'test')} added`
              : `${count(-tests, 'test')} taken out`}
        </Pill>
      ) : null}
    </p>
  );
}

function sizeWords(size: { lines: number; surfaces: string[] }, surface: string): string {
  const name = SIZE_NAMES[sizeLevel(size)];
  if (size.lines === 0) return `${name} · no lines of code`;
  const surfaces = size.surfaces.length;
  if (surfaces === 0) {
    return `${name} · ${lines(size.lines)} ${surface === 'Other' ? 'of shared code' : 'behind the scenes'}`;
  }
  if (surfaces === 1) return `${name} · ${lines(size.lines)} in ${size.surfaces[0] ?? ''}`;
  // The surface it is listed under first, as the line above names it.
  const named = [...size.surfaces].sort((a, b) => Number(b === surface) - Number(a === surface));
  // Bigger than its lines alone make it: said, so it does not read as a mistake against the key.
  const bumped = surfaces >= MANY_SURFACES && size.lines < SIZE_LINES[2] ? ' (one size up)' : '';
  return `${name} · ${lines(size.lines)} across ${String(surfaces)} surfaces${bumped}: ${list(named)}`;
}

/** What the pills' colours mean, under On tests' summary. */
function SizeKey() {
  const item = (level: Level | null, text: string, picture = false) => (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {picture ? <UxMark level={level} /> : <Dot level={level} />}
      {text}
    </span>
  );
  return (
    <div className="mt-2.5 space-y-1 border-line border-t pt-2.5 text-[0.75rem] text-ink2 leading-[1.45]">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold text-grey">UX size</span>
        {SIZE_NAMES.map((name, at) => (
          <Fragment key={name}>
            {item(at as Level, `${name}, ${(UX_MEANS[at] ?? '').toLowerCase()}`, true)}
          </Fragment>
        ))}
      </p>
      <p className="text-grey">
        Judged by what changes for the person using the screen, and written in the change's entry.
        Not counted from the code.
      </p>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold text-grey">Code size</span>
        {item(0, `Small, under ${String(SIZE_LINES[0])} lines`)}
        {item(1, `Medium, under ${String(SIZE_LINES[1])}`)}
        {item(2, `Large, under ${SIZE_LINES[2].toLocaleString('en-US')}`)}
        {item(3, `Huge, ${SIZE_LINES[2].toLocaleString('en-US')} or more`)}
      </p>
      <p className="text-grey">
        Lines of code added and taken out; tests, notes and pictures are not counted. A change that
        touches {String(MANY_SURFACES)} or more surfaces is one size up.
      </p>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold text-grey">Tests</span>
        {item(0, '1 or 2, the usual')}
        {item(1, '3 to 5')}
        {item(2, '6 or more')}
        {item(null, 'None, or taken out')}
      </p>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-semibold text-grey">Database load</span>
        {item(0, 'Under 50 a day, or fewer')}
        {item(1, '50 to 199')}
        {item(2, `${String(FLAG_PER_DAY)}+, ${percent(FLAG_SHARE)} of all, or per item`)}
        {item(3, `${String(FLAG_PER_DAY * 5)}+`)}
        {item(null, 'No figure yet')}
      </p>
      <p className="text-grey">
        Extra requests a day: measured once released, guessed before. No pill: the change adds or
        takes out no database call.
      </p>
    </div>
  );
}

/**
 * How loud a change's load is: green for little or fewer requests, yellow for some, orange from
 * the flag (FLAG_PER_DAY a day, FLAG_SHARE of all, or a call made once per item), red for five
 * times that.
 */
export function loadLevel(load: Load): Level | null {
  if (load.tooEarly || (load.unknown > 0 && load.perDay === 0)) return null;
  // What a later release took out adds nothing now.
  if (load.how === 'measured' && load.calls.some((call) => call.until) && !load.flagged) return 0;
  if (load.perDay >= FLAG_PER_DAY * 5 || load.share >= FLAG_SHARE * 5) return 3;
  if (load.flagged) return 2;
  return load.perDay >= 50 ? 1 : 0;
}

/** "+380 requests a day since its release (0.4% of all)", and the like. */
export function loadWords(load: Load): string {
  if (load.tooEarly) return 'Database load · too early to measure, under a day since its release';
  if (load.calls.every((call) => call.kind === 'rewritten')) {
    return 'Database load · same calls as before';
  }
  const unknown = load.unknown > 0 ? `no estimate for ${count(load.unknown, 'new call')}` : '';
  if (load.unknown > 0 && load.calls.every((call) => call.unknown === true || call.perDay === 0)) {
    return `Database load · ${unknown}`;
  }
  const share =
    load.perDay > 0
      ? ` (${percent(load.share)} of all requests)`
      : load.perDay < 0
        ? ` (saves ${percent(load.share)} of all requests)`
        : '';
  const each =
    load.how === 'estimated' && load.calls.some((call) => call.perItem)
      ? ', more for each item in a list'
      : '';
  const gone = load.how === 'measured' && load.calls.some((call) => call.until) && !load.flagged;
  const when =
    load.how === 'measured'
      ? gone
        ? 'while it ran; a later release took it out'
        : load.kept
          ? `in the ${count(load.days ?? 1, 'day')} after its release, saved`
          : `over ${count(load.days ?? 1, 'day')} since its release`
      : 'once released, a guess';
  const plural = Math.abs(load.perDay) === 1 ? 'request' : 'requests';
  const rest = unknown ? `; ${unknown}` : '';
  return `Database load · ${signed(load.perDay)} ${plural} a day${share}${each}, ${when}${rest}`;
}

const CALL_KIND: Record<CallKind, string> = {
  new: 'new call',
  more: 'called more',
  fewer: 'called less',
  'taken out': 'taken out',
  replaced: 'replaced',
  'now a fallback': 'now only a fallback',
  rewritten: 'rewritten function',
  fallback: 'fallback only',
};
type CallKind = Load['calls'][number]['kind'];

/** What the list under a load pill ends with: how its figures were come by. */
function loadNote(load: Load): string {
  if (load.how === 'measured') {
    const notes = [
      load.kept
        ? `Saved for good, from the ${count(load.days ?? 7, 'day')} after the release.`
        : 'Measured from the request logs.',
    ];
    if (load.calls.some((call) => call.kind === 'new')) {
      notes.push(
        `A new call: its requests a day ${load.kept ? 'in those days' : 'since the release'}.`,
      );
    }
    if (load.calls.some((call) => call.kind !== 'new' && call.kind !== 'fallback')) {
      notes.push(
        'A call made before: its requests a day since, less the week before (or since it was first made, if later).',
      );
    }
    if (load.calls.some((call) => call.basis.includes('split with'))) {
      notes.push('A call that several changes released together all touch is split between them.');
    }
    return notes.join(' ');
  }
  const notes: string[] = [];
  if (load.calls.some((call) => call.kind !== 'rewritten' && !call.unknown && call.perDay > 0)) {
    notes.push(
      'A guess: a new call runs about as often as the busiest live call beside it in the code, so it may be less.',
    );
  }
  if (load.calls.some((call) => call.perDay < 0)) {
    notes.push(
      "A call the change takes out, replaces or keeps only as a fallback is subtracted at today's figure; a fallback's saving starts once its migration is applied. Once released, the request logs say what it really saved.",
    );
  }
  if (load.unknown > 0) {
    notes.push(
      `No live call sits near ${load.unknown === 1 ? 'the new call' : 'these new calls'} in the code, so there is nothing to estimate from: look again once it is released.`,
    );
  }
  if (load.calls.some((call) => call.kind === 'rewritten')) {
    notes.push(
      'A rewritten function is called as often as before; each call may cost more or less.',
    );
  }
  if (load.calls.some((call) => call.kind === 'fallback')) {
    notes.push(
      'A fallback runs only while the database lacks the newer function, so it adds nothing once its migration is applied.',
    );
  }
  return notes.join(' ');
}

/** A change's load pill; a tap shows each call and how its figure was come by. */
function ChangeLoad({ change }: { change: Change }) {
  const source = useContext(LoadContext);
  const load = useMemo(() => loadOf(change, source), [change, source]);
  if (!load) return null;
  return (
    <details className="group mt-1.5">
      <summary className="inline-flex max-w-full cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <Pill level={loadLevel(load)}>
          {loadWords(load)}
          <span aria-hidden="true" className="text-grey group-open:rotate-90">
            ›
          </span>
        </Pill>
      </summary>
      <ul className="mt-1.5 space-y-1 border-line border-l-2 pl-2.5 text-[0.75rem] text-ink2 leading-[1.45]">
        {load.calls.map((call) => (
          <li key={call.endpoint}>
            <span className="font-semibold text-ink">{shortName(call.endpoint)}</span>{' '}
            <span className="whitespace-nowrap text-grey">
              {call.endpoint.startsWith('rpc:') ? 'function' : 'table read'}
            </span>{' '}
            <span className="whitespace-nowrap">
              · {CALL_KIND[call.kind]}
              {call.kind === 'rewritten' || call.kind === 'fallback' || load.tooEarly
                ? ''
                : call.unknown
                  ? ' · no estimate'
                  : ` · ${signed(call.perDay)} a day`}
            </span>
            {call.perItem ? <span className="whitespace-nowrap"> · once for each item</span> : null}
            {/* For a call with nothing to go by, that is said once, below. */}
            {call.unknown && !call.at ? null : (
              <span className="block text-grey">
                {[call.unknown ? null : call.basis, call.at].filter(Boolean).join(' · ')}
              </span>
            )}
          </li>
        ))}
        <li className="text-grey">{loadNote(load)}</li>
      </ul>
    </details>
  );
}

/**
 * Above the change log's tabs: the changes whose database load is flagged, waiting, staged or
 * lately released, the heaviest first, then any not released yet whose new calls could not be
 * guessed at, each a link to it. Nothing while there are none.
 */
function HeavyChanges({
  source,
  waiting,
  staged,
  releases,
}: {
  source: LoadSource;
  waiting: Change[];
  staged: Change[];
  releases: Release[];
}) {
  const heavy = useMemo(() => {
    const flagged: { change: Change; load: Load; where: string }[] = [];
    const unknown: { change: Change; load: Load; where: string }[] = [];
    const add = (change: Change, where: string) => {
      const load = loadOf(change, source);
      if (load?.flagged) flagged.push({ change, load, where });
      else if (load?.how === 'estimated' && load.unknown > 0) {
        unknown.push({ change, load, where });
      }
    };
    for (const change of waiting) add(change, 'On tests');
    for (const change of staged) add(change, 'Staged');
    for (const release of releases) for (const change of release.changes) add(change, 'Released');
    return [
      ...flagged.sort((a, b) => b.load.perDay - a.load.perDay).slice(0, 5),
      ...unknown.slice(0, 3),
    ];
  }, [source, waiting, staged, releases]);
  if (heavy.length === 0) return null;
  return (
    <section aria-labelledby="heavy-changes" className={cn(CARD, 'mb-3')}>
      <h3 id="heavy-changes" className="font-semibold text-[0.875rem] text-ink">
        Changes that add database load
      </h3>
      <p className="mt-0.5 text-[0.75rem] text-grey leading-[1.45]">
        {String(FLAG_PER_DAY)} or more requests a day, {percent(FLAG_SHARE)} of all requests, or a
        call made once for each item in a list; and changes on their way with new calls nothing can
        be guessed from. Released changes are measured, the rest guessed. Tap one to open it.
      </p>
      <ul className="mt-2 space-y-2">
        {heavy.map(({ change, load, where }) => (
          <li key={change.sha} className="text-[0.8125rem] leading-[1.4]">
            <a
              href={`/change/${change.key}`}
              className="font-semibold text-ink underline-offset-2 hover:underline"
            >
              {change.entry?.title ?? change.title}
            </a>
            <span className="text-[0.75rem] text-grey">
              {' '}
              · {where} · {change.by}
            </span>
            <span className="mt-1 block">
              <Pill level={loadLevel(load)}>{loadWords(load)}</Pill>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One change: its entry's title and summary where it has one, else its commit's first line. */
function ChangeRow({
  change,
  shots,
  lit = false,
  wantsEntry = false,
}: {
  change: Change;
  /** Where its screenshots are served from. */
  shots: string;
  lit?: boolean;
  /** Not released yet: one without an entry says so, while it can still be written. */
  wantsEntry?: boolean;
}) {
  return (
    <li
      id={`change-${change.sha}`}
      className={cn('scroll-mt-32 py-2', lit && '-mx-2 rounded-[10px] bg-tint px-2')}
    >
      {change.ios ? (
        <p className="mb-2.5 rounded-[8px] border border-line bg-canvas px-2 py-1.5 font-semibold text-[0.75rem] text-ink">
          iPhone app {change.ios} was built here. It includes this change and everything below it.
        </p>
      ) : null}
      <ChangeBody change={change} shots={shots} wantsEntry={wantsEntry} />
    </li>
  );
}

/** What a change says of itself: title, summary and screenshots, then its surface and code. */
function ChangeBody({
  change,
  shots,
  wantsEntry = false,
  author = true,
  comments = true,
}: {
  change: Change;
  shots: string;
  wantsEntry?: boolean;
  /** Left out where the row says who pushed it. */
  author?: boolean;
  /** Left out where the row puts them itself, after its other columns. */
  comments?: boolean;
}) {
  const bugs = useBugTags().get(change.key) ?? [];
  return (
    <>
      <p className={cn('text-[0.875rem] text-ink leading-[1.4]', change.entry && 'font-semibold')}>
        {/* Tagged with the bugs it brought in or fixed (Admin › Bugs, the owner, 2026-12-04). */}
        {bugs.map(({ bug, role }) => (
          <a
            key={`${role}-${bug.file}`}
            href={`/?view=bugs#${bugAnchor(bug)}`}
            title={bug.title}
            aria-label={`${role === 'brought' ? 'Brought in a bug' : 'Fixed a bug'}: ${bug.title}`}
            className={cn(
              TAG,
              'underline underline-offset-2 hover:bg-tint',
              role === 'brought'
                ? 'border-destructive/40 text-destructive'
                : 'border-emphasis/40 text-emphasis',
            )}
          >
            {role === 'brought' ? 'Brought in a bug' : 'Fixed a bug'} ›
          </a>
        ))}
        {change.entry?.type ? (
          <span className={cn(TAG, 'text-ink2')}>{TYPES[change.entry.type]}</span>
        ) : wantsEntry && !change.entry && change.at >= ENTRIES_FROM ? (
          <span className={cn(TAG, 'text-destructive')}>No entry</span>
        ) : null}
        {change.entry?.title ?? change.title}
      </p>
      {change.entry?.summary ? (
        <p className="mt-1 text-[0.8125rem] text-ink2 leading-[1.45]">{change.entry.summary}</p>
      ) : null}
      {change.entry && change.entry.shots.length > 0 ? (
        <Shots title={change.entry.title} list={change.entry.shots} from={shots} />
      ) : change.entry?.ux && change.at >= UX_SHOTS_FROM ? (
        // The rule asks for every screen that changed, before and after: this one has none yet.
        // Not said of the changes made before the rule, which were marked and sized afterwards.
        <p className="mt-1 font-semibold text-[0.75rem] text-destructive">
          A UX change with no screenshots yet
        </p>
      ) : null}
      <p className="mt-0.5 text-[0.6875rem] text-grey">
        {change.surface} · {author ? `${change.by} · ` : ''}
        <a
          href={`${REPOSITORY}/commit/${change.sha}`}
          aria-label={`The code of this change, ${change.sha}`}
          className="underline underline-offset-2"
        >
          code
        </a>
        {' · '}
        <ShareChange change={change} />
      </p>
      <SizeAndTests change={change} />
      <ChangeLoad change={change} />
      {change.prompts && change.prompts.length > 0 ? (
        <Prompts prompts={change.prompts} thread={change.thread} by={change.by} />
      ) : lacksPrompts(change) ? (
        // Every entry ends with the prompts that led to it (CLAUDE.md, The change log).
        <p className="mt-1.5 font-semibold text-[0.8125rem] text-destructive">
          No prompts, and no reason given
        </p>
      ) : change.entry?.noPrompts ? (
        <p className="mt-1.5 text-[0.8125rem] text-ink2">
          No prompts: {change.entry.noPrompts.replace(/^none\s*[,:;.\u2014-]?\s*/i, '') || 'none'}
        </p>
      ) : null}
      {comments ? <ChangeComments change={commented(change)} /> : null}
    </>
  );
}

/**
 * A link to this one change, to send in a chat (the owner, 2026-12-03): /change/<key>, which
 * opens the change log where the change is now (site.tsx).
 */
function ShareChange({ change }: { change: Change }) {
  const title = change.entry?.title ?? change.title;
  return (
    <ShareLink
      url={`${window.location.origin}/change/${change.key}`}
      title={title}
      label={`Share a link to this change: ${title}`}
    />
  );
}

/**
 * Which side of a change a screenshot is, and of what screen, from its label: an entry writes
 * "Before: Chat, keyboard up" and "After: Chat, keyboard up" (admin/changes/README.md). One
 * that says neither is a picture on its own, and its label is all there is.
 */
export function shotSide(label: string): { side: 'Before' | 'After' | null; screen: string } {
  // "After joining" is a picture's own name, not a side: a side ends there or at a colon or comma.
  const match = /^(before|after)(?:\s*[:,]\s*(.*))?$/i.exec(label.trim());
  if (!match) return { side: null, screen: label.trim() };
  return {
    side: match[1]?.toLowerCase() === 'before' ? 'Before' : 'After',
    screen: (match[2] ?? '').trim(),
  };
}

/**
 * A change's screenshots (the owner, 2026-12-07: "all the screens that change ... scroll the
 * before and after in one scrollable gallery"): one row that scrolls sideways, each screen's
 * before and after next to each other under the screen's name. Opening one opens them all large,
 * a screen at a time, on that picture's screen (ScreensViewer).
 */
export function Shots({ title, list, from }: { title: string; list: Shot[]; from: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const name = (shot: Shot, index: number) =>
    `${shot.label || `Screenshot ${index + 1}`}${list.length > 1 ? ` · ${index + 1} of ${list.length}` : ''}`;
  // A screen's pictures stand together: those next to each other that name the same screen.
  const screens: { screen: string; shots: { shot: Shot; index: number; side: string | null }[] }[] =
    [];
  list.forEach((shot, index) => {
    const { side, screen } = shotSide(shot.label);
    const last = screens.at(-1);
    const one = { shot, index, side };
    if (side && last?.shots.every((other) => other.side) && last.screen === screen) {
      last.shots.push(one);
    } else screens.push({ screen: side ? screen : '', shots: [one] });
  });
  // What a picture on its own shows: its label, where it is not one side of a screen.
  const alone = (shots: { shot: Shot; side: string | null }[]) => {
    const only = shots.length === 1 ? shots[0] : undefined;
    return only && !only.side ? only.shot.label : '';
  };
  // The opened picture's screen, and which of that screen's pictures it is.
  const on = screens.findIndex((group) => group.shots.some((one) => one.index === open));
  const at =
    on < 0
      ? null
      : { screen: on, shot: screens[on]?.shots.findIndex((one) => one.index === open) ?? 0 };
  return (
    <>
      {/* One row, scrolled sideways; a keyboard reaches each picture's button, which scrolls it in. */}
      <div className="mt-2 flex gap-4 overflow-x-auto pb-1.5">
        {screens.map((group) => (
          <figure key={group.shots[0]?.shot.file} className="m-0 flex-none">
            <div className="flex gap-1.5">
              {group.shots.map(({ shot, index, side }) => (
                <div key={shot.file}>
                  <button
                    type="button"
                    aria-label={`Open ${name(shot, index)}: ${title}`}
                    className="block cursor-zoom-in rounded-[10px]"
                    onClick={(event) => {
                      opener.current = event.currentTarget;
                      setOpen(index);
                    }}
                  >
                    <img
                      src={`${from}${shot.file}`}
                      alt=""
                      loading="lazy"
                      className="h-auto max-h-[220px] w-auto max-w-[min(320px,78vw)] rounded-[10px] border border-line"
                    />
                  </button>
                  {/* Which of the two it is; or, on its own, what it shows. */}
                  {side || shot.label ? (
                    <p className="mt-1 max-w-[min(320px,78vw)] text-[0.6875rem] text-grey">
                      {side ?? shot.label}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
            {group.screen ? (
              <figcaption className="mt-0.5 max-w-[min(640px,78vw)] font-semibold text-[0.6875rem] text-ink2">
                {group.screen}
              </figcaption>
            ) : null}
          </figure>
        ))}
      </div>
      {at ? (
        <ScreensViewer
          title={title}
          open={at}
          screens={screens.map((group) => ({
            // Above its pictures: the screen, or for a picture on its own what it shows.
            name: group.screen || alone(group.shots) || title,
            shots: group.shots.map(({ shot, index, side }) => ({
              url: `${from}${shot.file}`,
              label: `${shot.label || `Screenshot ${index + 1}`}: ${title}`,
              caption: side ?? '',
            })),
          }))}
          onClose={() => {
            setOpen(null);
            opener.current?.focus();
          }}
        />
      ) : null}
    </>
  );
}

/** A change as its comments know it: its key, what it is called, and who made it. */
const commented = (change: Change) => ({
  key: change.key,
  title: change.entry?.title ?? change.title,
  by: change.by,
});

/**
 * What was typed to get a change made (the owner, 2026-11-25: "add all the prompts used for
 * each change ... in an expandable view"): closed, how many; open, each as it was typed, in
 * order, from the prompt that started the work (2026-12-07: "capture the full prompt thread"),
 * and between two, in a line, what Claude answered where the next one needs it. Drawn only once
 * opened: a week is hundreds of changes.
 */
function Prompts({
  prompts,
  thread,
  by,
}: {
  prompts: string[];
  thread?: Change['thread'];
  by: string;
}) {
  const [open, setOpen] = useState(false);
  // Each turn with its place; a prompt also with its number among the prompts.
  let typed = 0;
  const turns = (thread ?? prompts.map((text) => ({ by: 'person' as const, text }))).map(
    (turn, at) => {
      if (turn.by === 'person') typed += 1;
      return { ...turn, at, number: typed };
    },
  );
  const answered = turns.some((turn) => turn.by === 'claude');
  return (
    <details
      className="mt-0.5"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      {/* The whole line is pressed, and on a phone it is as tall as a finger needs. */}
      <summary className="min-h-11 cursor-pointer content-center font-semibold text-[0.8125rem] text-ink2 md:min-h-8">
        {count(prompts.length, 'prompt')}
      </summary>
      {open ? (
        <>
          <p className="text-[0.75rem] text-ink2 leading-[1.45]">
            What {by} typed, or chose on a question card, in the conversation behind this change,
            from the prompt that started it; changes from the same conversation show the same
            prompts.
            {answered
              ? ' A line marked Claude says briefly what Claude found, asked or proposed, where the next prompt depends on it.'
              : ''}{' '}
            Other people’s names and anything private are left out.
          </p>
          <ol className="mt-1.5 mb-3 space-y-2">
            {turns.map((turn) =>
              turn.by === 'claude' ? (
                <li key={turn.at} className="flex gap-2">
                  {prompts.length > 1 ? (
                    <span aria-hidden="true" className="w-4 flex-none" />
                  ) : null}
                  {/* Not typed by anybody: a line of its own kind, under the prompt it answers. */}
                  <p className="min-w-0 flex-1 break-words pl-[13px] text-[0.75rem] text-ink2 leading-[1.45]">
                    <span className="font-semibold">Claude:</span> {turn.text}
                  </p>
                </li>
              ) : (
                <li key={turn.at} className="flex gap-2">
                  {/* Which came first, where there is more than one. */}
                  {prompts.length > 1 ? (
                    <span
                      aria-hidden="true"
                      className="w-4 flex-none pt-1.5 text-right font-semibold text-[0.75rem] text-grey"
                    >
                      {turn.number}
                    </span>
                  ) : null}
                  {/* As typed, line breaks and all; a run of spaces shows as one. */}
                  <p className="max-h-72 min-w-0 flex-1 overflow-y-auto whitespace-pre-line break-words rounded-[8px] border-line border-l-[3px] bg-canvas px-2.5 py-1.5 text-[0.8125rem] text-ink2 leading-[1.45]">
                    {turn.text}
                  </p>
                </li>
              ),
            )}
          </ol>
        </>
      ) : null}
    </details>
  );
}

/** "Pushed by Wojtek at 8:55 AM on Nov 17": who wrote a waiting change and when it reached tests. */
export function pushedLine(change: Pick<Change, 'by' | 'at'>): string {
  const at = new Date(change.at);
  const time = at.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: ZONE,
  });
  const month = at.toLocaleDateString('en-US', { month: 'short', timeZone: ZONE });
  const day = Number(at.toLocaleDateString('en-US', { day: 'numeric', timeZone: ZONE }));
  const clock = time.replace(/\s?(AM|PM)$/, (_, half: string) => half.toLowerCase());
  return `Pushed by ${change.by} at ${clock} on ${month} ${ordinal(day)}`;
}

/** 1st, 2nd, 3rd, 4th, 11th, 22nd. */
function ordinal(n: number): string {
  const tens = n % 100;
  const end = tens >= 11 && tens <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return `${String(n)}${end}`;
}

/** How long ago, in whole days: today, 1 day, 16 days. */
function daysSince(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return days <= 0 ? 'today' : count(days, 'day');
}

/** "Alfred 51, Wojtek 22": how many of the changes fall under each name, most first. */
function shares(changes: Change[], of: (change: Change) => string): string {
  const found = new Map<string, number>();
  for (const change of changes) found.set(of(change), (found.get(of(change)) ?? 0) + 1);
  return (
    [...found]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      // A name and its number stay on one line.
      .map(([name, n]) => `${name} ${String(n)}`.replaceAll(' ', '\u00a0'))
      .join(', ')
  );
}

/** The columns of On tests from a tablet's width: the change, who pushed it when, and the tick. */
const WAITING_COLUMNS = 'md:grid md:grid-cols-[minmax(0,1fr)_15.5rem_8.5rem] md:gap-x-5';

function OnTests({
  changes,
  total,
  filter,
  asOf,
  live,
  lastPush,
  marks,
}: {
  /** The search and the filters, drawn under the note. */
  filter: ReactNode;
  /** What is waiting, less what the search and the filters leave out. */
  changes: Change[];
  /** How many are waiting in all. */
  total: number;
  asOf: string | null;
  live: boolean;
  /** When main was last pushed, for the summary. */
  lastPush: string | null;
  marks: ReadyMarks;
}) {
  // The ticks: being read, not to be had (null), or by change.
  const [ready, setReady] = useState<Map<string, ReadyMark> | null | 'reading'>('reading');
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void marks.load().then((found) => {
      if (live) setReady(found);
    });
    return () => {
      live = false;
    };
  }, [marks]);

  // An org admin of the club sees the ticks and makes none.
  const canChange = useCanChange();
  // Shown at once and taken back if the database refuses.
  const mark = async (key: string, on: boolean) => {
    if (!(ready instanceof Map)) return;
    const before = ready;
    const next = new Map(ready);
    if (on) next.set(key, { by: 'you', at: new Date().toISOString() });
    else next.delete(key);
    setReady(next);
    setProblem(null);
    const refused = await marks.set(key, on);
    if (refused) {
      setReady(before);
      setProblem(`That tick was not saved: ${refused}`);
    }
  };

  const ticked =
    ready instanceof Map ? changes.filter((change) => ready.has(change.key)).length : 0;
  const unwritten = changes.filter((c) => !c.entry && c.at >= ENTRIES_FROM).length;
  const unprompted = changes.filter(lacksPrompts).length;
  const sized = changes.flatMap((change) => (change.size ? [change.size] : []));
  const uxChanges = changes.filter(isUx);
  const testsTotal = changes.reduce((sum, change) => sum + Math.max(0, change.tests ?? 0), 0);
  const withTests = changes.filter((change) => (change.tests ?? 0) > 0).length;
  const takenOut = changes.reduce((sum, change) => sum + Math.max(0, -(change.tests ?? 0)), 0);
  const oldest = changes.reduce<string | null>(
    (first, change) => (first === null || change.at < first ? change.at : first),
    null,
  );
  const newest = changes.reduce<string | null>(
    (last, change) => (last === null || change.at > last ? change.at : last),
    null,
  );
  // With many waiting, the ticked ones can be put away to see what is left to try.
  const [hideTicked, setHideTicked] = useState(false);
  const shown =
    hideTicked && ready instanceof Map
      ? changes.filter((change) => !ready.has(change.key))
      : changes;

  return (
    <div>
      <Note>
        On the test site and not staged or live yet. Tick Ready for main once you have tried a
        change on the test site; every administrator sees the ticks.{' '}
        {asOf
          ? live
            ? `This list was last updated ${when(asOf)} Pacific, and updates whenever the test site or the live site is pushed.`
            : `This list is as of ${when(asOf)} Pacific, when this site was last built: the test site did not answer for anything newer.`
          : null}
      </Note>
      {total > 0 ? filter : null}
      {changes.length === 0 ? (
        <p className={cn(CARD, 'mt-3 text-[0.875rem] text-ink')}>
          {total === 0
            ? 'Nothing is waiting: everything on the test site is staged or live.'
            : `None of the ${count(total, 'change')} waiting match the search and filters above.`}
        </p>
      ) : (
        <>
          <section aria-label="Summary of what is waiting" className={cn(CARD, 'mt-3')}>
            <h3 className="font-bold font-head text-[1rem] text-ink">
              {count(total, 'change')} waiting for main
              {changes.length === total ? '' : `, ${String(changes.length)} shown`}
            </h3>
            <dl className="mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-[0.8125rem] text-ink leading-[1.45]">
              <dt className="text-grey">Ready for main</dt>
              <dd>
                {ready === 'reading'
                  ? 'Reading…'
                  : ready === null
                    ? 'Not available: the ticks could not be read from the club’s database.'
                    : `${String(ticked)} ticked, ${String(changes.length - ticked)} not yet`}
              </dd>
              <dt className="text-grey">Pushed by</dt>
              <dd>{shares(changes, (change) => change.by)}</dd>
              <dt className="text-grey">Surfaces</dt>
              <dd>{shares(changes, (change) => change.surface)}</dd>
              {uxChanges.length > 0 ? (
                <>
                  <dt className="text-grey">UX size</dt>
                  <dd>
                    {count(uxChanges.length, 'UX change')}:{' '}
                    <Tally levels={uxChanges.map(uxLevel)} picture />
                  </dd>
                </>
              ) : null}
              {sized.length > 0 ? (
                <>
                  <dt className="text-grey">Code size</dt>
                  <dd>
                    {lines(sized.reduce((sum, size) => sum + size.lines, 0))} of code:{' '}
                    <Tally levels={sized.map(sizeLevel)} />
                  </dd>
                  <dt className="text-grey">Tests</dt>
                  <dd>
                    {testsTotal === 0
                      ? 'None added'
                      : `${String(testsTotal)} added, in ${String(withTests)} of the ${count(changes.length, 'change')}`}
                    {testsTotal > 0 ? ': ' : null}
                    {(
                      [
                        [0, '1 or 2'],
                        [1, '3 to 5'],
                        [2, '6 or more'],
                      ] as const
                    )
                      .map(([level, words]) => ({
                        level,
                        words,
                        n: changes.filter((change) => testsLevel(change.tests ?? 0) === level)
                          .length,
                      }))
                      .filter(({ n }) => n > 0)
                      .map(({ level, words, n }, at) => (
                        // The comma is outside the piece that stays whole, so the line can turn after it.
                        <Fragment key={level}>
                          {at > 0 ? ', ' : ''}
                          <span className="whitespace-nowrap">
                            <span className="mr-1 inline-flex align-middle">
                              <Dot level={level} />
                            </span>
                            {String(n)} with {words}
                          </span>
                        </Fragment>
                      ))}
                    {takenOut > 0 ? `; ${count(takenOut, 'test')} taken out` : null}
                  </dd>
                </>
              ) : null}
              {newest ? (
                <>
                  <dt className="text-grey">Newest</dt>
                  <dd>Pushed to tests {when(newest)}</dd>
                </>
              ) : null}
              {oldest ? (
                <>
                  <dt className="text-grey">Oldest</dt>
                  <dd>
                    On tests since {when(oldest)} ({daysSince(oldest)})
                  </dd>
                </>
              ) : null}
              {lastPush ? (
                <>
                  <dt className="text-grey">Main</dt>
                  <dd>Last pushed {when(lastPush)}</dd>
                </>
              ) : null}
              {unwritten > 0 ? (
                <>
                  <dt className="text-grey">No entry</dt>
                  <dd>{count(unwritten, 'change')} with no summary written yet</dd>
                </>
              ) : null}
              {unprompted > 0 ? (
                <>
                  <dt className="text-grey">No prompts</dt>
                  <dd className="text-destructive">
                    {count(unprompted, 'entry', 'entries')} with no prompts and no reason given
                  </dd>
                </>
              ) : null}
            </dl>
            {sized.length > 0 ? <SizeKey /> : null}
          </section>
          {problem ? (
            <p role="alert" className="mt-2 text-[0.8125rem] text-destructive">
              {problem}
            </p>
          ) : null}
          {ready instanceof Map && ticked > 0 ? (
            <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2.5 text-[0.8125rem] text-ink2">
              <input
                type="checkbox"
                checked={hideTicked}
                onChange={(event) => {
                  setHideTicked(event.target.checked);
                }}
                className="h-5 w-5 flex-none accent-action"
              />
              Show only what is not ticked yet
            </label>
          ) : null}
          <div className={cn(CARD, 'mt-3 py-1')}>
            <div
              aria-hidden="true"
              className={cn(
                'hidden border-line border-b py-2 font-semibold text-[0.75rem] text-grey',
                WAITING_COLUMNS,
              )}
            >
              <span>Change</span>
              <span>Pushed to tests</span>
              <span>Ready for main</span>
            </div>
            <ul className="divide-y divide-line">
              {shown.map((change) => {
                const tick = ready instanceof Map ? ready.get(change.key) : undefined;
                return (
                  <li key={change.sha} className={cn('py-2.5', WAITING_COLUMNS)}>
                    <div>
                      <ChangeBody
                        change={change}
                        shots="/on-tests/shots/"
                        wantsEntry
                        author={false}
                        comments={false}
                      />
                    </div>
                    <p className="mt-1 text-[0.75rem] text-ink2 leading-[1.4] md:mt-0.5">
                      {pushedLine(change)}
                    </p>
                    {ready instanceof Map ? (
                      <label className="mt-1 flex min-h-11 cursor-pointer items-center gap-2.5 text-[0.8125rem] text-ink md:mt-0 md:min-h-0 md:items-start">
                        <input
                          type="checkbox"
                          checked={tick !== undefined}
                          disabled={!canChange}
                          onChange={(event) => {
                            void mark(change.key, event.target.checked);
                          }}
                          className="h-5 w-5 flex-none accent-action"
                        />
                        <span>
                          {/* Under its column's heading the words are only for a screen reader. */}
                          <span className={tick ? 'md:sr-only' : undefined}>Ready for main</span>
                          {tick ? (
                            <span className="block text-[0.6875rem] text-grey md:text-[0.75rem]">
                              Ticked by {tick.by ?? 'an administrator'},{' '}
                              {new Date(tick.at).toLocaleDateString('en-US', {
                                month: 'short',
                                day: 'numeric',
                                timeZone: ZONE,
                              })}
                            </span>
                          ) : null}
                        </span>
                      </label>
                    ) : null}
                    {/* Last in the row, under all three columns: after who pushed it and the tick. */}
                    <div className="md:col-span-3">
                      <ChangeComments change={commented(change)} />
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}

/** The releases week by week, newest first. */
function byWeek(releases: Release[]): [string, Release[]][] {
  const weeks = new Map<string, Release[]>();
  for (const release of releases) {
    weeks.set(release.week, [...(weeks.get(release.week) ?? []), release]);
  }
  return [...weeks].sort((a, b) => b[0].localeCompare(a[0]));
}

const changesIn = (releases: Release[]) => releases.reduce((n, r) => n + r.changes.length, 0);

/** "119 changes in 12 pushes"; only the changes for a week with days from before pushes were timed. */
function tally(releases: Release[]): string {
  const changes = count(changesIn(releases), 'change');
  return releases.every((release) => release.kind === 'release')
    ? `${changes} in ${count(releases.length, 'push', 'pushes')}`
    : changes;
}

/** Which weeks are open: the newest two, and any the reader opens. */
function useOpenWeeks(weeks: [string, Release[]][]) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const isOpen = (week: string, index: number) => index < 2 || opened.has(week);
  const open = (week: string) => {
    setOpened((current) => new Set(current).add(week));
  };
  return { isOpen, open, count: weeks.length };
}

function WeekHeading({
  week,
  current,
  children,
}: {
  week: string;
  /** The newest week, which is not over. */
  current: boolean;
  children?: ReactNode;
}) {
  return (
    <h3 className="mt-5 mb-2 flex flex-wrap items-baseline gap-x-2 font-bold font-head text-[1rem] text-ink">
      Week of {weekName(week)}
      {current ? ', so far' : ''}
      {children ? <span className="font-normal text-[0.75rem] text-grey">{children}</span> : null}
    </h3>
  );
}

function ShowWeek({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={cn(LINK, 'min-h-11 text-[0.8125rem]')}>
      {children}
    </button>
  );
}

/** Up to this many changes found, every week of them is open: more would be slow to draw. */
const OPEN_ALL_UP_TO = 300;

/** What is on staging and not on main yet: the next release, newest first. */
function Staged({
  changes,
  filtered,
  filter,
}: {
  changes: Change[];
  filtered: boolean;
  filter: ReactNode;
}) {
  return (
    <div>
      <Note>
        On staging and not on main yet: what the next release will bring, newest first. A change
        leaves On tests once it is staged, and moves to On main once it is released.
      </Note>
      {filter}
      {filtered && changes.length === 0 ? (
        <p className={cn(CARD, 'mt-3 text-[0.875rem] text-ink')}>
          No staged change matches the search and filters above.
        </p>
      ) : (
        <div className={cn(CARD, 'mt-3')}>
          <p className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-semibold text-[0.875rem] text-ink">
              Waiting for the next release
            </span>
            <span className="text-[0.75rem] text-grey">{count(changes.length, 'change')}</span>
          </p>
          <ul className="mt-1 divide-y divide-line">
            {changes.map((change) => (
              <ChangeRow key={change.sha} change={change} shots="/change-shots/" />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function OnMain({
  releases,
  focus,
  filtered,
  filter,
}: {
  releases: Release[];
  focus: string | null;
  /** The search and the filters, drawn under the note. */
  filter: ReactNode;
  /** The search or a filter has left some changes out. */
  filtered: boolean;
}) {
  const weeks = useMemo(() => byWeek(releases), [releases]);
  const { isOpen, open } = useOpenWeeks(weeks);
  const openAll = filtered && changesIn(releases) <= OPEN_ALL_UP_TO;
  // The week of the change asked for is opened, then the change is brought into view.
  const focusWeek = focus
    ? (releases.find((release) => release.changes.some((c) => c.sha === focus))?.week ?? null)
    : null;
  useEffect(() => {
    if (!focus) return;
    document.getElementById(`change-${focus}`)?.scrollIntoView({ block: 'center' });
  }, [focus]);

  return (
    <div>
      <Note>
        Every push to the live site and what it brought, newest first. Times are Pacific. Before
        November 22, pushes were not timed, so those changes are listed by day. A marker shows where
        each iPhone app version was built.
      </Note>
      {filter}
      {filtered && weeks.length === 0 ? (
        <p className={cn(CARD, 'mt-3 text-[0.875rem] text-ink')}>
          No change on main matches the search and filters above.
        </p>
      ) : null}
      {weeks.map(([week, inWeek], index) => (
        <section key={week} aria-label={`Week of ${weekName(week)}`}>
          <WeekHeading week={week} current={index === 0}>
            {tally(inWeek)}
          </WeekHeading>
          {isOpen(week, index) || week === focusWeek || openAll ? (
            <ul className="space-y-2">
              {inWeek.map((release) => (
                <li key={release.id} className={CARD}>
                  <p className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold text-[0.875rem] text-ink">
                      {release.kind === 'release'
                        ? `Pushed ${when(release.at)}`
                        : release.kind === 'day'
                          ? `${dayName(release.day)} (not timed)`
                          : 'Since the last push of the app'}
                    </span>
                    <span className="text-[0.75rem] text-grey">
                      {count(release.changes.length, 'change')}
                    </span>
                  </p>
                  <ul className="mt-1 divide-y divide-line">
                    {release.changes.map((change) => (
                      <ChangeRow
                        key={change.sha}
                        change={change}
                        shots="/change-shots/"
                        lit={change.sha === focus}
                      />
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          ) : (
            <ShowWeek
              onClick={() => {
                open(week);
              }}
            >
              Show this week
            </ShowWeek>
          )}
        </section>
      ))}
    </div>
  );
}

/** A change and the day it was pushed. */
interface Dated {
  change: Change;
  day: string;
  week: string;
}

/** The quarter of a day: '2026-Q4'. The day is already a Pacific one. */
export function quarterOf(day: string): string {
  return `${day.slice(0, 4)}-Q${String(Math.ceil(Number(day.slice(5, 7)) / 3))}`;
}

const QUARTERS = ['January to March', 'April to June', 'July to September', 'October to December'];

/** '2026-Q4' said: October to December 2026. */
export function quarterName(quarter: string): string {
  return `${QUARTERS[Number(quarter.slice(6)) - 1] ?? quarter} ${quarter.slice(0, 4)}`;
}

/** Some pushes' changes by surface, the part of the club they touched, in the surfaces' own order. */
function bySurface(releases: Release[], surfaces: string[]): [string, Dated[]][] {
  const found = new Map<string, Dated[]>();
  for (const release of releases) {
    for (const change of release.changes) {
      found.set(change.surface, [
        ...(found.get(change.surface) ?? []),
        { change, day: release.day, week: release.week },
      ]);
    }
  }
  const order = (surface: string) => {
    const at = surfaces.indexOf(surface);
    return at === -1 ? surfaces.length : at;
  };
  return [...found].sort((a, b) => order(a[0]) - order(b[0]));
}

function BySurface({
  releases,
  surfaces,
  filtered,
  filter,
  onShow,
}: {
  releases: Release[];
  surfaces: string[];
  /** The search and the filters, drawn under the note. */
  filter: ReactNode;
  /** The search or a filter has left some changes out. */
  filtered: boolean;
  onShow: (sha: string) => void;
}) {
  // Quarters outside, newest first; each surface opens on its own weeks (the owner,
  // 2026-11-25: "a timeline by week within each expansion", where each week had listed every
  // surface again).
  const quarters = useMemo(() => {
    const found = new Map<string, Release[]>();
    for (const release of releases) {
      const quarter = quarterOf(release.day);
      found.set(quarter, [...(found.get(quarter) ?? []), release]);
    }
    return [...found].sort((a, b) => b[0].localeCompare(a[0]));
  }, [releases]);
  // The newest week of all, which is not over.
  const currentWeek = releases.reduce((newest, r) => (r.week > newest ? r.week : newest), '');
  return (
    <div>
      <Note>
        Each quarter’s changes grouped by surface: the part of the club they touched. Open a surface
        to see its changes week by week, newest first, and tap a change to see it in On main. A
        change’s surface is the one its entry names, or else a guess from the files it touched.
      </Note>
      {filter}
      {filtered && quarters.length === 0 ? (
        <p className={cn(CARD, 'mt-3 text-[0.875rem] text-ink')}>
          No change on main matches the search and filters above.
        </p>
      ) : null}
      {quarters.map(([quarter, inQuarter], index) => (
        <section
          key={quarter}
          aria-label={quarterName(quarter)}
          className={index === 0 ? 'mt-5' : 'mt-9 border-line border-t pt-6'}
        >
          <h3 className="mb-2 flex flex-wrap items-baseline gap-x-2 font-bold font-head text-[1.125rem] text-ink">
            {quarterName(quarter)}
            {index === 0 ? ', so far' : ''}
            <span className="font-normal text-[0.75rem] text-grey">
              {count(changesIn(inQuarter), 'change')}
            </span>
          </h3>
          <div className="space-y-2">
            {bySurface(inQuarter, surfaces).map(([surface, changes]) => (
              <SurfaceTimeline
                key={surface}
                surface={surface}
                changes={changes}
                currentWeek={currentWeek}
                onShow={onShow}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

/** What the two surfaces that are not a part of the club hold, said beside their counts. */
const CATCH_ALLS: Record<string, string | undefined> = {
  'Behind the scenes': 'deploys, speed checks and notes that nobody sees',
  Other: 'shared code and database changes that belong to no one surface',
};

/** One surface in a quarter: closed, its count; open, its weeks, the newest of them open. */
function SurfaceTimeline({
  surface,
  changes,
  currentWeek,
  onShow,
}: {
  surface: string;
  changes: Dated[];
  currentWeek: string;
  onShow: (sha: string) => void;
}) {
  // Drawn only once opened: a quarter of one surface can be hundreds of changes.
  const [open, setOpen] = useState(false);
  const weeks = useMemo(() => {
    const found = new Map<string, Dated[]>();
    for (const dated of changes) found.set(dated.week, [...(found.get(dated.week) ?? []), dated]);
    return [...found].sort((a, b) => b[0].localeCompare(a[0]));
  }, [changes]);
  return (
    <details
      className={CARD}
      onToggle={(event) => {
        // A week inside toggling is not this.
        if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
      }}
    >
      <summary className="min-h-11 cursor-pointer content-center font-semibold text-[0.875rem] text-ink">
        {surface}{' '}
        <span className="ml-1 font-normal text-[0.75rem] text-grey">
          {count(changes.length, 'change')}
          {CATCH_ALLS[surface] ? `: ${CATCH_ALLS[surface]}` : ''}
        </span>
      </summary>
      {open ? (
        <div className="space-y-1.5 pb-1">
          {weeks.map(([week, inWeek], index) => (
            <SurfaceWeek
              key={week}
              surface={surface}
              week={week}
              changes={inWeek}
              current={week === currentWeek}
              startsOpen={index === 0}
              onShow={onShow}
            />
          ))}
        </div>
      ) : null}
    </details>
  );
}

/**
 * One week of a surface. Its heading names the surface too and stays under the site's tabs
 * while its changes scroll, so somebody far down a long week still knows where they are; a
 * press closes it. The day is said once, over the changes pushed that day.
 */
function SurfaceWeek({
  surface,
  week,
  changes,
  current,
  startsOpen,
  onShow,
}: {
  surface: string;
  week: string;
  changes: Dated[];
  current: boolean;
  startsOpen: boolean;
  onShow: (sha: string) => void;
}) {
  const [open, setOpen] = useState(startsOpen);
  return (
    <details
      open={open}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary className="sticky top-[var(--log-top,0px)] z-[1] flex min-h-11 cursor-pointer list-none flex-wrap items-baseline gap-x-2 rounded-[8px] bg-tint px-2.5 py-2.5 font-semibold text-[0.8125rem] text-ink [&::-webkit-details-marker]:hidden">
        {/* The row is a flex one, which drops the browser's own triangle. */}
        <span aria-hidden="true" className="w-3.5 text-[0.9375rem] text-ink2 leading-none">
          {open ? '▾' : '▸'}
        </span>
        <span>
          <span className="text-ink2">{surface} · </span>
          Week of {weekName(week)}
          {current ? ', so far' : ''}
        </span>
        <span className="font-normal text-[0.6875rem] text-grey">
          {count(changes.length, 'change')}
        </span>
      </summary>
      {open ? (
        <ul className="px-1 pb-2 text-[0.8125rem]">
          {changes.map(({ change, day }, index) => (
            <li key={change.sha}>
              {index === 0 || changes[index - 1]?.day !== day ? (
                <p className="mt-3 mb-0.5 font-semibold text-[0.6875rem] text-grey">
                  {dayName(day)}
                </p>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  onShow(change.sha);
                }}
                className="flex w-full items-start justify-between gap-3 py-1.5 text-left leading-[1.4]"
              >
                <span className="text-ink">
                  {change.entry?.title ?? change.title}
                  <span className="text-grey"> · {change.by}</span>
                </span>
                <span aria-hidden="true" className="text-grey">
                  ›
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  );
}

function Summary({
  releases,
  weeks: written,
  surfaces,
  focus = null,
}: {
  releases: Release[];
  weeks: Record<string, string[]>;
  surfaces: string[];
  /** The week a link asked for, by its Monday: brought into view. */
  focus?: string | null;
}) {
  const weeks = useMemo(() => byWeek(releases), [releases]);
  useEffect(() => {
    if (!focus) return;
    document.getElementById(`week-${focus}`)?.scrollIntoView({ block: 'start' });
  }, [focus]);
  return (
    <div>
      <Note>
        Each week in seven lines at most: what went live, what is staged and what is on the test
        site. Written on Thursday afternoon for Friday’s meeting and sent to the founders’ group
        chat; comment under a week to talk about it. The counts are worked out from the releases.
      </Note>
      {weeks.map(([week, inWeek], index) => {
        const lines = written[week] ?? [];
        const parts = bySurface(inWeek, surfaces)
          .sort((a, b) => b[1].length - a[1].length)
          .slice(0, 5)
          .map(([surface, changes]) => `${surface} ${String(changes.length)}`);
        return (
          <section
            key={week}
            id={`week-${week}`}
            aria-label={`Week of ${weekName(week)}`}
            className="scroll-mt-32"
          >
            <WeekHeading week={week} current={index === 0} />
            <div className={CARD}>
              {lines.length > 0 ? (
                <ul className="list-disc space-y-1.5 pl-5 text-[0.875rem] text-ink leading-[1.45]">
                  {lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              ) : (
                <p className="text-[0.875rem] text-ink2">
                  {index === 0
                    ? 'This week’s summary is written on Thursday afternoon, for Friday’s meeting.'
                    : 'No summary was written for this week.'}
                </p>
              )}
              <p className="mt-2 border-line border-t pt-2 text-[0.75rem] text-grey">
                {tally(inWeek)}. Most in: {parts.join(' · ')}.
              </p>
              {lines.length > 0 ? (
                <ChangeComments
                  change={{ key: weekKey(week), title: weekTitle(week), by: '' }}
                  startOpen={focus === week}
                />
              ) : null}
            </div>
          </section>
        );
      })}
    </div>
  );
}
