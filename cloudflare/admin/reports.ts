// Only the signed-in admin site can query test traffic. The browser chooses a report
// and a period. Neither SQL nor a destination URL comes from the browser.

import { reportQuery } from './posthog-query.ts';
import { speedData, speedPlan } from './posthog-speed.ts';
import { trialHeatmapScreens } from './report-fields.ts';
import site from './worker.ts';

type Env = Parameters<typeof site.fetch>[1] & {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  REPORT_KEY?: string;
  TRIAL_MAP_PROJECT?: string;
  TRIAL_MAP_KEY?: string;
  REPORT_LIMIT?: { limit: (arg: { key: string }) => Promise<{ success: boolean }> };
};
const origin = 'https://admin.thesciclub.com';
const tests = 'https://tests.thesciclub.com';
const sections = [
  'speed',
  'live',
  'engagement',
  'journeys',
  'heatmaps',
  'performance',
  'retention',
  'insights',
];
const day = 86400;
type Row = [string, string, number];
const cache = new Map<string, { until: number; body: string }>();
function response(status: number, body: string | null = null) {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store, private' },
  });
}
function date(value: string | null) {
  if (!value || !/^20\d\d-\d\d-\d\d$/.test(value)) return NaN;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().startsWith(value) ? ms / 1000 : NaN;
}
export function windowFor(params: URLSearchParams, now: number) {
  const today = Math.floor(now / day) * day;
  if (params.get('section') === 'live') return { start: now - 1800, end: now };
  switch (params.get('range')) {
    case 'today':
      return { start: today, end: now };
    case '24h':
      return { start: now - day, end: now };
    case '7d':
      return { start: now - 7 * day, end: now };
    case '30d':
      return { start: now - 30 * day, end: now };
    case 'custom': {
      const start = date(params.get('from'));
      const last = date(params.get('to'));
      if (start <= last && last <= today && last - start < 90 * day)
        return { start, end: Math.min(now, last + day) };
    }
  }
  return null;
}
function safeRows(data: unknown): Row[] {
  if (!Array.isArray(data) || data.length > 1000) throw Error();
  const rows: Row[] = [];
  for (const row of data as unknown[]) {
    if (!Array.isArray(row) || row.length !== 3) throw Error();
    const [kind, label, value] = row as unknown[];
    if (
      typeof kind !== 'string' ||
      typeof label !== 'string' ||
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < 0
    )
      continue;
    if (!/^[a-z]+$/.test(kind) || !/^[-a-zA-Z0-9_ :/().]{1,60}$/.test(label)) continue;
    if (
      (kind === 'release' || kind === 'error') &&
      label !== 'Unknown' &&
      !/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(label)
    )
      continue;
    rows.push([kind, label, value]);
  }
  return rows;
}
async function query(env: Env, sql: string) {
  const upstream = await fetch(
    `https://us.posthog.com/api/projects/${env.TRIAL_MAP_PROJECT}/query/`,
    {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${env.REPORT_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: { kind: 'HogQLQuery', query: sql }, refresh: 'blocking' }),
    },
  );
  if (!upstream.ok) throw Error(String(upstream.status));
  const data = (await upstream.json()) as { results?: unknown };
  return data.results;
}

// Heatmap points have no cohort property. Keep the site-wide counts separate.
async function friction(env: Env, screen: string, start: number, end: number) {
  return Promise.all(
    ['rageclick', 'deadclick'].map(async (type) => {
      const params = new URLSearchParams({
        url_exact: tests + screen,
        type,
        date_from: new Date(start * 1000).toISOString(),
        date_to: new Date(end * 1000).toISOString(),
      });
      const r = await fetch(
        `https://us.posthog.com/api/projects/${env.TRIAL_MAP_PROJECT}/heatmaps/?${params.toString()}`,
        {
          headers: { Authorization: `Bearer ${env.TRIAL_MAP_KEY}` },
          redirect: 'manual',
          signal: AbortSignal.timeout(12000),
        },
      );
      if (!r.ok) throw Error(String(r.status));
      const data = (await r.json()) as { results: { count: number }[]; has_more?: boolean };
      if (!Array.isArray(data.results)) throw Error();
      const total = data.results.reduce(
        (sum, p) => sum + (Number.isSafeInteger(p.count) && p.count > 0 ? p.count : 0),
        0,
      );
      return { type, total, partial: data.has_more === true };
    }),
  );
}

async function report(request: Request, env: Env, url: URL) {
  if (
    request.method !== 'POST' ||
    url.origin !== origin ||
    env.APP_ORIGIN !== 'https://thesciclub.com' ||
    request.headers.get('Origin') !== origin
  )
    return response(404);
  const p = url.searchParams;
  const section = p.get('section') ?? '';
  const audience = p.get('audience');
  const screen = p.get('screen') ?? '';
  const now = Math.floor(Date.now() / 1000);
  const speed = section === 'speed' ? speedPlan(p, now) : null;
  const period =
    section === 'speed'
      ? speed && { start: Date.parse(speed.from) / 1000, end: now }
      : windowFor(p, now);
  if (
    !period ||
    (!sections.includes(section) && section !== 'friction') ||
    !['qa', 'members'].includes(audience ?? '') ||
    (section === 'friction' && ![...trialHeatmapScreens, '/peers/header'].includes(screen))
  )
    return response(400);
  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ') || authorization.length > 8192) return response(403);
  if (
    !env.VITE_SUPABASE_URL ||
    !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(env.VITE_SUPABASE_URL) ||
    !env.VITE_SUPABASE_ANON_KEY
  )
    return response(503);
  try {
    if (
      !(
        await env.REPORT_LIMIT?.limit({ key: request.headers.get('CF-Connecting-IP') ?? 'unknown' })
      )?.success
    )
      return response(429);
    const allowed = await fetch(`${env.VITE_SUPABASE_URL}/rest/v1/rpc/admin_site_access`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        authorization,
        apikey: env.VITE_SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: '{}',
      signal: AbortSignal.timeout(6000),
    });
    if (!allowed.ok) return response(403);
    const access: unknown = await allowed.json();
    if (access !== 'change' && access !== 'read') return response(403);
    const key = section === 'friction' ? env.TRIAL_MAP_KEY : env.REPORT_KEY;
    if (!key || key === 'disabled' || !/^\d+$/.test(env.TRIAL_MAP_PROJECT ?? ''))
      return response(503);
    const compare =
      section === 'insights' ||
      (section !== 'live' && section !== 'friction' && p.get('compare') === '1');
    const { start, end } = period;
    const ttl = section === 'live' || speed ? 30000 : 180000;
    const id = JSON.stringify([
      env.TRIAL_MAP_PROJECT,
      speed && [speed.area, speed.device, speed.version, speed.from],
      section,
      audience,
      compare,
      section === 'friction' ? screen : null,
      section === 'live' ? '30m' : p.get('range'),
      section !== 'live' && p.get('range') === 'custom' ? [start, p.get('to')] : null,
      Math.floor(end / day),
    ]);
    const hit = cache.get(id);
    if (hit && hit.until > Date.now()) return response(200, hit.body);
    const payload: {
      start: number;
      end: number;
      speed?: unknown;
      rows?: unknown;
      friction?: unknown;
      updated: number;
    } = { start, end, updated: Date.now() };
    if (speed) {
      const [rows, builds] = await Promise.all([query(env, speed.sql), query(env, speed.versions)]);
      payload.speed = speedData(speed, rows, builds);
    } else if (section === 'friction') payload.friction = await friction(env, screen, start, end);
    else {
      const delta = end - start;
      const run = (shift: number) =>
        query(env, reportQuery(section, audience === 'qa', start - shift, end - shift)).then(
          safeRows,
        );
      const [current, previous] = await Promise.all([
        run(0),
        compare ? run(delta) : Promise.resolve([]),
      ]);
      // Compare calendar days only when the windows align at the same UTC time.
      const counts = new Set([
        ...(section === 'engagement' ? ['feature'] : []),
        'control',
        'failure',
        'error',
        'hour',
        'weekday',
        'day',
      ]);
      const past = new Map<string, Row>();
      for (const [kind, label, value] of previous) {
        if (kind === 'day' && (delta % day || !Number.isFinite(date(label)))) continue;
        const match =
          kind === 'day'
            ? new Date((date(label) + delta) * 1000).toISOString().slice(0, 10)
            : label;
        past.set(`${kind}|${match}`, [kind, match, value]);
      }
      const rows = current.map(([kind, label, value]) => {
        const key = `${kind}|${label}`;
        const prior = past.get(key);
        past.delete(key);
        return [
          kind,
          label,
          value,
          prior?.[2] ??
            (compare && counts.has(kind) && (kind !== 'day' || delta % day === 0) ? 0 : null),
        ];
      });
      for (const [kind, label, value] of past.values()) {
        if (counts.has(kind)) rows.push([kind, label, 0, value]);
      }
      payload.rows = rows;
    }
    const body = JSON.stringify(payload);
    if (cache.size >= 100) cache.clear();
    cache.set(id, { until: Date.now() + ttl, body });
    return response(200, body);
  } catch (error) {
    return response(error instanceof Error && error.message === '429' ? 429 : 502);
  }
}
export default {
  fetch(request: Request, env: Env) {
    const url = new URL(request.url);
    return url.pathname === '/posthog-report'
      ? report(request, env, url)
      : site.fetch(request, env);
  },
};
