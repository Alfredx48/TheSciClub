// @vitest-environment node
/// <reference types="node" />
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  badHour,
  dayOf,
  dayStart,
  keep,
  nextDay,
  type Only,
  Reader,
  type Row,
  type Sql,
  settle,
  setUp,
} from './database';
import { clean } from './entry';
import worker, { type Env } from './index';

/** Node's SQLite in the shape of a Durable Object's. */
function database(): Sql {
  const db = new DatabaseSync(':memory:');
  const sql: Sql = {
    exec(query, ...bindings) {
      if (bindings.length === 0 && /;\s*\S/.test(query)) {
        db.exec(query);
        return { toArray: () => [] };
      }
      const rows = db.prepare(query).all(...(bindings as SQLInputValue[])) as Row[];
      return { toArray: () => rows };
    },
  };
  setUp(sql);
  return sql;
}

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-21T20:00:00Z'); // noon in Los Angeles

const sent = (over: Record<string, unknown>, pages: Record<string, unknown>[] = []) => ({
  visit: 'visit-0001',
  app: 'iphone-store-app',
  version: '1.9.2 (71)',
  release: '2026-12-19T06:11',
  pages: pages.map((p) => ({
    ago: 0,
    page: '/home',
    by: 'app opened',
    requests: [['rpc:home_feed', 100, 400, 200]],
    content: [['page', 520, 'server']],
    ...p,
  })),
  ...over,
});

describe('what the log keeps', () => {
  it('keeps nothing that could say who or which', () => {
    const { pages, errors } = clean(
      {
        ...sent({}, [
          { page: '/events/3f2b8a10-1111-4222-8333-444455556666' },
          { page: '/peers/Somebody' },
          {
            member: 'Somebody',
            requests: [
              ['rpc:home_feed', 10, 20, 200, 'Somebody'],
              ['table:members?id=eq.7', 10, 20, 200],
            ],
          },
        ]),
        errors: [
          {
            id: 'error-0001',
            ago: 5,
            visit: 'visit-0001',
            app: 'iphone',
            page: '/me',
            kind: 'shown',
            said: 'Could not write to somebody@example.com.',
            who: 'Somebody',
          },
        ],
      },
      NOW,
    );
    expect(pages).toHaveLength(1);
    expect(pages[0]?.requests).toEqual([['rpc:home_feed', 10, 20, 200]]);
    expect(errors[0]?.said).toBe('Could not write to <email>.');
    expect(JSON.stringify({ pages, errors })).not.toMatch(/somebody/i);
  });

  it('deletes entries after 30 days and keeps the daily totals, without visits', () => {
    const sql = database();
    const old = NOW - 31 * 24 * HOUR;
    keep(sql, clean(sent({}, [{}]), old).pages, [], old);
    keep(sql, clean(sent({}, [{}]), NOW).pages, [], NOW);
    settle(sql, NOW);
    expect(sql.exec('select at from pages').toArray()).toEqual([{ at: NOW }]);
    const totals = sql.exec('select * from totals').toArray();
    expect(new Set(totals.map((t) => t.day))).toEqual(new Set([dayOf(old)]));
    expect(JSON.stringify(totals)).not.toContain('visit-0001');
  });
});

describe('the numbers', () => {
  it('are the same from the entries and from the days added up', () => {
    const sql = database();
    for (let i = 0; i < 200; i += 1) {
      const at = NOW - i * HOUR;
      const slow = i % 10 === 0 ? 5 : 1;
      const { pages } = clean(
        sent({ visit: `visit-${1000 + (i >> 1)}`, app: i % 3 ? 'iphone' : 'computer' }, [
          {
            by: i % 2 ? 'app opened' : 'from /events',
            opening: { 'first-paint': 300 * slow },
            requests: [
              ['rpc:home_feed', 100, 100 + 300 * slow, i % 7 ? 200 : 500],
              ['table:chat_messages', 120, 220, 200],
              // A tap later on the same page.
              ['table:chat_messages', 9000, 9100, 0],
            ],
          },
        ]),
        at,
      );
      keep(sql, pages, [], at);
    }
    const all = () => {
      const r = new Reader(sql, NOW);
      return [
        r.appSpeed('7d'),
        r.pageSpeed(7),
        r.trends(7),
        r.byRelease(7),
        r.failures(7),
        r.versions(7),
        r.pages(7),
      ].map((part) => (Array.isArray(part) ? part.map((x) => JSON.stringify(x)).sort() : part));
    };
    const before = all();
    settle(sql, NOW);
    expect(sql.exec('select count(*) as n from totals').toArray()[0]?.n).toBeGreaterThan(50);
    expect(all()).toEqual(before);

    const feed = new Reader(sql, NOW).pageSpeed(7).find((r) => r.metric === 'rpc:home_feed');
    expect(feed).toMatchObject({ samples: 168, max_ms: 1500 });
    expect(Math.abs((feed?.p50_ms ?? 0) - 300)).toBeLessThan(8);
    // Each opening is two taps: the first requests, then the one 8 seconds later.
    const whole = new Reader(sql, NOW).appSpeed('7d').sections.all?.at(-1);
    expect(whole?.slice(0, 2)).toEqual([48, 1.5]);
  });

  it('are of the device and the version asked for, before and after a day is added up', () => {
    const sql = database();
    const at = NOW - 30 * HOUR;
    const open = (visit: string, app: string, version: string | null, release: string) => {
      keep(sql, clean(sent({ visit, app, version, release }, [{}]), at).pages, [], at);
    };
    open('visit-0001', 'iphone-store-app', '1.9.2 (71)', '2026-12-19T06:11');
    open('visit-0002', 'iphone-store-app', '1.9.3 (72)', '2026-12-19T06:11');
    open('visit-0003', 'ipad', null, '2026-12-20T18:00');
    open('visit-0004', 'computer', null, '2026-12-20T18:00');
    // The day the log began is not shown, so it began the day before.
    keep(sql, clean(sent({}, [{}]), at - 24 * HOUR).pages, [], at - 24 * HOUR);
    const loads = (only: Only) =>
      new Reader(sql, NOW).appSpeed('7d', only).sections.all?.at(-1)?.[0] ?? 0;
    const all = () => [
      loads({}),
      loads({ device: 'iphone' }),
      loads({ app: 'iphone-store-app', version: '1.9.3 (72)' }),
      loads({ version: '2026-12-20T18:00' }),
      loads({ device: 'android' }),
      loads({ app: "x' or '1' = '1" }),
    ];
    expect(all()).toEqual([4, 3, 1, 2, 0, 0]);
    settle(sql, NOW);
    expect(all()).toEqual([4, 3, 1, 2, 0, 0]);
    expect(new Reader(sql, NOW).appSpeed('7d', { device: 'android' }).versions).toHaveLength(4);
  });

  it('by release keep each store app’s versions apart from the website, the newest first', () => {
    const sql = database();
    const at = NOW - 30 * HOUR;
    const open = (visit: string, app: string, version: string | null, release: string) => {
      keep(sql, clean(sent({ visit, app, version, release }, [{}]), at).pages, [], at);
    };
    // One build on an iPhone, and on an iPad that calls itself a computer.
    open('visit-0001', 'iphone-store-app', '1.9.4 (73)', '2026-12-19T06:11');
    open('visit-0002', 'computer-store-app', '1.9.4 (73)', '2026-12-19T06:11');
    open('visit-0003', 'iphone-store-app', '1.10.0 (74)', '2026-12-20T06:11');
    open('visit-0004', 'android-store-app', '1.0.0 (4)', '2026-12-20T18:00');
    open('visit-0005', 'android-app', null, '2026-12-20T18:00');
    open('visit-0006', 'computer', null, '2026-12-20T18:00');
    const rows = () =>
      new Reader(sql, NOW)
        .byRelease(7)
        .map((r) => [r.store, r.version ?? r.release, r.visits, r.requests]);
    const expected = [
      ['ios', '1.10.0 (74)', 1, 1],
      ['ios', '1.9.4 (73)', 2, 2],
      ['android', '1.0.0 (4)', 1, 1],
      [null, '2026-12-20T18:00', 2, 2],
    ];
    expect(rows()).toEqual(expected);
    settle(sql, NOW);
    expect(rows()).toEqual(expected);
  });

  it('cuts days at midnight in Los Angeles, across a clock change', () => {
    expect(new Date(dayStart('2026-12-21')).toISOString()).toBe('2026-12-21T08:00:00.000Z');
    expect(dayStart('2026-11-02') - dayStart('2026-11-01')).toBe(25 * HOUR);
    expect(dayStart('2027-03-15') - dayStart('2027-03-14')).toBe(23 * HOUR);
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
  });

  it('gives a red message with the requests before its newest showing', () => {
    const sql = database();
    const say = (id: string, ago: number, after: number) => ({
      ...sent({}),
      id,
      ago,
      after,
      page: '/chat/t/:id',
      kind: 'shown',
      said: 'There are no open photo slots.',
      where: 'photos',
      before: [['table:chat_messages', 1, after, 200]],
    });
    const first = clean({ errors: [say('error-0001', HOUR, 10), say('error-0002', 0, 20)] }, NOW);
    keep(sql, [], first.errors, NOW);
    // Sent twice, as when the phone never heard that the first arrived.
    keep(sql, [], first.errors, NOW);
    expect(new Reader(sql, NOW).errors(7, true)).toMatchObject([
      { times: 2, after_ms: 20, before: [['table:chat_messages', 1, 20, 200]] },
    ]);
  });
});

describe('the server error alert', () => {
  it('is for an hour with 10 server errors that were over 5% of its requests', () => {
    const sql = database();
    const add = (ago: number, status: number, times: number) => {
      const requests = Array.from({ length: times }, () => ['rpc:home_feed', 0, 9, status]);
      const { pages } = clean(sent({}, [{ ago, requests }]), NOW);
      keep(sql, pages, [], NOW);
    };
    const hour = NOW - HOUR;
    add(HOUR, 500, 9);
    // No connection and a refusal are not the server's errors, and an old hour is over.
    add(HOUR, 0, 20);
    add(HOUR, 403, 20);
    add(8 * HOUR, 500, 50);
    expect(badHour(sql, NOW)).toBeNull();
    add(HOUR, 503, 1);
    expect(badHour(sql, NOW)).toEqual({ hour, failed: 10, total: 30 });
    // 10 of 200 is not over 5%.
    add(HOUR, 200, 100);
    add(HOUR, 200, 70);
    expect(badHour(sql, NOW)).toBeNull();
  });
});

describe('who may read it', () => {
  afterEach(() => vi.unstubAllGlobals());

  const env = (): Env => ({
    LOG: {
      idFromName: () => 'log',
      get: () => ({ fetch: () => Promise.resolve(new Response('[]')) }),
    },
    SUPABASE_URL: 'https://db.example',
    SUPABASE_ANON_KEY: 'anon',
  });
  const read = (headers: Record<string, string>) =>
    worker.fetch(new Request('https://log.example/stats/admin_page_speed', { headers }), env());
  const site = { Origin: 'https://admin.thesciclub.com' };

  it('is only somebody the database lets read the admin site', async () => {
    const access = vi.fn(() => Promise.resolve(Response.json(null)));
    vi.stubGlobal('fetch', access);
    expect((await read(site)).status).toBe(403);
    expect(access).not.toHaveBeenCalled();
    expect((await read({ ...site, Authorization: 'Bearer a-member' })).status).toBe(403);
    access.mockResolvedValueOnce(Response.json('read'));
    expect((await read({ ...site, Authorization: 'Bearer an-administrator' })).status).toBe(200);
  });
});

it('counts a request and tap after Pacific midnight once even on a page opened yesterday', () => {
  const sql = database();
  const midnight = dayStart('2026-12-19');
  const { pages } = clean(
    sent({}, [{ ago: NOW - midnight + 1000, requests: [['rpc:home_feed', 2000, 2200, 503]] }]),
    NOW,
  );
  keep(sql, pages, [], NOW);
  settle(sql, NOW);
  expect(
    sql
      .exec(
        "select day, kind from totals where kind='request' or (kind='action' and name='all') order by kind",
      )
      .toArray(),
  ).toEqual([
    { day: '2026-12-19', kind: 'action' },
    { day: '2026-12-19', kind: 'request' },
  ]);
});

it('includes an offline error even if no page openings were received', () => {
  const sql = database();
  const { errors } = clean(
    {
      errors: [
        {
          ago: 72 * HOUR,
          id: 'error-0001',
          visit: 'visit-0001',
          app: 'iphone',
          kind: 'shown',
          said: 'Try again.',
        },
      ],
    },
    NOW,
  );
  keep(sql, [], errors, NOW);
  settle(sql, NOW);
  expect(sql.exec("select name from totals where kind='error'").toArray()).toEqual([
    { name: 'Try again.' },
  ]);
});

it('adds a delayed error to a finished day only once and filters contact details', () => {
  const sql = database();
  const ago = 4 * 24 * HOUR;
  keep(
    sql,
    clean(sent({}, [{ ago, requests: [['rpc:home_feed', 100, 400, 200]] }]), NOW).pages,
    [],
    NOW,
  );
  settle(sql, NOW);
  sql.exec(`create trigger protect_pages before delete on totals
    when old.kind <> 'error' begin select raise(abort, 'unnecessary page rebuild'); end;`);
  const { errors } = clean(
    {
      errors: [
        {
          ago,
          id: 'error-0001',
          visit: 'visit-0001',
          app: 'iphone',
          kind: 'shown',
          said: 'Call (202) 555-0118',
          where: 'https://example.invalid/page?token=private',
        },
      ],
    },
    NOW,
  );
  keep(sql, [], errors, NOW);
  keep(sql, [], errors, NOW);
  // The finished page totals must remain available without the raw page.
  sql.exec('delete from pages');
  expect(new Reader(sql, NOW).pageSpeed(7).find((r) => r.metric === 'rpc:home_feed')?.samples).toBe(
    1,
  );
  settle(sql, NOW);
  const totals = sql.exec("select name,detail from totals where kind='error'").toArray();
  expect(totals).toHaveLength(1);
  expect(JSON.stringify([errors, totals])).not.toMatch(/0118|private/);
});

it('keeps watching server responses after page storage fills, without counting offline requests', () => {
  const sql = database();
  sql.exec('insert into days(day,kept) values (?,30000)', dayOf(NOW));
  for (const status of [0, 0, 500]) {
    const { pages } = clean(
      sent({}, [
        {
          ago: HOUR,
          requests: Array.from({ length: status ? 10 : 100 }, () => [
            'rpc:home_feed',
            0,
            10,
            status,
          ]),
        },
      ]),
      NOW,
    );
    keep(sql, pages, [], NOW);
  }
  expect(badHour(sql, NOW)).toEqual({ hour: NOW - HOUR, total: 10, failed: 10 });
  expect(sql.exec('select count(*) n from pages').toArray()).toEqual([{ n: 0 }]);
});

it('limits delayed reports by receipt time, including across a ten-minute boundary', () => {
  const sql = database();
  for (let i = 0; i < 101; i++) {
    const { errors } = clean(
      {
        errors: Array.from({ length: 20 }, (_, j) => ({
          ago: HOUR,
          id: `error-${i}-${j}`,
          visit: 'visit-0001',
          app: 'iphone',
          kind: 'shown',
          said: 'Try again.',
        })),
      },
      NOW,
    );
    keep(sql, [], errors, i === 100 ? NOW : NOW - 1);
  }
  expect(sql.exec('select count(*) n from errors').toArray()).toEqual([{ n: 2000 }]);
  sql.exec('update error_days set n=5000');
  const late = clean(
    {
      errors: [
        {
          ago: HOUR,
          id: 'late-0001',
          visit: 'visit-0001',
          app: 'iphone',
          kind: 'shown',
          said: 'Late',
        },
      ],
    },
    NOW,
  ).errors;
  expect(keep(sql, [], late, NOW + HOUR)).toBe(false);
  expect(sql.exec('select count(*) n from errors').toArray()).toEqual([{ n: 2000 }]);
  expect(keep(sql, [], late, NOW + 24 * HOUR)).toBe(true);
  expect(sql.exec('select count(*) n from errors').toArray()).toEqual([{ n: 2001 }]);
});

it('keeps SQLSTATE and the exact location of a crash', () => {
  const from = {
    ago: 5,
    id: 'error-0001',
    visit: 'visit-0001',
    app: 'iphone',
    kind: 'database',
    said: '23505: duplicate key',
    where: 'assets/index-B1a2.js:12:45678',
  };
  expect(clean({ errors: [from] }, NOW).errors[0]).toMatchObject({
    said: from.said,
    place: from.where,
  });
});
