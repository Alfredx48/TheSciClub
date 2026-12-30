import { appVersion, RELEASE, thisDevice } from '@/lib/installed-app';
import { screenOf } from '@/lib/page-speed';
import { trackErrorCode } from '@/lib/posthog';
import type { TrialErrorCode } from '@/lib/trial-contract';
import { logError } from '@/lib/visit-log';

/**
 * The app's crashes, for administrators (the owner, 2026-11-22; Admin site › Errors, from
 * log_app_errors in 20261122090000). What broke, where in the app's code, on which screen, in
 * which release, and on what kind of device. Never who, and nothing a member typed: addresses,
 * ids and long numbers are taken out of the message before it is sent.
 *
 * Each crash is sent once a page load, ten at most, a few seconds after the first so several
 * go together; a page being closed sends what is waiting. A failure to send is dropped.
 */

export interface AppError {
  /**
   * 'shown': not a crash but an error the app showed a member (noteShown).
   * 'database': the database's own words behind a sentence (noteDatabase).
   */
  kind: 'error' | 'promise' | 'render' | 'shown' | 'database';
  message: string;
  source: string | null;
  screen: string;
  release: string | null;
  device: string;
  /** The App Store or Play Store app's version; null on the website. */
  app_version: string | null;
}

type Sender = (errors: AppError[]) => Promise<unknown>;

const MAX_A_LOAD = 10;
const WAIT_MS = 3000;

/** Browser noise that is not the app's to fix. */
const IGNORED = [
  /^Script error\.?$/i, // another site's script: the browser says nothing more
  /ResizeObserver loop/i,
  /^Load failed$/i, // a request cut off as the page closed (Safari)
  /^Failed to fetch$/i, // offline: page speed counts those
  /^NetworkError when attempting to fetch resource\.?$/i,
  /The club is not answering/, // a read with no answer in time (read-limit.ts)
  /AbortError/i,
  /The operation was aborted/i,
];

/** The message without anything that could be somebody's. */
export function scrub(message: string): string {
  return message
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '<email>')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/https?:\/\/[^\s'")]+/g, (url) => {
      try {
        const u = new URL(url);
        return `${u.origin}${u.pathname.replace(/[0-9a-f-]{20,}/gi, '<id>')}`;
      } catch {
        return '<url>';
      }
    })
    .replace(/(?:\+?1[ .-]?)?(?:\(\d{3}\)[ .-]?|\d{3}[ .-])\d{3}[ .-]?\d{4}\b/g, '<phone>')
    .replace(/\b\d{5,}\b/g, '<n>')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

/** Where in the app's own code: the first line of the stack that is ours, as file:line:column. */
export function sourceOf(stack: string | undefined, origin: string): string | null {
  if (!stack) return null;
  for (const line of stack.split('\n')) {
    const at = line.indexOf(origin);
    if (at < 0) continue;
    const place = /^\/([^\s)]+?:\d+:\d+)/.exec(line.slice(at + origin.length));
    if (place?.[1]) return place[1].slice(0, 200);
  }
  return null;
}

let send: Sender | null = null;
let installed: string | null = null;
let waiting: AppError[] = [];
const seen = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;

function flush(): Promise<unknown> {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!send || waiting.length === 0) return Promise.resolve();
  const batch = waiting;
  waiting = [];
  return send(batch).catch(() => undefined);
}

/** Send what is waiting now, not in a few seconds: the page is about to reload. */
export async function sendAppErrorsNow(): Promise<void> {
  await flush();
}

/** For Admin › Stats' own log and the club's log at Cloudflare (visit-log.ts), the same words. */
function add(kind: AppError['kind'], message: string, source: string | null): void {
  const screen = screenOf(window.location.pathname);
  waiting.push({
    kind,
    message,
    source,
    screen,
    release: RELEASE,
    device: thisDevice(),
    app_version: installed,
  });
  logError(kind, message, source, screen);
  timer ??= setTimeout(() => void flush(), WAIT_MS);
}

/** A crash's fixed code for the tests-only analytics trial: never its words. */
function trialCode(kind: AppError['kind'], message: string): TrialErrorCode {
  // A part of the app that did not load, as Chrome, Firefox and Safari put it.
  if (/dynamically imported module|importing a module script failed/i.test(message))
    return 'resource';
  if (kind === 'render') return 'render';
  return kind === 'promise' ? 'rejection' : 'unhandled';
}

/** Keep one crash for sending, unless it is noise or already kept this load. */
export function noteError(kind: AppError['kind'], thrown: unknown, filename?: string): void {
  if (!send || seen.size >= MAX_A_LOAD) return;
  const error = thrown instanceof Error ? thrown : null;
  const raw = error
    ? `${error.name}: ${error.message}`
    : typeof thrown === 'string'
      ? thrown
      : String(thrown);
  if (IGNORED.some((pattern) => pattern.test(error?.message ?? raw))) return;
  const origin = window.location.origin;
  const source =
    sourceOf(error?.stack, origin) ??
    (filename?.startsWith(origin) ? filename.slice(origin.length + 1).slice(0, 200) : null);
  // A script of another site's (an extension, a widget) is not the app's.
  if (!source && filename && !filename.startsWith(origin)) return;
  const message = scrub(raw);
  const key = `${kind}|${message}|${source ?? ''}`;
  if (!message || seen.has(key)) return;
  seen.add(key);
  trackErrorCode(trialCode(kind, message), source ?? undefined);
  add(kind, message, source);
}

/** A file's name, which can be anybody's words: "IMG_2041.HEIC", "my scan.pdf". */
const FILE_NAME =
  /^.+? (?=is (?:not a (?:photograph|picture)|over \d+MB)|could not be read\. Take it out)|[^\s/]+\.[a-z0-9]{2,5}\b/gi;

/**
 * The app's sentences that have somebody's words in them, and what each says without them (the
 * privacy policy, 2026-12-21). Every red line was looked through for these: a new one that
 * names a person, a group, an organization or a place needs a line here.
 */
const WITHOUT_WORDS: readonly [RegExp, string][] = [
  // chat/share-post.tsx: members and groups a post did or did not go to.
  [/^(?:Shared with .+\. )?Not sent to .+?: (?=[A-Z])/, 'Not sent to some: '],
  // admin/organization-editor.tsx
  [
    /^.+ was (saved|approved), but .+ was not made its org admin/,
    '<name> was $1, but <name> was not made its org admin',
  ],
  [/^.+ was (saved|approved), but(?=[: ])/, '<name> was $1, but'],
  // The database's own, for joining an organization and for starting a room.
  [/^.+ declined your membership/, '<name> declined your membership'],
  [
    /before starting another\. .+ has nothing in it yet/,
    'before starting another. <name> has nothing in it yet',
  ],
  [/There is no room called .+\./, 'There is no room called <name>.'],
  // peers/create-email-editor.tsx: what an administrator typed between braces.
  [/^.+ would go out as typed/, '<words> would go out as typed'],
  // A telephone number as the app writes one: (555) 123-4567.
  [/(?:\(\d{3}\)[ .-]?|\d{3}[ .-])\d{3}[ .-]?\d{4}\b/g, '<phone>'],
];

function withoutWords(message: string): string {
  let said = message.replace(/\s+/g, ' ').trim();
  for (const [pattern, instead] of WITHOUT_WORDS) said = said.replace(pattern, instead);
  return said.replace(FILE_NAME, '<file> ');
}

/**
 * An error the app showed a member rather than a crash: "There are no open photo
 * slots.", "Not sent." (the owner, 2026-12-04: "We should have stats of these
 * errors in admin"). `where` says which control showed it ("chat: photos"); the
 * screen is added as for a crash. File names are taken out with the rest.
 * Counted once a page load, like a crash, and the same ten a load at most.
 */
export function noteShown(where: string, message: string): void {
  if (!send || seen.size >= MAX_A_LOAD) return;
  const said = scrub(withoutWords(message));
  // By the words alone: a line counted by its control (useShownError) is
  // not counted again by the watch on every red line (red-lines.ts).
  const key = `shown|${said}`;
  if (!said || seen.has(key)) return;
  seen.add(key);
  add('shown', said, where.slice(0, 200));
}

/**
 * What the database said when the member was only shown a sentence (the
 * owner, 2026-12-09: "make sure to log this as well as any other errors").
 * `why` is 'out of step' for a table, column or function that is not there,
 * the sign of a database change this copy of the app does not know; else
 * 'unknown' for a code describe-error.ts has no sentence for. The code leads,
 * so alike ones count together in Admin › Errors.
 */
export function noteDatabase(
  why: 'out of step' | 'unknown',
  failure: { message: string; code?: unknown },
): void {
  if (!send || seen.size >= MAX_A_LOAD) return;
  // A SQLSTATE is five characters, which scrub() would take for a number.
  const code =
    typeof failure.code === 'string' && /^[A-Z0-9]{5,8}$/.test(failure.code)
      ? `${failure.code}: `
      : '';
  // Postgres quotes the value it could not read: `invalid input syntax for type uuid: "…"`.
  const words = failure.message.replace(/(invalid input [^:]*: )".*"/s, '$1<value>');
  const message = `${code}${scrub(words)}`.slice(0, 300);
  const key = `database|${message}`;
  if (!message || seen.has(key)) return;
  seen.add(key);
  trackErrorCode('action_failed');
  add('database', message, why);
}

/** From main.tsx: listen for crashes and send them with `sender`. */
export function startAppErrors(sender: Sender): void {
  send = sender;
  void appVersion().then((v) => {
    installed = v;
  });
  window.addEventListener('error', (event) => {
    noteError('error', event.error ?? event.message, event.filename);
  });
  window.addEventListener('unhandledrejection', (event) => {
    noteError('promise', event.reason);
  });
  window.addEventListener('pagehide', () => void flush());
}

/** For tests. */
export function resetAppErrors(): void {
  send = null;
  waiting = [];
  seen.clear();
  if (timer) clearTimeout(timer);
  timer = null;
}
