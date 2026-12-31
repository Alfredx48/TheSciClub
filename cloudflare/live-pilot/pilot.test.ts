// @vitest-environment node
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { reserve } from '../trial-budget';
import { trialIdentity } from '../trial-identity';
import site from './site';
import pilot, { type LiveEnv, PilotBudget } from './worker';

const ORIGIN = 'https://thesciclub.com';
const SUPABASE = 'https://fixture.supabase.co';
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let on: LiveEnv;

function counter() {
  const stored = new Map<string, unknown>();
  const budget = new PilotBudget({
    storage: {
      get: (key) => Promise.resolve(stored.get(key) as never),
      put: (key, value) => Promise.resolve(void stored.set(key, value)),
    },
    blockConcurrencyWhile: (run) => run(),
  });
  return { idFromName: () => 0, get: () => budget };
}

beforeAll(async () => {
  keys = await generateKeyPair('ES256');
  on = {
    LIVE_ANALYTICS_ENABLED: '1',
    LIVE_POSTHOG_TOKEN: 'phc_fixture',
    LIVE_MEMBER_SECRET: 'b'.repeat(64),
    LIVE_JWKS: JSON.stringify({ keys: [await exportJWK(keys.publicKey)] }),
    LIVE_SUPABASE_URL: SUPABASE,
    TRIAL_BUDGET: counter(),
    TRIAL_LIMITER: { limit: () => Promise.resolve({ success: true }) },
  };
});
afterEach(() => {
  vi.restoreAllMocks();
});

const assets = { fetch: () => Promise.resolve(new Response('the app')) };
/** Through the live site's Worker and its private binding, as a browser asks. */
function ask(path: string, body: unknown, headers: Record<string, string> = {}, env = on) {
  return site.fetch(
    new Request(`${ORIGIN}/analytics/${path}`, {
      method: 'POST',
      headers: {
        Origin: ORIGIN,
        'Content-Type': 'application/json',
        Cookie: 'canary',
        Referer: `${ORIGIN}/canary`,
        'CF-Connecting-IP': '192.0.2.7',
        ...headers,
      },
      body: JSON.stringify(body),
    }),
    { ASSETS: assets, PILOT: { fetch: (request) => pilot.fetch(request, env) } },
  );
}
function visit(distinct_id: string = crypto.randomUUID()) {
  const now = Date.now();
  const stamp = now.toString(16).padStart(12, '0');
  const id = `${stamp.slice(0, 8)}-${stamp.slice(8)}-7111-8111-111111111111`;
  const context = {
    distinct_id,
    session_id: id,
    platform: 'web',
    device: 'desktop',
    viewport_band: 'lg',
    app_version: null,
    release: null,
  };
  const event = {
    ...context,
    event: '$pageview',
    screen: '/home',
    properties: { referrer_class: 'direct', prev_screen: null },
    event_id: id,
    occurred_at: new Date(now).toISOString(),
  };
  return { context, event };
}
function memberToken() {
  return new SignJWT({ session_id: crypto.randomUUID(), role: 'authenticated' })
    .setProtectedHeader({ alg: 'ES256' })
    .setSubject('11111111-1111-4111-8111-111111111111')
    .setIssuer(`${SUPABASE}/auth/v1`)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(keys.privateKey);
}
async function member() {
  const Authorization = `Bearer ${await memberToken()}`;
  const reply = await ask('identity', {}, { Authorization });
  return (await reply.json()) as { id: string; proof: string };
}

it('counts a live visit as live, checking the member here and sending on no token, cookie or address', async () => {
  const post = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ status: 1 }));
  const { id, proof } = await member();
  expect(id).toMatch(/^m_[a-f0-9]{64}$/);
  const { context, event } = visit(id);
  const flags = await ask('flags', context, { 'X-Trial-Proof': proof });
  expect(await flags.json()).toEqual({
    kill_switch: false,
    replay_allowed: false,
    flag: false,
    variant: null,
    survey: false,
  });
  // Neither the identity check nor the switches asked anybody anything.
  expect(post).not.toHaveBeenCalled();
  const limit = vi.fn(() => Promise.resolve({ success: true }));
  const sent = await ask(
    'events',
    { events: [event] },
    { 'X-Trial-Proof': proof },
    { ...on, TRIAL_LIMITER: { limit } },
  );
  expect(sent.status).toBe(204);
  expect(limit).toHaveBeenCalledWith({ key: '192.0.2.7' });
  expect(post).toHaveBeenCalledOnce();
  const [url, init] = post.mock.calls[0] ?? [];
  expect(url).toBe('https://us.i.posthog.com/batch/');
  expect(JSON.stringify(init)).not.toMatch(/canary|192\.0\.2|Authorization|proof|tests/i);
  expect(JSON.parse(init?.body as string)).toMatchObject({
    api_key: 'phc_fixture',
    batch: [{ properties: { env: 'live', qa: false, $host: 'thesciclub.com', $ip: '127.0.0.1' } }],
  });
});

it('hands the private Worker a member token only to check it, and never a cookie or the page', async () => {
  const seen: Request[] = [];
  const env = {
    ASSETS: assets,
    PILOT: {
      fetch: (request: Request) => {
        seen.push(request);
        return Promise.resolve(new Response(null, { status: 204 }));
      },
    },
  };
  const from = (
    path: string,
    init: { method?: string; headers?: Record<string, string> } = {},
    origin = ORIGIN,
  ) =>
    site.fetch(
      new Request(origin + path, {
        method: 'POST',
        body: '{}',
        ...init,
        headers: {
          Origin: ORIGIN,
          Authorization: 'Bearer canary',
          Cookie: 'canary',
          Referer: 'canary',
          'X-Pilot-Visitor': 'canary',
          ...init.headers,
        },
      }),
      env,
    );
  await from('/analytics/identity');
  await from('/analytics/events');
  expect([...(seen[0]?.headers.keys() ?? [])].sort()).toEqual([
    'authorization',
    'content-type',
    'origin',
    'x-pilot-visitor',
  ]);
  expect(JSON.stringify([...(seen[1]?.headers ?? [])])).not.toContain('canary');
  for (const refused of [
    from('/analytics/events', { headers: { Origin: 'https://tests.thesciclub.com' } }),
    from('/analytics/events', {}, 'https://thesciclub.sciclub.workers.dev'),
    from('/analytics/events?canary'),
    from('/analytics/other'),
    from('/analytics/events', { method: 'PUT' }),
  ])
    expect((await refused).status).toBe(404);
  expect(seen).toHaveLength(2);
  // The pilot failing, or not there, is no more than that: the site is served all the same.
  const broken = { ASSETS: assets, PILOT: { fetch: () => Promise.reject(new Error('canary')) } };
  const post = () =>
    new Request(`${ORIGIN}/analytics/events`, { method: 'POST', headers: { Origin: ORIGIN } });
  expect((await site.fetch(post(), broken)).status).toBe(503);
  expect((await site.fetch(post(), { ASSETS: assets })).status).toBe(404);
  expect(await (await site.fetch(new Request(`${ORIGIN}/home`), broken)).text()).toBe('the app');
});

it('stays off without its own settings, and takes nothing of the test site’s', async () => {
  const post = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ status: 1 }));
  const body = { events: [visit().event] };
  const asTests = {
    TRIAL_ENABLED: '1',
    TRIAL_REPLAY: '1',
    TRIAL_NATIVE: '1',
    POSTHOG_PROJECT_TOKEN: 'phc_tests',
  };
  for (const env of [
    { ...on, LIVE_ANALYTICS_ENABLED: 'disabled' },
    { ...on, ...asTests, LIVE_ANALYTICS_ENABLED: '0' },
    { ...on, ...asTests, LIVE_POSTHOG_TOKEN: '' },
  ])
    expect((await ask('events', body, {}, env)).status).toBe(404);
  // The experiment, the survey and the store apps are the test site's.
  const { context, event } = visit();
  for (const extra of [
    { ...event, event: 'trial_survey', properties: { answer: 'yes' } },
    { ...event, event: '$feature_flag_called', properties: { variant: 'control' } },
    { ...event, platform: 'ios_native' },
  ])
    expect((await ask('events', { events: [extra] })).status).toBe(400);
  expect((await ask('flags', { ...context, platform: 'android_native' })).status).toBe(400);
  // A proof made on the test site, even with the same secret, is no good here.
  const made = await trialIdentity(`Bearer ${await memberToken()}`, {
    VITE_SUPABASE_URL: SUPABASE,
    TRIAL_TEST_JWKS: on.LIVE_JWKS ?? '',
    TRIAL_MEMBER_SECRET: on.LIVE_MEMBER_SECRET ?? '',
  });
  if (!made) throw new Error('No proof');
  expect(
    (await ask('events', { events: [visit(made.id).event] }, { 'X-Trial-Proof': made.proof }))
      .status,
  ).toBe(401);
  expect(post).not.toHaveBeenCalled();
});

it('records nobody but an approved member, and only while recording is on', async () => {
  const post = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ status: 1 }));
  const { id, proof } = await member();
  const { context } = visit(id);
  const timestamp = Date.now();
  const recording = {
    ...context,
    screen: '/home',
    window_id: crypto.randomUUID(),
    frames: [{ type: 4, timestamp, data: { width: 390, height: 844 } }],
  };
  for (const [env, status, allowed] of [
    [on, 404, false],
    [{ ...on, LIVE_RECORDERS: id }, 404, false],
    [{ ...on, LIVE_REPLAY: '1', LIVE_TESTERS: id }, 403, false],
    [{ ...on, LIVE_REPLAY: '1', LIVE_RECORDERS: id }, 204, true],
  ] as const) {
    const headers = { 'X-Trial-Proof': proof };
    expect((await ask('replay', recording, headers, env)).status).toBe(status);
    const flags = await ask('flags', context, headers, env);
    expect(await flags.json()).toMatchObject({ replay_allowed: allowed });
  }
  expect(post).toHaveBeenCalledOnce();
  const sent = post.mock.calls[0]?.[1]?.body as string;
  expect(sent).toContain('"env":"live"');
  expect(sent).not.toContain('tests.thesciclub.com');
});

it('stops a day’s events before they use up the month', async () => {
  const budget = counter();
  expect(await reserve(budget, { events: 19_999 })).toBe(true);
  expect(await reserve(budget, { events: 2 })).toBe(false);
  expect(await reserve(budget, { events: 1 })).toBe(true);
  expect(await reserve(budget, { flags: 1 })).toBe(false);
});
