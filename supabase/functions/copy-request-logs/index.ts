/**
 * copy-request-logs: copies up to the last 70 minutes of Supabase's own request
 * logs into public.request_log, without personal details (20261122040000;
 * the owner, 2026-11-21). Supabase keeps them a day on the free plan; the
 * club keeps them a week, and 5-minute summaries for 90 days.
 *
 * Called once an hour through pg_net by private.copy_request_logs with
 * the vault's request_logs_secret, which store_request_logs checks. Deployed
 * with verify_jwt = false, like push-notify: the caller is the database.
 *
 * Verify the secret through request_logs_copied_through (20261213150000)
 * before reading logs. Start five minutes before the newest copied request
 * to allow for late arrivals. Apply the lookup migration before deploying.
 *
 * Reads the logs page by page (the API gives 1,000 rows a call; found
 * 2026-11-21 when a busy 40 minutes copied only its oldest 1,000) through the Management API (GET
 * /v1/projects/{ref}/analytics/endpoints/logs, ClickHouse SQL), and asks only
 * for the fields kept: no IP address, city, browser words or member id. The
 * sign-in session goes on to the database, which scrambles it with the day's
 * key and keeps only that.
 *
 * Secrets (supabase secrets set): LOGS_READ_TOKEN, a Supabase access token
 * that can read this project's logs. SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
 */

import { dateOf, keep, type LogRow, windowStart } from './shape.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const LOGS_READ_TOKEN = Deno.env.get('LOGS_READ_TOKEN') ?? '';
const PROJECT_REF = new URL(SUPABASE_URL || 'https://x.supabase.co').hostname.split('.')[0];
/** The logs answer at most 1,000 rows a call: read page after page, oldest first. */
const PAGE = 1000;
/** 30,000 requests in 70 minutes is far past the club's busiest; a guard, not a goal. */
const MAX_PAGES = 30;

/** A moment as the search's own words, from a log row or toISOString. */
const moment = (at: string) =>
  `parseDateTime64BestEffort('${at.replace(/[^0-9T:.\-Z ]/g, '')}', 6)`;

/**
 * One page, oldest first: from `from` (the window's start, then the last row
 * of the page before) to `to`. The times are inside the search, not only in
 * iso_timestamp_start and _end beside it: Supabase counts what a search
 * scans, and says to filter in it (2026-12-21: about 170 MB an hourly run,
 * for an hour's requests of about 3 MB).
 */
function sqlBetween(from: string, to: string): string {
  return `
select id, timestamp,
       log_attributes['request.method'] as method,
       log_attributes['request.path'] as path,
       log_attributes['response.status_code'] as status,
       log_attributes['response.origin_time'] as ms,
       log_attributes['response.headers.content_length'] as bytes,
       log_attributes['request.sb.jwt.authorization.payload.session_id'] as session,
       log_attributes['request.headers.user_agent'] as agent,
       log_attributes['request.cf.colo'] as colo
  from logs
 where source = 'edge_logs'
   and coalesce(log_attributes['request.method'], '') != 'OPTIONS'
   and timestamp >= ${moment(from)}
   and timestamp <= ${moment(to)}
 order by timestamp, id
 limit ${PAGE}`;
}

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') return reply(405, { error: 'POST only' });
  if (!LOGS_READ_TOKEN) {
    console.error('copy-request-logs: LOGS_READ_TOKEN is not set');
    return reply(500, { error: 'not configured' });
  }

  const secret = request.headers.get('x-request-logs-secret') ?? '';
  if (!secret) return reply(401, { error: 'not the copy' });

  const end = new Date();
  const headers: Record<string, string> = {
    apikey: SERVICE_KEY,
    'Content-Type': 'application/json',
  };
  if (!SERVICE_KEY.startsWith('sb_')) headers.Authorization = `Bearer ${SERVICE_KEY}`;

  // The lookup also authenticates the caller. Never query the log API
  // when the database could not verify the secret.
  const through = await fetch(`${SUPABASE_URL}/rest/v1/rpc/request_logs_copied_through`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ p_secret: secret }),
  });
  if (through.status === 401 || through.status === 403)
    return reply(401, { error: 'not the copy' });
  if (!through.ok) return reply(503, { error: 'log copy unavailable' });
  const answer: unknown = await through.json();
  const start = windowStart(end, typeof answer === 'string' ? answer : null);

  let after: string | null = null;
  let afterAt: Date | null = null;
  let read = 0;
  let added = 0;
  let pages = 0;
  const seen = new Set<string>();
  while (pages < MAX_PAGES) {
    pages += 1;
    const query = new URLSearchParams({
      sql: sqlBetween(after ?? start.toISOString(), end.toISOString()),
      // Later pages ask only from where the last ended, not the whole window again.
      iso_timestamp_start: (afterAt ?? start).toISOString(),
      iso_timestamp_end: end.toISOString(),
    });
    const logs = await fetch(
      `https://api.supabase.com/v1/projects/${PROJECT_REF}/analytics/endpoints/logs?${query}`,
      { headers: { Authorization: `Bearer ${LOGS_READ_TOKEN}` } },
    );
    if (!logs.ok) {
      console.error(`copy-request-logs: the logs answered ${logs.status}`);
      return reply(502, { error: `logs ${logs.status}`, read, added });
    }
    const body = (await logs.json()) as { result?: LogRow[]; error?: unknown };
    if (!Array.isArray(body.result)) {
      console.error(
        'copy-request-logs: no result',
        JSON.stringify(body.error ?? body).slice(0, 300),
      );
      return reply(502, { error: 'no result', read, added });
    }
    // A page starts at the last one's last moment (>=), so rows sharing it are
    // not lost; those already taken are skipped here and refused by id there.
    const fresh = body.result.filter((row) => !seen.has(row.id));
    for (const row of fresh) seen.add(row.id);
    read += fresh.length;
    if (fresh.length > 0) {
      const stored = await fetch(`${SUPABASE_URL}/rest/v1/rpc/store_request_logs`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ p_secret: secret, p_rows: fresh.map(keep) }),
      });
      if (!stored.ok) {
        if (stored.status === 401 || stored.status === 403)
          return reply(401, { error: 'not the copy' });
        console.error(`copy-request-logs: storing answered ${stored.status}`);
        return reply(502, { error: `store ${stored.status}`, read, added });
      }
      added += (await stored.json()) as number;
    }
    const last = body.result.at(-1);
    if (body.result.length < PAGE || !last || fresh.length === 0) break;
    after = String(last.timestamp);
    afterAt = dateOf(last.timestamp);
  }
  return reply(200, {
    read,
    added,
    pages,
    full: pages >= MAX_PAGES,
    from: start.toISOString(),
  });
});
