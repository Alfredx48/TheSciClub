/**
 * copy-request-logs: copies Supabase's own request
 * logs since the last copy into public.request_log, without personal details (20261122040000;
 * the owner, 2026-11-21). Supabase keeps them a day on the free plan; the
 * club keeps them a week, and 5-minute summaries for 90 days.
 *
 * Called every 8 hours (20261221030000) through pg_net by private.copy_request_logs with
 * the vault's request_logs_secret, which store_request_logs checks. Deployed
 * with verify_jwt = false, like push-notify: the caller is the database.
 *
 * Verify the secret through request_logs_copied_through (20261213150000)
 * before reading logs. Start five minutes before the newest copied request
 * to allow for late arrivals. Apply the lookup migration before deploying.
 *
 * Reads the whole window in ONE search through the Management API (GET
 * /v1/projects/{ref}/analytics/endpoints/logs, ClickHouse SQL). The API
 * answers at most 1,000 rows, so each row is a minute, with its requests as a
 * list. Never page after page: every search counts what it scans, and each
 * page would scan the hours of the ones before it again. It asks only for the
 * fields kept: no IP address, city, or member id; the browser's words become
 * the kind of device here. The sign-in session goes on to the database, which
 * scrambles it with the day's key and keeps only that.
 *
 * Secrets (supabase secrets set): LOGS_READ_TOKEN, a Supabase access token
 * that can read this project's logs. SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY are provided by the platform.
 */

import { keep, type MinuteRow, requestsOf, windowStart } from './shape.ts';

declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const LOGS_READ_TOKEN = Deno.env.get('LOGS_READ_TOKEN') ?? '';
const PROJECT_REF = new URL(SUPABASE_URL || 'https://x.supabase.co').hostname.split('.')[0];
/** How many requests go to the database at a time (it takes 5,000 at most). */
const BATCH = 1000;

/** A moment as the search's own words, from a log row or toISOString. */
const moment = (at: string) =>
  `parseDateTime64BestEffort('${at.replace(/[^0-9T:.\-Z ]/g, '')}', 6)`;

/**
 * One row a minute, its requests in the order of LOGGED (shape.ts). The times
 * are inside the search, not only in iso_timestamp_start and _end beside it:
 * Supabase counts what a search scans, and says to filter in it (2026-12-21).
 */
function sqlBetween(from: string, to: string): string {
  return `
select toStartOfMinute(timestamp) as minute,
       groupArray([
         toString(id),
         toString(timestamp),
         log_attributes['request.method'],
         log_attributes['request.path'],
         log_attributes['response.status_code'],
         log_attributes['response.origin_time'],
         log_attributes['response.headers.content_length'],
         log_attributes['request.sb.jwt.authorization.payload.session_id'],
         log_attributes['request.headers.user_agent'],
         log_attributes['request.cf.colo']
       ]) as requests
  from logs
 where source = 'edge_logs'
   and coalesce(log_attributes['request.method'], '') != 'OPTIONS'
   and timestamp >= ${moment(from)}
   and timestamp <= ${moment(to)}
 group by minute
 order by minute`;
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

  const query = new URLSearchParams({
    sql: sqlBetween(start.toISOString(), end.toISOString()),
    iso_timestamp_start: start.toISOString(),
    iso_timestamp_end: end.toISOString(),
  });
  const logs = await fetch(
    `https://api.supabase.com/v1/projects/${PROJECT_REF}/analytics/endpoints/logs?${query}`,
    { headers: { Authorization: `Bearer ${LOGS_READ_TOKEN}` } },
  );
  if (!logs.ok) {
    console.error(`copy-request-logs: the logs answered ${logs.status}`);
    return reply(502, { error: `logs ${logs.status}` });
  }
  const body = (await logs.json()) as { result?: MinuteRow[]; error?: unknown };
  if (!Array.isArray(body.result)) {
    console.error('copy-request-logs: no result', JSON.stringify(body.error ?? body).slice(0, 300));
    return reply(502, { error: 'no result' });
  }

  // Oldest first: if storing stops halfway, the next copy starts from there.
  const requests = requestsOf(body.result);
  let added = 0;
  for (let from = 0; from < requests.length; from += BATCH) {
    const stored = await fetch(`${SUPABASE_URL}/rest/v1/rpc/store_request_logs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        p_secret: secret,
        p_rows: requests.slice(from, from + BATCH).map(keep),
      }),
    });
    if (!stored.ok) {
      if (stored.status === 401 || stored.status === 403)
        return reply(401, { error: 'not the copy' });
      console.error(`copy-request-logs: storing answered ${stored.status}`);
      return reply(502, { error: `store ${stored.status}`, read: requests.length, added });
    }
    added += (await stored.json()) as number;
  }
  return reply(200, { read: requests.length, added, from: start.toISOString() });
});
