// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { type TrialEnv, trialGateway } from './trial-gateway';
import { memberProof } from './trial-identity';

const origin = 'https://tests.thesciclub.com';
const env: TrialEnv = {
  TRIAL_ENABLED: '1',
  POSTHOG_PROJECT_TOKEN: 'fixture',
  TRIAL_LIMITER: { limit: () => Promise.resolve({ success: true }) },
  TRIAL_BUDGET: {
    idFromName: () => 0,
    get: () => ({ fetch: () => Promise.resolve(new Response(null, { status: 204 })) }),
  },
};
const grantedConsent = {
  idFromName: () => 0,
  get: () => ({
    fetch: () => Promise.resolve(Response.json({ choice: 'granted', revision: 1 })),
  }),
};
async function grantedVisit() {
  const settings = { ...env, TRIAL_MEMBER_SECRET: 'b'.repeat(64), TRIAL_CONSENT: grantedConsent };
  const { id, proof } = await memberProof(
    { id: `m_${'b'.repeat(64)}`, exp: Math.floor(Date.now() / 1000) + 3600 },
    settings,
    1,
  );
  return { event: { ...sample(), distinct_id: id }, headers: { 'X-Trial-Proof': proof }, settings };
}
function request(body: unknown, headers: Record<string, string> = {}, path = '/analytics/events') {
  return new Request(origin + path, {
    method: 'POST',
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      Cookie: 'private',
      Referer: `${origin}/private`,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}
function sample() {
  const now = Date.now();
  const stamp = now.toString(16).padStart(12, '0');
  const id = `${stamp.slice(0, 8)}-${stamp.slice(8)}-7111-8111-111111111111`;
  return {
    event: 'login_started',
    screen: '/other',
    properties: {},
    event_id: id,
    session_id: id,
    distinct_id: crypto.randomUUID(),
    occurred_at: new Date(now).toISOString(),
    platform: 'web',
    device: 'desktop',
    viewport_band: 'lg',
    app_version: null,
    release: null,
  };
}
afterEach(() => {
  vi.restoreAllMocks();
});
it('rejects anonymous fallback from older clients before forwarding anything', async () => {
  const post = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ status: 1 }));
  const { settings } = await grantedVisit();
  expect((await trialGateway(request({ events: [sample()] }), settings)).status).toBe(403);
  expect(post).not.toHaveBeenCalled();
});
it('sends only the rebuilt test event with no browser secrets or page address', async () => {
  const post = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ status: 1 }));
  const { event, headers, settings } = await grantedVisit();
  const result = await trialGateway(request({ events: [event] }, headers), settings);
  expect(result.status).toBe(204);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post.mock.calls[0]?.[0]).toBe('https://us.i.posthog.com/batch/');
  const sent = post.mock.calls[0]?.[1];
  expect(sent?.redirect).toBe('manual');
  expect(JSON.stringify(sent)).not.toMatch(
    /private|Referer|Cookie|Authorization|current_url|pathname|proof/i,
  );
  if (typeof sent?.body !== 'string') throw new Error('Expected JSON');
  expect(JSON.parse(sent.body)).toMatchObject({
    batch: [
      {
        event: 'login_started',
        properties: {
          qa: true,
          env: 'tests',
          $geoip_disable: true,
          $process_person_profile: true,
        },
      },
    ],
  });
});
it('rejects unverified member events, extra fields, overlarge bodies, opt-outs and other sites', async () => {
  const post = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network'));
  const body = { events: [sample()] };
  for (const asked of [
    request(body, { Origin: 'https://thesciclub.com' }),
    request(body, { DNT: '1' }),
    request(body, { 'Sec-GPC': '1' }),
    request(body, { Authorization: 'Bearer private' }),
    request(body, { 'X-Trial-Proof': 'unrelated' }),
    request({ ...body, extra: 'private' }),
    request('a'.repeat(32769)),
    request({ events: [{ ...sample(), distinct_id: `m_${'b'.repeat(64)}` }] }),
    request(body, {}, '/analytics/events?private'),
    new Request('https://thesciclub.com/analytics/events', request(body)),
  ])
    expect((await trialGateway(asked, env)).status).toBeGreaterThanOrEqual(400);
  expect((await trialGateway(request(body), { ...env, TRIAL_ENABLED: '0' })).status).toBe(404);
  expect(
    (
      await trialGateway(request(body), {
        ...env,
        TRIAL_BUDGET: {
          idFromName: () => 0,
          get: () => {
            throw new Error('Unavailable');
          },
        },
      })
    ).status,
  ).toBe(429);
  expect(post).not.toHaveBeenCalled();
});

it('keeps replay off by default and accepts only signed, masked test geometry', async () => {
  const { SignJWT } = await import('jose');
  const secret = 'd'.repeat(64);
  const member = `m_${'f'.repeat(64)}`;
  const proof = await new SignJWT({ consent: 1 })
    .setProtectedHeader({ alg: 'HS256', typ: 'trial+jwt' })
    .setIssuer('club-test-analytics')
    .setAudience('trial-ingestion')
    .setSubject(member)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(secret));
  const post = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ status: 1 }));
  const { session_id, platform, device, viewport_band } = sample();
  const timestamp = Date.now();
  const block = { id: 2, kind: 'text', x: 20, y: 25, width: 50, height: 12 };
  const body = {
    session_id,
    platform,
    device,
    viewport_band,
    distinct_id: member,
    release: null,
    app_version: null,
    window_id: crypto.randomUUID(),
    screen: '/events/:id',
    frames: [
      { type: 4, timestamp, data: { width: 1280, height: 900 } },
      { type: 2, timestamp, data: { scrollY: 100, documentHeight: 1800, blocks: [block] } },
      ...['scroll', 'move', 'click', 'tap'].map((source) => ({
        type: 3,
        timestamp,
        data: { source, x: 15, y: 18 },
      })),
    ],
  };
  const enabled = {
    ...env,
    TRIAL_REPLAY: '1',
    TRIAL_MEMBER_SECRET: secret,
    TRIAL_CONSENT: grantedConsent,
  };
  const settings = { ...enabled, TRIAL_RECORDERS: member };
  const replay = (input: unknown) =>
    request(input, { 'X-Trial-Proof': proof }, '/analytics/replay');
  expect((await trialGateway(replay(body), env)).status).toBe(404);
  expect((await trialGateway(request(body, {}, '/analytics/replay'), settings)).status).toBe(401);
  expect((await trialGateway(replay({ ...body, screen: '/chat' }), settings)).status).toBe(400);
  expect(
    (
      await trialGateway(
        replay({
          ...body,
          frames: [
            {
              type: 2,
              timestamp,
              data: { scrollY: 0, documentHeight: 100, blocks: [{ ...block, text: 'private' }] },
            },
          ],
        }),
        settings,
      )
    ).status,
  ).toBe(400);
  expect(post).not.toHaveBeenCalled();
  const excluded = { ...enabled, TRIAL_TESTERS: member, TRIAL_RECORDERS: `${member}0` };
  for (const denied of [enabled, excluded]) {
    expect((await trialGateway(replay(body), denied)).status).toBe(403);
  }
  expect(
    (await trialGateway(replay({ ...body, frames: Array(1600).fill(body.frames[2]) }), settings))
      .status,
  ).toBe(400);
  expect(post).not.toHaveBeenCalled();
  expect((await trialGateway(replay(body), settings)).status).toBe(204);
  expect(post.mock.calls[0]?.[0]).toBe('https://us.i.posthog.com/s/');
  const sent = post.mock.calls[0]?.[1]?.body;
  if (typeof sent !== 'string') throw new Error('Expected replay JSON');
  expect(sent).not.toContain(proof);
  expect(sent).not.toMatch(/private|Cookie|Referer|Authorization|<img|textContent/);
  expect(sent).toContain('top:125px');
  expect(sent).not.toContain(member);
  const labeled = (label: string) =>
    replay({
      ...body,
      screen: '/organizations',
      frames: [
        {
          type: 2,
          timestamp,
          data: { scrollY: 0, documentHeight: 200, blocks: [{ ...block, label }] },
        },
      ],
    });
  expect((await trialGateway(labeled('private'), settings)).status).toBe(400);
  expect((await trialGateway(labeled('reply'), settings)).status).toBe(204);
  const next = post.mock.calls[1]?.[1]?.body;
  if (typeof next !== 'string') throw new Error('Expected second batch');
  expect(next).toContain('"textContent":"Reply"');
  const identifiers = (s: string) => {
    const batch = JSON.parse(s) as [
      { properties: { distinct_id: string; $session_id: string; $window_id: string } },
    ];
    const { distinct_id, $session_id, $window_id } = batch[0].properties;
    return { distinct_id, $session_id, $window_id };
  };
  const ids = identifiers(sent);
  expect(ids.distinct_id).toMatch(/^replay_/);
  expect(ids.$session_id).not.toBe(session_id);
  expect(ids.$window_id).not.toBe(body.window_id);
  expect(identifiers(next)).toEqual(ids);
  const context = {
    session_id,
    platform,
    device,
    viewport_band,
    distinct_id: member,
    release: null,
    app_version: null,
  };
  for (const [configuration, allowed] of [
    [enabled, false],
    [excluded, false],
    [settings, true],
    [{ ...settings, TRIAL_REPLAY: '0' }, false],
  ] as const) {
    post.mockResolvedValueOnce(Response.json({ flags: {} }));
    const response = await trialGateway(
      request(context, { 'X-Trial-Proof': proof }, '/analytics/flags'),
      configuration,
    );
    expect(await response.json()).toMatchObject({ kill_switch: false, replay_allowed: allowed });
  }
  expect(JSON.parse(sent)).toMatchObject([
    {
      event: '$snapshot',
      properties: { qa: true },
    },
  ]);
});

it('distinguishes retryable upstream failures from invalid input and stops tools on a failed flag response', async () => {
  const post = vi
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new DOMException('private', 'TimeoutError'));
  const { event, headers, settings } = await grantedVisit();
  const failed = await trialGateway(request({ events: [event] }, headers), settings);
  expect(failed.status).toBe(502);
  expect(await failed.text()).toBe('');
  expect((await trialGateway(request({ events: [] }), env)).status).toBe(400);
  expect(post).toHaveBeenCalledTimes(1);
  const { distinct_id, session_id, platform, device, viewport_band, app_version, release } = event;
  const flags = () =>
    trialGateway(
      request(
        { distinct_id, session_id, platform, device, viewport_band, app_version, release },
        headers,
        '/analytics/flags',
      ),
      settings,
    );
  const timedOut = await flags();
  post.mockResolvedValueOnce(new Response('{'));
  for (const response of [timedOut, await flags()]) {
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      kill_switch: true,
      replay_allowed: false,
      flag: false,
      variant: null,
      survey: false,
    });
  }
});

it('never follows an upstream redirect with a trial payload', async () => {
  const post = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(Response.redirect('https://elsewhere.invalid/', 302));
  const { event, headers, settings } = await grantedVisit();
  expect((await trialGateway(request({ events: [event] }, headers), settings)).status).toBe(502);
  const { distinct_id, session_id, platform, device, viewport_band, app_version, release } = event;
  const result = await trialGateway(
    request(
      { distinct_id, session_id, platform, device, viewport_band, app_version, release },
      headers,
      '/analytics/flags',
    ),
    settings,
  );
  expect(await result.json()).toMatchObject({ kill_switch: true, replay_allowed: false });
  expect(post).toHaveBeenCalledTimes(2);
  for (const [, init] of post.mock.calls) expect(init?.redirect).toBe('manual');
});
