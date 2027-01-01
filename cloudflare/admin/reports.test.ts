// @vitest-environment node

import { afterEach, describe, expect, it, vi } from 'vitest';
import { speedPlan } from './posthog-speed';
import worker, { windowFor } from './reports';

const origin = 'https://admin.thesciclub.com';
const env = {
  APP_ORIGIN: 'https://thesciclub.com',
  TESTS_ORIGIN: 'https://tests.thesciclub.com',
  ASSETS: { fetch: () => Promise.resolve(new Response('asset')) },
  REPORT_LIMIT: { limit: () => Promise.resolve({ success: true }) },
  VITE_SUPABASE_URL: 'https://fixture.supabase.co',
  VITE_SUPABASE_ANON_KEY: 'anon',
  TRIAL_MAP_PROJECT: '123',
  REPORT_KEY: 'reports',
  TRIAL_MAP_KEY: 'maps',
};
const request = (params: string, from = origin) =>
  new Request(`${origin}/posthog-report?${params}`, {
    method: 'POST',
    headers: { origin: from, authorization: 'Bearer visitor' },
  });
const run = (params: string) => worker.fetch(request(params), env);
afterEach(() => vi.unstubAllGlobals());

describe('PostHog reports on the admin site', () => {
  it('limits custom dates to 90 valid days and includes the final date', () => {
    const dates = (from: string, to: string) =>
      windowFor(new URLSearchParams({ range: 'custom', from, to }), Date.UTC(2026, 5, 1) / 1000);
    expect(dates('2026-02-29', '2026-03-01')).toBeNull();
    expect(dates('2026-01-01', '2026-04-01')).toBeNull();
    expect(dates('2026-05-01', '2026-06-02')).toBeNull();
    expect(dates('2026-01-01', '2026-03-31')?.end).toBe(Date.UTC(2026, 3, 1) / 1000);
  });
  it('rejects other sites and unknown report inputs before any network calls', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const q = 'section=live&audience=members';
    expect((await worker.fetch(request(q, 'https://example.org'), env)).status).toBe(404);
    expect(
      (await worker.fetch(request(q), { ...env, APP_ORIGIN: 'https://tests.thesciclub.com' }))
        .status,
    ).toBe(404);
    expect((await run('section=friction&audience=qa&range=today&screen=/private')).status).toBe(
      400,
    );
    expect((await run('section=sql&range=7d&audience=qa')).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('checks admin access even on cache hits and separates audiences', async () => {
    let admin = true;
    const queries: string[] = [];
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      const auth = new Headers(init.headers).get('authorization');
      if (url.endsWith('/rpc/admin_site_access')) {
        expect(auth).toBe('Bearer visitor');
        return Response.json(admin ? 'read' : null);
      }
      expect(auth).toBe('Bearer reports');
      if (typeof init.body !== 'string') throw Error('Expected JSON');
      queries.push(init.body);
      return Response.json({
        results: [
          ['metric', 'Visits', 3],
          ['error', 'private', 2],
        ],
      });
    });
    const q = 'section=engagement&range=today&audience=';
    const res = await run(`${q}members&query=untrusted`);
    expect(await res.json()).toMatchObject({ rows: [['metric', 'Visits', 3, null]] });
    expect((await run(`${q}members`)).status).toBe(200);
    expect((await run(`${q}qa`)).status).toBe(200);
    admin = false;
    expect((await run(`${q}members`)).status).toBe(403);
    expect(queries).toHaveLength(2);
    expect(queries[0]).toContain('properties.qa = false');
    expect(queries[0]).not.toContain('untrusted');
    expect(queries[1]).toContain('properties.qa = true');
  });
  it('keeps dropped counts and leaves absent averages unmeasured', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json('change'))
      .mockResolvedValueOnce(Response.json({ results: [] }))
      .mockResolvedValueOnce(
        Response.json({
          results: [
            ['failure', 'rsvp_failed', 3],
            ['speed', '/home', 150],
          ],
        }),
      );
    vi.stubGlobal('fetch', fetch);
    const res = await run('section=performance&range=7d&compare=1&audience=qa');
    expect(await res.json()).toMatchObject({ rows: [['failure', 'rsvp_failed', 0, 3]] });
  });
});

describe('PostHog screen timings', () => {
  it('uses complete Pacific days and rejects unknown filters', () => {
    const plan = (query: string) =>
      speedPlan(new URLSearchParams(query), Date.parse('2026-03-10T06:30:00Z') / 1000);
    expect(plan('range=7d')).toMatchObject({
      from: '2026-03-02T00:00:00.000Z',
      buckets: 7,
      unit: 'day',
    });
    expect(plan('range=30d')?.buckets).toBe(30);
    expect(plan('range=48h')?.buckets).toBe(48);
    for (const bad of [
      'range=1y',
      'range=hour&area=chats',
      'range=hour&device=android',
      "range=hour&version=' OR 1=1",
    ])
      expect(plan(bad)).toBeNull();
  });
  it('keeps gaps, filters on the server and returns only aggregate timing rows and valid builds', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json('read'))
      .mockResolvedValueOnce(
        Response.json({ results: [[1, 9, 2, 420, 850, 2300, 2560, 4, 1798750000]] }),
      )
      .mockResolvedValueOnce(Response.json({ results: [['2026-12-31T18:30'], ['private']] }));
    vi.stubGlobal('fetch', fetch);
    const res = await run(
      'section=speed&range=hour&audience=qa&area=events&device=phone&version=1.0.1',
    );
    const report = (await res.json()) as {
      speed: { sections: { events: unknown[] }; versions: unknown[] };
    };
    expect(report.speed.sections.events).toHaveLength(60);
    expect(report.speed.sections.events.slice(0, 3)).toEqual([
      null,
      [9, 2, 420, 850, 2300, 2560, 4],
      null,
    ]);
    expect(report.speed.versions).toEqual([
      { app: 'phone', version: '2026-12-31T18:30', release: null },
    ]);
    const sql = JSON.stringify(fetch.mock.calls[1]);
    for (const token of [
      "properties.env='tests'",
      'properties.qa=true',
      "'screen_ready'",
      "'/events/:id'",
      "device='phone'",
      "'1.0.1'",
    ])
      expect(sql).toContain(token);
    expect(JSON.stringify(fetch.mock.calls[2])).not.toContain("'1.0.1'");
  });
});
