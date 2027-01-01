import { trialHeatmapScreens } from '../src/lib/trial-contract.ts';
import { type TrialEnv, testAnalyticsAddresses } from './trial-gateway.ts';
import { verifiedMember } from './trial-identity.ts';
import type { Env } from './worker.ts';

export type MapEnv = Env &
  TrialEnv & {
    TRIAL_MAP_KEY?: string;
    TRIAL_MAP_PROJECT?: string;
  };

const origin = 'https://tests.thesciclub.com';
const screens = new Set<string>([...trialHeatmapScreens, '/peers/header']);
const cache = new Map<string, { until: number; body: string }>();

function reply(status: number, body: string | null = null) {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });
}

// Only aggregate points for known test screens. Never proxy arbitrary URLs, filters,
// PostHog responses or the caller's cookies and authorization header.
export async function trialMap(request: Request, env: MapEnv) {
  const url = new URL(request.url);
  if (
    env.TRIAL_ENABLED !== '1' ||
    !testAnalyticsAddresses.includes(url.origin) ||
    request.method !== 'POST' ||
    request.headers.get('Origin') !== origin
  )
    return reply(404);
  const screen = url.searchParams.get('screen') ?? '';
  const type = url.searchParams.get('type') ?? '';
  const days = url.searchParams.get('days') ?? '';
  const phone = url.searchParams.get('width') === 'phone';
  const width = Number(url.searchParams.get('width'));
  if (
    !screens.has(screen) ||
    !['click', 'rageclick', 'deadclick'].includes(type) ||
    !['1', '7', '30'].includes(days) ||
    (!phone && (!Number.isInteger(width) || width < 240 || width > 8192))
  )
    return reply(400);
  const authorization = request.headers.get('Authorization');
  try {
    if (!authorization || !(await verifiedMember(authorization, env))) return reply(403);
    if (
      !(
        await env.TRIAL_LIMITER?.limit({
          key: 'map:' + (request.headers.get('CF-Connecting-IP') ?? 'unknown'),
        })
      )?.success
    )
      return reply(429);
    if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY) return reply(503);
    // Workers only supports manual or follow. Reject 3xx via ok on both credentialed requests.
    // Recheck active admin status on every read, including cache hits.
    const admin = await fetch(env.VITE_SUPABASE_URL + '/rest/v1/rpc/is_admin', {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
      headers: {
        authorization,
        apikey: env.VITE_SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    if (!admin.ok || (await admin.json()) !== true) return reply(403);
    const { TRIAL_MAP_PROJECT: project, TRIAL_MAP_KEY: key } = env;
    if (!project || !/^\d+$/.test(project) || !key || key === 'disabled') return reply(503);
    const bucket = String(Math.round(width / 16) * 16);
    const filters = new URLSearchParams({
      type,
      url_exact: origin + screen,
      date_from: '-' + days + 'd',
      ...(phone
        ? { viewport_width_max: '688' }
        : { viewport_width_min: bucket, viewport_width_max: bucket }),
    });
    const endpoint =
      'https://us.posthog.com/api/projects/' + project + '/heatmaps/?' + filters.toString();
    const hit = cache.get(endpoint);
    if (hit && hit.until > Date.now()) return reply(200, hit.body);
    const upstream = await fetch(endpoint, {
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: 'Bearer ' + key },
    });
    if (!upstream.ok) return reply(upstream.status === 429 ? 429 : 502);
    const data = (await upstream.json()) as {
      results: Record<string, unknown>[];
      has_more?: boolean;
    };
    if (!Array.isArray(data.results)) return reply(502);
    const points = [];
    for (const row of data.results.slice(0, 5000)) {
      const { count, pointer_relative_x: x, pointer_y: y, pointer_target_fixed: fixed } = row;
      if (
        typeof count === 'number' &&
        Number.isSafeInteger(count) &&
        count > 0 &&
        typeof x === 'number' &&
        x >= 0 &&
        x <= 1 &&
        typeof y === 'number' &&
        y >= 0 &&
        y <= 1000000
      )
        points.push({ count, x, y, fixed: fixed === true });
    }
    const body = JSON.stringify({
      points,
      partial: data.has_more === true || data.results.length > 5000,
    });
    if (cache.size >= 16) cache.clear();
    cache.set(endpoint, { until: Date.now() + 60000, body });
    return reply(200, body);
  } catch {
    return reply(502);
  }
}
