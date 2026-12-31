// @vitest-environment node
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, beforeEach, expect, it, type MockInstance, vi } from 'vitest';
import { consentDisclosure, TrialConsent } from './trial-consent';
import type { TrialEnv } from './trial-gateway';
import worker from './trial-worker';

const origin = 'https://tests.thesciclub.com';
const supabase = 'https://fixture.supabase.co';
const alice = '11111111-1111-4111-8111-111111111111';
const bob = '22222222-2222-4222-8222-222222222222';
let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let env: TrialEnv & { ASSETS: { fetch(): Promise<Response> } };
let stores: Map<string, Map<string, unknown>>;
let post: MockInstance<typeof fetch>;

/** One store per name, as Cloudflare keeps them. */
function consentStores() {
  const objects = new Map<string, TrialConsent>();
  return {
    idFromName: (name: string) => name,
    get: (id: unknown) => {
      const name = id as string;
      let object = objects.get(name);
      if (!object) {
        const stored = new Map<string, unknown>();
        stores.set(name, stored);
        object = new TrialConsent({
          storage: {
            get: (key) => Promise.resolve(stored.get(key) as never),
            put: (key, value) => Promise.resolve(void stored.set(key, value)),
          },
          blockConcurrencyWhile: (run) => run(),
        });
        objects.set(name, object);
      }
      return object;
    },
  };
}
beforeEach(async () => {
  stores = new Map();
  keys = await generateKeyPair('ES256');
  env = {
    ASSETS: { fetch: () => Promise.resolve(new Response('asset')) },
    TRIAL_ENABLED: '1',
    TRIAL_REPLAY: '1',
    POSTHOG_PROJECT_TOKEN: 'fixture',
    TRIAL_MEMBER_SECRET: 'b'.repeat(64),
    TRIAL_TEST_JWKS: JSON.stringify({ keys: [await exportJWK(keys.publicKey)] }),
    VITE_SUPABASE_URL: supabase,
    TRIAL_LIMITER: { limit: () => Promise.resolve({ success: true }) },
    TRIAL_BUDGET: {
      idFromName: () => 0,
      get: () => ({ fetch: () => Promise.resolve(new Response(null, { status: 204 })) }),
    },
    TRIAL_CONSENT: consentStores(),
  };
  post = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(() => Promise.resolve(Response.json({ flags: {} })));
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A device signed in to an account: its own session, the same member. */
async function device(member: string) {
  const token = await new SignJWT({ session_id: crypto.randomUUID(), role: 'authenticated' })
    .setProtectedHeader({ alg: 'ES256' })
    .setSubject(member)
    .setIssuer(`${supabase}/auth/v1`)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(keys.privateKey);
  return { Authorization: `Bearer ${token}` };
}
function ask(path: string, body: unknown, headers: Record<string, string> = {}) {
  return worker.fetch(
    new Request(`${origin}/analytics/${path}`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }),
    env,
  );
}
async function choose(who: Record<string, string>, body: unknown = {}) {
  const reply = await ask('consent', body, { ...who, 'X-Consent-Disclosure': consentDisclosure });
  return [reply.status, await reply.json()] as const;
}
async function identity(who: Record<string, string>) {
  const reply = await ask('identity', {}, who);
  expect(reply.status).toBe(200);
  return (await reply.json()) as { id: string; proof: string };
}
/** What each kind of member telemetry answers. */
async function send({ id, proof }: { id: string; proof: string }) {
  env.TRIAL_RECORDERS = id;
  const now = Date.now();
  const stamp = now.toString(16).padStart(12, '0');
  const session_id = `${stamp.slice(0, 8)}-${stamp.slice(8)}-7111-8111-111111111111`;
  const context = {
    distinct_id: id,
    session_id,
    platform: 'web',
    device: 'desktop',
    viewport_band: 'lg',
    app_version: null,
    release: null,
  };
  const event = {
    ...context,
    event: 'login_started',
    screen: '/other',
    properties: {},
    event_id: session_id,
    occurred_at: new Date(now).toISOString(),
  };
  const replay = {
    ...context,
    screen: '/home',
    window_id: crypto.randomUUID(),
    frames: [{ type: 4, timestamp: now, data: { width: 390, height: 844 } }],
  };
  const headers = { 'X-Trial-Proof': proof };
  const statuses = [];
  for (const [path, body] of [
    ['flags', context],
    ['events', { events: [event] }],
    ['replay', replay],
  ] as const)
    statuses.push((await ask(path, body, headers)).status);
  return statuses;
}

it('one device’s choice holds on the member’s others, and withdrawing ends every earlier proof for good', async () => {
  const phone = await device(alice);
  const laptop = await device(alice);
  expect(await choose(phone)).toEqual([200, { choice: 'unset', revision: 0 }]);
  expect((await ask('identity', {}, phone)).status).toBe(403);
  expect(
    (
      await ask(
        'consent',
        { choice: 'granted', revision: 0 },
        { ...phone, 'X-Consent-Disclosure': 'old' },
      )
    ).status,
  ).toBe(403);
  expect(await choose(phone, { choice: 'granted', revision: 0 })).toEqual([
    200,
    { choice: 'granted', revision: 1 },
  ]);
  expect(await choose(laptop)).toEqual([200, { choice: 'granted', revision: 1 }]);
  expect(post).not.toHaveBeenCalled();
  const before = await identity(phone);
  expect(await send(before)).toEqual([200, 204, 204]);
  expect(post).toHaveBeenCalledTimes(3);
  post.mockClear();

  expect(await choose(laptop, { choice: 'declined', revision: 1 })).toEqual([
    200,
    { choice: 'declined', revision: 2 },
  ]);
  expect((await ask('identity', {}, phone)).status).toBe(403);
  expect(await send(before)).toEqual([403, 403, 403]);
  // The phone still believes the older state: its write loses, and says what is true.
  expect(await choose(phone, { choice: 'granted', revision: 1 })).toEqual([
    409,
    { choice: 'declined', revision: 2 },
  ]);
  await choose(phone, { choice: 'granted', revision: 2 });
  expect(await send(before)).toEqual([403, 403, 403]);
  expect(post).not.toHaveBeenCalled();
  expect(await send(await identity(phone))).toEqual([200, 204, 204]);
});

it('keeps each account’s choice to itself, under its coded ID alone', async () => {
  const a = await device(alice);
  const b = await device(bob);
  await choose(a, { choice: 'granted', revision: 0 });
  expect(await choose(b)).toEqual([200, { choice: 'unset', revision: 0 }]);
  expect((await ask('identity', {}, b)).status).toBe(403);
  const { id, proof } = await identity(a);
  // A proof is not a sign-in, and a stranger gets no store made for them.
  for (const headers of [{}, { 'X-Trial-Proof': proof }, { Authorization: `Bearer ${proof}` }])
    expect((await ask('consent', {}, headers)).status).toBe(401);
  expect(stores.size).toBe(2);
  expect([...(stores.get(id)?.values() ?? [])]).toEqual([
    {
      choice: 'granted',
      revision: 1,
      disclosure: expect.stringMatching(/^\d{4}-\d\d-\d\d$/) as string,
      updated_at: expect.stringMatching(/Z$/) as string,
    },
  ]);
  expect(JSON.stringify([...stores].map(([name, s]) => [name, ...s]))).not.toContain(alice);
});

it('asks again when what members are told has changed, but keeps a decline', async () => {
  const who = await device(alice);
  await choose(who, { choice: 'granted', revision: 0 });
  const old = await identity(who);
  const stored = stores.get(old.id);
  if (!stored) throw new Error('No store');
  stored.set('consent', { ...(stored.get('consent') as object), disclosure: '2020-01-01' });
  expect(await choose(who)).toEqual([200, { choice: 'unset', revision: 1 }]);
  expect(await send(old)).toEqual([403, 403, 403]);
  await choose(who, { choice: 'declined', revision: 1 });
  stored.set('consent', { ...(stored.get('consent') as object), disclosure: '2020-01-01' });
  expect(await choose(who)).toEqual([200, { choice: 'declined', revision: 2 }]);
  expect(post).not.toHaveBeenCalled();
});

it('sends nothing for a member while the store cannot answer', async () => {
  const who = await device(alice);
  await choose(who, { choice: 'granted', revision: 0 });
  const good = await identity(who);
  for (const store of [
    undefined,
    { idFromName: () => 0, get: () => ({ fetch: () => Promise.reject(new Error('down')) }) },
  ]) {
    if (store) env.TRIAL_CONSENT = store;
    else delete env.TRIAL_CONSENT;
    expect(await send(good)).toEqual([503, 503, 503]);
    expect((await ask('identity', {}, who)).status).toBe(503);
    expect((await ask('consent', {}, who)).status).toBe(503);
  }
  expect(post).not.toHaveBeenCalled();
});

it('lets a browser that asks not to be tracked withdraw but not agree, even with the day’s budget gone', async () => {
  const who = await device(alice);
  await choose(who, { choice: 'granted', revision: 0 });
  env.TRIAL_BUDGET = {
    idFromName: () => 0,
    get: () => ({ fetch: () => Promise.resolve(new Response(null, { status: 429 })) }),
  };
  const quiet = { ...who, 'Sec-GPC': '1' };
  expect((await ask('consent', { choice: 'granted', revision: 1 }, quiet)).status).toBe(403);
  for (const body of [[], { choice: 'unset', revision: 1 }, { choice: 'declined' }])
    expect((await ask('consent', body, who)).status).toBe(400);
  expect(await choose(quiet, { choice: 'declined', revision: 1 })).toEqual([
    200,
    { choice: 'declined', revision: 2 },
  ]);
});
