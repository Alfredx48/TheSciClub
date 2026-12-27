/**
 * The club's speed and error log (the owner, 2026-12-21: "the app would send … to cloudflare",
 * each page opening with its requests and when its content showed, and every red message and
 * crash). wrangler.toml says where it runs.
 *
 *   POST /visits         what the app sends when it is put away, and errors within seconds.
 *                        Anybody may send, so entry.ts checks every field.
 *   GET  /stats/<name>   the numbers for Admin › Cloudflare stats. Only for those the database
 *                        lets read the admin site: the caller's own sign-in is asked.
 *   GET  /server-errors  whether many requests failed in one of the last hours, and which hour.
 *                        The database asks every 5 minutes and tells the administrators
 *                        (private.watch_server_errors). Open to anybody, so it says nothing else.
 *
 * The sender's internet address is used to limit how often one may send, and is not kept.
 */

import {
  badHour,
  dayOf,
  dayStart,
  keep,
  nextDay,
  Reader,
  type Sql,
  settle,
  setUp,
} from './database';
import { clean, type ErrorRow, MAX_BODY, type PageRow } from './entry';

interface Limiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}
interface LogStub {
  fetch(request: Request): Promise<Response>;
}
export interface Env {
  LOG: { idFromName(name: string): unknown; get(id: unknown): LogStub };
  LIMITER?: Limiter;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  /** One more origin to allow, for local testing only, e.g. http://localhost:5173. */
  DEV_ORIGIN?: string;
}

const SENDERS = new Set([
  'https://thesciclub.com',
  'https://tests.thesciclub.com',
  'capacitor://localhost',
  'https://localhost',
]);
const READERS = new Set(['https://admin.thesciclub.com']);

function answer(status: number, headers: Headers, body: BodyInit | null = null): Response {
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Robots-Tag', 'noindex, nofollow');
  return new Response(body, { status, headers });
}

/** The one Durable Object that holds the log. */
const log = (env: Env) => env.LOG.get(env.LOG.idFromName('log'));

async function overLimit(request: Request, env: Env): Promise<boolean> {
  if (!env.LIMITER) return false;
  try {
    const key = request.headers.get('CF-Connecting-IP') ?? 'unknown';
    return !(await env.LIMITER.limit({ key })).success;
  } catch {
    return false;
  }
}

async function receive(request: Request, env: Env, headers: Headers): Promise<Response> {
  if (await overLimit(request, env)) return answer(429, headers);
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BODY) return answer(413, headers);
  const text = await request.text();
  if (text.length > MAX_BODY) return answer(413, headers);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return answer(400, headers);
  }
  const kept = clean(body, Date.now());
  if (kept.pages.length > 0 || kept.errors.length > 0) {
    const saved = await log(env).fetch(
      new Request('https://log/keep', { method: 'POST', body: JSON.stringify(kept) }),
    );
    if (!saved.ok) return answer(saved.status === 429 ? 429 : 503, headers);
  }
  return answer(204, headers);
}

/** Whether the caller's own sign-in may read the admin site (public.admin_site_access). */
async function mayRead(request: Request, env: Env): Promise<boolean> {
  const signIn = request.headers.get('Authorization') ?? '';
  if (!signIn.startsWith('Bearer ') || !env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) return false;
  try {
    const response = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/admin_site_access`, {
      method: 'POST',
      headers: {
        Authorization: signIn,
        apikey: env.SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: '{}',
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return false;
    const access: unknown = await response.json();
    return access === 'change' || access === 'read';
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') ?? '';
    const dev = env.DEV_ORIGIN !== undefined && origin === env.DEV_ORIGIN;
    const headers = new Headers({ Vary: 'Origin' });
    if (url.pathname === '/server-errors') {
      if (request.method !== 'GET') return answer(405, headers);
      if (await overLimit(request, env)) return answer(429, headers);
      const found = await log(env).fetch(new Request('https://log/server-errors'));
      headers.set('Content-Type', 'application/json');
      return answer(found.status, headers, await found.text());
    }
    const sending = url.pathname === '/visits';
    const reading = url.pathname.startsWith('/stats/');
    if (!sending && !reading) return answer(404, headers);
    if (!dev && !(sending ? SENDERS : READERS).has(origin)) return answer(403, headers);
    headers.set('Access-Control-Allow-Origin', origin);
    if (request.method === 'OPTIONS') {
      headers.set('Access-Control-Allow-Methods', sending ? 'POST' : 'GET');
      headers.set('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      headers.set('Access-Control-Max-Age', '86400');
      return answer(204, headers);
    }
    if (sending) {
      return request.method === 'POST'
        ? await receive(request, env, headers)
        : answer(405, headers);
    }
    if (request.method !== 'GET') return answer(405, headers);
    if (!(await mayRead(request, env))) return answer(403, headers);
    const found = await log(env).fetch(new Request(`https://log${url.pathname}${url.search}`));
    headers.set('Content-Type', 'application/json');
    return answer(found.status, headers, await found.text());
  },
};

interface State {
  storage: {
    sql: Sql;
    transactionSync<T>(work: () => T): T;
    getAlarm(): Promise<number | null>;
    setAlarm(at: number): Promise<void>;
  };
}

/** The same numbers asked for again within a minute are not worked out again. */
const FRESH_MS = 60_000;

/** The log itself, reached only through the Worker above. */
export class ClubLog {
  private readonly state: State;
  private readonly answers = new Map<string, { at: number; body: string }>();
  private alarmSet = false;

  constructor(state: State) {
    this.state = state;
    setUp(state.storage.sql);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { storage } = this.state;
    const now = Date.now();
    if (url.pathname === '/keep') {
      const { pages, errors } = (await request.json()) as {
        pages: PageRow[];
        errors: ErrorRow[];
      };
      const accepted = storage.transactionSync(() => keep(storage.sql, pages, errors, now));
      await this.setNightly();
      return new Response(null, { status: accepted ? 204 : 429 });
    }
    if (url.pathname === '/server-errors') return Response.json({ bad: badHour(storage.sql, now) });
    const key = `${url.pathname}${url.search}`;
    const known = this.answers.get(key);
    if (known && now - known.at < FRESH_MS) return new Response(known.body);
    const found = stats(new Reader(storage.sql, now), url);
    if (found === undefined) return new Response(null, { status: 404 });
    const body = JSON.stringify(found);
    this.answers.set(key, { at: now, body });
    return new Response(body);
  }

  /** Each night at 3:20 in Pacific time (database.ts, settle). */
  async alarm(): Promise<void> {
    const { storage } = this.state;
    this.alarmSet = false;
    await this.setNightly();
    storage.transactionSync(() => {
      settle(storage.sql, Date.now());
    });
    this.answers.clear();
  }

  private async setNightly(): Promise<void> {
    if (this.alarmSet) return;
    const { storage } = this.state;
    if ((await storage.getAlarm()) === null) {
      const at = (day: string) => dayStart(day) + 200 * 60_000;
      const today = dayOf(Date.now());
      await storage.setAlarm(at(today) > Date.now() ? at(today) : at(nextDay(today)));
    }
    this.alarmSet = true;
  }
}

const SPANS = ['hour', '48h', '7d', '30d'] as const;

/** The numbers an address asks for. Named like the database's own, whose shapes they have. */
export function stats(reader: Reader, url: URL): unknown {
  const days = Math.min(
    30,
    Math.max(1, Math.round(Number(url.searchParams.get('days') ?? 7)) || 7),
  );
  const span = SPANS.find((s) => s === url.searchParams.get('span')) ?? 'hour';
  switch (url.pathname.slice('/stats/'.length)) {
    case 'admin_app_speed':
      return reader.appSpeed(span, {
        device: url.searchParams.get('device'),
        app: url.searchParams.get('app'),
        version: url.searchParams.get('version'),
      });
    case 'admin_page_speed':
      return reader.pageSpeed(days);
    case 'admin_page_speed_trends':
      return reader.trends(days);
    case 'admin_page_speed_by_release':
      return reader.byRelease(days);
    case 'admin_page_speed_failures':
      return reader.failures(days);
    case 'admin_app_errors':
      return reader.errors(days, false);
    case 'admin_shown_errors':
      return reader.errors(days, true);
    case 'pages':
      return reader.pages(days);
    case 'versions':
      return reader.versions(days);
    default:
      return undefined;
  }
}
