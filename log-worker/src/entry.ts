import { NOT_COUNTED, SECTION_OF } from './sections';

/**
 * What the app sends (src/lib/visit-log.ts), checked field by field before any of it is kept.
 * Anybody can post to this address, so a field that does not look like what the app sends is
 * left out, and nothing is kept that could say who: a page is its pattern, a request its name.
 */

/** A request: its name, when it was sent and answered (ms from the page's start), its status. */
export type RequestEntry = [name: string, sent: number, answered: number, status: number];

export interface PageRow {
  at: number;
  visit: string;
  app: string;
  version: string | null;
  release: string | null;
  page: string;
  came_by: string;
  /** Until the page showed its content, or null: it never did, or says nothing (hidden). */
  shown: number | null;
  opening: Record<string, number>;
  content: [part: string, shown: number, from: string][];
  requests: RequestEntry[];
  errors: [marker: string, at: number][];
  actions: Action[];
}

/** One tap, as App speed counts it: start (ms from the page's), requests, how long, section. */
export type Action = [start: number, requests: number, ms: number, section: string];

export interface ErrorRow {
  id: string;
  at: number;
  visit: string;
  app: string;
  version: string | null;
  release: string | null;
  page: string;
  kind: string;
  said: string;
  place: string | null;
  after: number | null;
  before: RequestEntry[];
}

export const KEEP_MS = 30 * 86_400_000;
export const MAX_BODY = 64 * 1024;
const MAX_PAGES = 60;
const MAX_REQUESTS = 100;
const MAX_ERRORS = 20;
/** Six hours: a page left open on a computer. Longer says nothing. */
export const MAX_MS = 6 * 3_600_000;

const VISIT = /^[0-9a-z-]{8,40}$/;
const APP = /^(?:iphone|ipad|android|computer)(?:-store)?(?:-app)?$/;
const VERSION = /^\d{1,4}(?:\.\d{1,4}){0,3}(?: \(\d{1,8}\))?$/;
const RELEASE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
/** A page's pattern: words and :id. An id or a name in an address does not pass. */
const PAGE = /^\/(?:[a-z-]{1,20}|:id)?(?:\/(?:[a-z-]{1,20}|:id)){0,5}$/;
const REQUEST = /^(?:(?:rpc|table|auth|fn):[a-z0-9_-]{1,80}|storage)$/;
const CAME_BY = /^(?:app opened|came back|from \/[a-z:/-]{0,60})$/;
const STEP = /^[a-z-]{3,24}$/;
const PART = /^[a-z][a-z -]{0,30}$/;
const KINDS = new Set(['error', 'promise', 'render', 'shown', 'database']);

type Bag = Record<string, unknown>;
const bag = (value: unknown): Bag | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Bag) : null;
const list = (value: unknown, most: number): unknown[] =>
  Array.isArray(value) ? value.slice(0, most) : [];
const like = (value: unknown, pattern: RegExp): string | null =>
  typeof value === 'string' && pattern.test(value) ? value : null;
const ms = (value: unknown, least = 0): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= least && value <= MAX_MS
    ? Math.round(value)
    : null;

/** When it happened, from how long ago the phone says: a phone's own clock can be wrong. */
function when(ago: unknown, now: number): number | null {
  if (typeof ago !== 'number' || !Number.isFinite(ago) || ago < 0 || ago > KEEP_MS) return null;
  return now - Math.round(ago);
}

/** Words the app already cleaned (src/lib/app-errors.ts), looked at once more. */
function words(
  value: unknown,
  most: number,
  field: 'database' | 'place' | 'message',
): string | null {
  if (typeof value !== 'string') return null;
  const location = field === 'place' && /\.js:\d+:\d+$/.test(value);
  const said = value
    .slice(0, 1024)
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '<email>')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/https?:\/\/[^\s?#]+[?#]\S+/gi, (url) => url.split(/[?#]/)[0] ?? '')
    .replace(/(?:\+?1[ .-]?)?\(?\d{3}\)?[ .-]?\d{3}[ .-]?\d{4}\b/g, '<phone>')
    .replace(/\b\d{5,}\b/g, (digits, offset: number, current: string) => {
      if (field === 'database' && offset === 0 && /^\d{5,8}: /.test(current)) return digits;
      if (location && offset >= current.lastIndexOf('.js:') + 4) return digits;
      return '<n>';
    })
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, most);
  return said === '' ? null : said;
}

function requests(value: unknown, most: number): RequestEntry[] {
  return list(value, most).flatMap((each): RequestEntry[] => {
    if (!Array.isArray(each)) return [];
    const name = like(each[0], REQUEST);
    const sent = ms(each[1]);
    const answered = ms(each[2]);
    const status = each[3] as unknown;
    if (name === null || sent === null || answered === null || answered < sent) return [];
    // 0: it never reached the server.
    const known = typeof status === 'number' && Number.isInteger(status) && status >= 0;
    return [[name, sent, answered, known && status < 600 ? status : 0]];
  });
}

/**
 * The page's requests as taps, the way App speed counts them (private.app_speed_points): a
 * request sent more than a second after everything before it was answered begins another.
 */
export function actionsOf(entries: readonly RequestEntry[]): Action[] {
  const counted = entries.filter(([name]) => !NOT_COUNTED.has(name)).sort((a, b) => a[1] - b[1]);
  const taps: { start: number; done: number; names: string[] }[] = [];
  for (const [name, sent, answered] of counted) {
    const last = taps.at(-1);
    if (last && sent <= last.done + 1000) {
      last.done = Math.max(last.done, answered);
      last.names.push(name);
    } else taps.push({ start: sent, done: answered, names: [name] });
  }
  return taps.map(({ start, done, names }) => {
    const votes = new Map<string, number>();
    for (const name of names) {
      const section = SECTION_OF.get(name);
      if (section) votes.set(section, (votes.get(section) ?? 0) + 1);
    }
    const [section = ''] =
      [...votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? [];
    return [start, names.length, done - start, section];
  });
}

function page(value: unknown, from: Bag, now: number): PageRow | null {
  const p = bag(value);
  if (!p) return null;
  const at = when(p.ago, now);
  const visit = like(from.visit, VISIT);
  const app = like(from.app, APP);
  const name = like(p.page, PAGE);
  const cameBy = like(p.by, CAME_BY);
  if (at === null || !visit || !app || !name || !cameBy) return null;
  const opening: Record<string, number> = {};
  for (const [step, value] of Object.entries(bag(p.opening) ?? {}).slice(0, 12)) {
    const took = ms(value);
    if (STEP.test(step) && took !== null) opening[step] = took;
  }
  const content = list(p.content, 12).flatMap((each): PageRow['content'] => {
    if (!Array.isArray(each)) return [];
    const part = like(each[0], PART);
    const shown = ms(each[1]);
    return part && shown !== null ? [[part, shown, each[2] === 'saved' ? 'saved' : 'server']] : [];
  });
  const asked = requests(p.requests, MAX_REQUESTS);
  return {
    at,
    visit,
    app,
    version: like(from.version, VERSION),
    release: like(from.release, RELEASE),
    page: name,
    came_by: cameBy,
    shown: content.find(([part]) => part === 'page')?.[1] ?? null,
    opening,
    content,
    requests: asked,
    errors: list(p.errors, MAX_ERRORS).flatMap((each): PageRow['errors'] => {
      if (!Array.isArray(each)) return [];
      const after = ms(each[1]);
      return after === null ? [] : [[each[0] === 'crash' ? 'crash' : 'red message', after]];
    }),
    actions: actionsOf(asked),
  };
}

function error(value: unknown, now: number): ErrorRow | null {
  const e = bag(value);
  if (!e) return null;
  const at = when(e.ago, now);
  const id = like(e.id, VISIT);
  const visit = like(e.visit, VISIT);
  const app = like(e.app, APP);
  const said = words(e.said, 300, e.kind === 'database' ? 'database' : 'message');
  if (at === null || !id || !visit || !app || !said) return null;
  if (typeof e.kind !== 'string' || !KINDS.has(e.kind)) return null;
  return {
    id,
    at,
    visit,
    app,
    version: like(e.version, VERSION),
    release: like(e.release, RELEASE),
    page: like(e.page, PAGE) ?? '/other',
    kind: e.kind,
    said,
    place: words(e.where, 200, 'place'),
    after: ms(e.after),
    before: requests(e.before, 10),
  };
}

/** What is worth keeping in one call from the app. */
export function clean(body: unknown, now: number): { pages: PageRow[]; errors: ErrorRow[] } {
  const from = bag(body);
  if (!from) return { pages: [], errors: [] };
  return {
    pages: list(from.pages, MAX_PAGES).flatMap((each) => page(each, from, now) ?? []),
    errors: list(from.errors, MAX_ERRORS).flatMap((each) => error(each, now) ?? []),
  };
}
