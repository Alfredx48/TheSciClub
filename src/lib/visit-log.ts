import { appVersion, RELEASE, thisDevice } from '@/lib/installed-app';

/**
 * The club's speed and error log (the owner, 2026-12-21; log-worker/): each page opened, which
 * requests it made and how long each took, when its content showed, and every red message and
 * crash. Admin › Cloudflare stats shows it. Every visit, where page speed measures one in three.
 *
 * Never who: a page is its pattern, a request its name (page-speed.ts), a message what
 * app-errors.ts has taken names and addresses out of, and the code that groups one visit is
 * random, new each time the app opens.
 *
 * Kept in memory and sent when the app is put away, so it never competes with a screen that is
 * loading. Errors go within seconds, and wait on the device if there is no connection. Sent as
 * plain text, which browsers send across sites without asking first (no preflight).
 *
 * page-speed.ts and app-errors.ts call this; it listens to nothing itself.
 */

/** The live log's Worker (log-worker/wrangler.toml). Change it with netlify.toml's connect-src. */
export const VISIT_LOG = 'https://sciclub-speed.sciclub.workers.dev';
const TEST_VISIT_LOG = 'https://sciclub-speed-tests.sciclub.workers.dev';
/** The live database, as in netlify.toml: a build for any other sends to the tests log. */
const LIVE = 'https://erijdvqnxavwezsbbojv.supabase.co';

/** The log this copy of the app sends to, and its admin site reads. */
export function logAddress(): string | null {
  const { VITE_VISIT_LOG, VITE_SUPABASE_URL, PROD } = import.meta.env;
  if (VITE_VISIT_LOG) return VITE_VISIT_LOG;
  if (!PROD) return null;
  return VITE_SUPABASE_URL === LIVE ? VISIT_LOG : TEST_VISIT_LOG;
}

/** A request: its name, when it was sent and answered (ms from the page's start), its status. */
type Request = [name: string, sent: number, answered: number, status: number];

interface Page {
  /** The app's clock (performance.now()) and the device's, when the page was reached. */
  start: number;
  at: number;
  page: string;
  by: string;
  opening: Record<string, number>;
  content: [part: string, shown: number][];
  requests: Request[];
  errors: [marker: 'crash' | 'red message', at: number][];
  sent: boolean;
}

/** An error as it is kept on the device while there is no connection. */
interface Kept {
  id: string;
  at: number;
  visit: string;
  app: string;
  version: string | null;
  release: string | null;
  page: string;
  kind: string;
  said: string;
  where: string | null;
  after: number | null;
  before: Request[];
}

const MAX_REQUESTS = 100;
/** Sent early past this many pages: what goes as an app closes may be 64 KB at most. */
const PAGES_A_CALL = 15;
const KEPT = 'thesciclub.errors-to-send';
const WAIT_MS = 3000;

let address: string | null = null;
let version: string | null = null;
let pages: Page[] = [];
let page: Page | null = null;
let errors: Kept[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let visit = randomId();

function randomId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

const since = (from: Page, at: number) => Math.max(0, Math.round(at - from.start));

/** A page was reached: `start` is the tap that led to it, or 0 for the app's opening. */
export function logPage(pattern: string, start: number, opened: boolean): void {
  begin(pattern, start, opened || !page ? 'app opened' : `from ${page.page}`);
}

function begin(pattern: string, start: number, by: string): void {
  page = {
    start,
    at: Date.now() - Math.max(0, performance.now() - start),
    page: pattern,
    by,
    opening: {},
    content: [],
    requests: [],
    errors: [],
    sent: false,
  };
  pages.push(page);
  if (pages.length > PAGES_A_CALL) send(pages.splice(0, pages.length - 1));
}

/** The opening was sent on to another page before anybody touched it (/ to /home). */
export function logRedirect(pattern: string): void {
  if (page) page.page = pattern;
}

/** The app is back in front after being put away: the same page, from now. */
export function logBack(): void {
  if (page?.sent) begin(page.page, performance.now(), 'came back');
}

/** Called as a request is sent; the answer is for when it is done, with its status (0: none). */
export function logRequest(name: string, started: number): (status: number) => void {
  return (status) => {
    // The page it was sent on, by the time: a new page's own requests can go out just before it
    // is reported. One sent before the app was put away has no page left, and is not counted.
    const to = pages.findLast((p) => p.start <= started);
    if (to) add(to, name, started, performance.now(), status);
  };
}

function add(to: Page, name: string, sent: number, answered: number, status: number) {
  if (to.requests.length >= MAX_REQUESTS) return;
  to.requests.push([name, since(to, sent), since(to, answered), status]);
}

/** The page's content is on screen. */
export function logContent(shown: number): void {
  if (page && !page.sent) page.content.push(['page', since(page, shown)]);
}

/** The opening's own steps, and the requests index.html made before the app's script came. */
export function logOpening(
  steps: readonly [string, number][],
  early: readonly [name: string, sent: number, answered: number, status: number][],
): void {
  const first = pages[0];
  if (first?.by !== 'app opened' || first.sent) return;
  for (const [step, ms] of steps) first.opening[step] = Math.round(ms);
  for (const [name, sent, answered, status] of early) {
    // One the app's own fetch has already counted is not counted again.
    const known = first.requests.some(([n, at]) => n === name && Math.abs(at - sent) < 50);
    if (!known) add(first, name, sent, answered, status);
  }
}

/** A crash or a message shown, already without names or addresses (app-errors.ts). */
export function logError(kind: string, said: string, where: string | null, screen: string): void {
  const now = performance.now();
  const on = page && !page.sent ? page : null;
  if (kind !== 'database') {
    on?.errors.push([kind === 'shown' ? 'red message' : 'crash', since(on, now)]);
  }
  errors.push({
    id: randomId(),
    at: Date.now(),
    visit,
    app: thisDevice(),
    version,
    release: RELEASE,
    page: screen,
    kind,
    said,
    where,
    after: on ? since(on, now) : null,
    before: on ? on.requests.slice(-10) : [],
  });
  if (errors.length > 20) errors.shift();
  if (address) {
    updateKept(errors, false);
    timer ??= setTimeout(sendErrors, WAIT_MS);
  }
}

/** Whether what a page showed had come from the club by then, or was a copy kept on the device. */
function from(p: Page, shown: number): 'server' | 'saved' {
  const answered = p.requests.some(
    ([name, , done, status]) => done <= shown && status === 200 && !name.startsWith('rpc:note_'),
  );
  return answered ? 'server' : 'saved';
}

function send(going: readonly Page[], broken: readonly Kept[] = []): void {
  for (const p of going) p.sent = true;
  if (!address) return;
  const now = Date.now();
  // Coming back to the app and doing nothing says nothing.
  const worth = going.filter(
    (p) => p.by !== 'came back' || p.requests.length + p.errors.length > 0,
  );
  if (worth.length + broken.length === 0) return;
  const body = JSON.stringify({
    visit,
    app: thisDevice(),
    version,
    release: RELEASE,
    pages: worth.map((p) => ({
      ago: Math.max(0, Math.round(now - p.at)),
      page: p.page,
      by: p.by,
      opening: p.opening,
      content: p.content.map(([part, shown]) => [part, shown, from(p, shown)]),
      requests: p.requests,
      errors: p.errors,
    })),
    errors: broken.map(({ at, ...error }) => ({ ago: Math.max(0, now - at), ...error })),
  });
  try {
    void fetch(`${address}/visits`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body,
      keepalive: true,
      credentials: 'omit',
    })
      .then((response) => {
        if (response.ok || (!worth.length && (response.status === 400 || response.status === 413)))
          updateKept(broken, true);
      })
      .catch(() => undefined);
  } catch {
    // The errors are already waiting for the next opening.
  }
}

// Save before the app can close. A late acknowledgement must not erase
// newer errors. Only errors have IDs and can safely be sent again.
function updateKept(batch: readonly Kept[], acknowledged: boolean): void {
  if (!batch.length) return;
  try {
    const pending = new Map(readKept().map((error) => [error.id, error]));
    for (const error of batch) {
      if (acknowledged) pending.delete(error.id);
      else pending.set(error.id, error);
    }
    if (pending.size) localStorage.setItem(KEPT, JSON.stringify([...pending.values()].slice(-20)));
    else localStorage.removeItem(KEPT);
  } catch {
    // Storage may be blocked or full. The in-memory batch still goes.
  }
}

function readKept(): Kept[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEPT) ?? '[]');
    return Array.isArray(kept)
      ? (kept as (Kept | null)[])
          .filter((e): e is Kept => typeof e?.id === 'string' && Date.now() - e.at < 30 * 86400000)
          .slice(-20)
      : [];
  } catch {
    return [];
  }
}

function sendErrors(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  send([], errors.splice(0));
}

/** The app is being put away or closed: everything goes. */
export function sendVisitLog(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  send(pages.splice(0), errors.splice(0));
}

/** From main.tsx. Nothing is sent from a test or a dev server without VITE_VISIT_LOG. */
export function startVisitLog(to: string | null = logAddress()): void {
  address = to;
  if (!to) return;
  void appVersion().then((v) => {
    version = v;
  });
  errors = [...readKept(), ...errors].slice(-20);
  if (errors.length > 0) timer ??= setTimeout(sendErrors, WAIT_MS);
}

/** For tests. */
export function resetVisitLog(): void {
  address = null;
  version = null;
  pages = [];
  page = null;
  errors = [];
  if (timer) clearTimeout(timer);
  timer = null;
  visit = randomId();
}
