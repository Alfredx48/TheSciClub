import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

// This creates conversations, uploads files and sends messages. Only an
// isolated disposable clone with outbound push blocked may be used.
if (
  process.env.DELIVERY_LAB !== 'scidist' ||
  !process.env.LT_CREDS_FILE ||
  !process.env.LT_SECRETS_FILE ||
  !process.env.LT_HARNESS ||
  !process.env.LOCAL_ANON_KEY
)
  throw Error('See the local delivery lab notes');
const harness = resolve(process.env.LT_HARNESS);
const { env } = await import(pathToFileURL(resolve(harness, 'lib/env.mjs')).href);
const url = new URL(env.DB_URL);
if (
  env.SUPABASE_URL !== 'http://127.0.0.1:54321' ||
  url.hostname !== '127.0.0.1' ||
  url.port !== '54322' ||
  url.search ||
  url.pathname !== '/postgres' ||
  env.LT_SITE_URL !== 'http://localhost:5183'
)
  throw Error('Local stack only');
const { makePng } = await import(pathToFileURL(resolve(harness, 'seed/lib.mjs')).href);
const pg = createRequire(resolve(harness, 'package.json'))('pg');
const db = new pg.Client({ connectionString: env.DB_URL });
await db.connect();
const q = async (sql, v) => (await db.query(sql, v)).rows;
if (
  !(
    await q(
      "select 1 from pg_constraint where conrelid='net.http_request_queue'::regclass and conname='lab_no_outbound' and pg_get_constraintdef(oid) like 'CHECK (false)%'",
    )
  ).length
) {
  await db.end();
  throw Error('Missing lab push guard');
}
const bots = Object.entries(JSON.parse(readFileSync(process.env.LT_CREDS_FILE)))
  .sort(([a], [b]) => a.localeCompare(b))
  .slice(0, 15);
if (bots.length !== 15 || bots.some(([email]) => !email.endsWith('@local.test')))
  throw Error('Expected synthetic local accounts');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const large = process.argv[2] === 'org',
  rounds = +process.argv[3] || 12,
  mode = process.argv[4] || 'mix';
const users = bots.map((x) => x[1].memberId);
const tid = (
  await q(
    large
      ? 'select thread_id as id from chat_thread_members join chat_threads on chat_threads.id=thread_id where organization_id is not null group by thread_id order by count(*) desc limit 1'
      : "insert into chat_threads (kind,name,created_by) values ('group','local experiment',$1) returning id",
    large ? [] : [users[0]],
  )
)[0].id;
if (large)
  await q(
    "insert into organization_members(organization_id,member_id,joined_via) select organization_id,m,'invite' from chat_threads cross join unnest($1::uuid[]) m where id=$2 on conflict do nothing",
    [users.slice(0, 7), tid],
  );
for (const id of users.slice(0, 7))
  await q(
    'insert into chat_thread_members(thread_id,member_id) values($1,$2) on conflict do nothing',
    [tid, id],
  );
console.log(
  'size',
  (await q('select count(*) from chat_thread_members where thread_id=$1', [tid]))[0].count,
);
const b = await chromium.launch({
  args: [
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--disable-software-rasterizer',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-backgrounding-occluded-windows',
  ],
});
let received = {},
  errors = [],
  posts = 0,
  home = 0,
  off = false;
try {
  const pages = await Promise.all(
    bots.map(async ([email, { password }], i) => {
      await sleep(i * 100);
      const session = await fetch('http://127.0.0.1:54321/auth/v1/token?grant_type=password', {
        method: 'POST',
        headers: { apikey: process.env.LOCAL_ANON_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
      }).then((r) => r.json());
      if (!session.access_token) throw Error(`auth ${session.code}`);
      const ctx = await b.newContext({
        serviceWorkers: 'block',
        ...(i % 2
          ? { viewport: { width: 1366, height: 850 } }
          : { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }),
      });
      await ctx.route('**/*', (r) =>
        ['localhost', '127.0.0.1', ''].includes(new URL(r.request().url()).hostname)
          ? r.continue()
          : r.abort(),
      );
      const p = await ctx.newPage();
      p.on('response', (r) => {
        const u = new URL(r.url());
        if (r.status() >= 400)
          errors.push([r.status(), u.pathname.split('/').slice(0, 4).join('/')]);
        if (
          (u.pathname.endsWith('/chat_messages') || u.pathname.endsWith('/rpc/chat_send_once')) &&
          r.request().method() === 'POST'
        ) {
          posts++;
          console.log('post', i, Math.round(Date.now() - r.request().timing().startTime));
        }
        if (u.pathname.endsWith('/home_feed')) home++;
      });
      p.on('websocket', (ws) =>
        ws.on('framereceived', ({ payload }) => {
          if (i === 6)
            for (const m of payload.toString().matchAll(/probe_\w+/g)) received[m[0]] = Date.now();
        }),
      );
      p.on('pageerror', () => errors.push('page error'));
      await p.addInitScript((s) => {
        if (window !== top || location.origin !== 'http://localhost:5183') return;
        localStorage.setItem('sb-127-auth-token', JSON.stringify(s));
        window.times = {};
        window.drawn = {};
        document.addEventListener(
          'click',
          (e) => {
            if (e.target.closest('[aria-label="Send this message"]'))
              window.sent = performance.timeOrigin + performance.now();
          },
          true,
        );
        const io = new IntersectionObserver(
          (es) => {
            for (const e of es)
              if (e.intersectionRatio >= 0.5) {
                io.unobserve(e.target);
                const k = e.target.dataset.mtest;
                requestAnimationFrame(() => {
                  window.times[k] ??= performance.timeOrigin + performance.now();
                });
              }
          },
          { threshold: [0.5] },
        );
        function scan(n) {
          if (!n.textContent?.includes('probe_')) return;
          const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
          for (
            let t = n.nodeType === 3 ? n : w.nextNode();
            t;
            t = n.nodeType === 3 ? null : w.nextNode()
          ) {
            const k = t.data.match(/probe_\w+/)?.[0],
              el = t.parentElement;
            if (k && el?.closest('[role=log]') && el.dataset.mtest !== k) {
              el.dataset.mtest = k;
              io.observe(el);
              requestAnimationFrame(() => {
                if (el.isConnected && el.getClientRects().length)
                  window.drawn[k] ??= performance.timeOrigin + performance.now();
              });
            }
          }
        }
        new MutationObserver((ms) => {
          for (const m of ms) for (const n of m.addedNodes) scan(n);
        }).observe(document, { subtree: true, childList: true });
      }, session);
      await ctx.routeWebSocket('**/*', (ws) => {
        if (new URL(ws.url()).hostname === '127.0.0.1') ws.connectToServer();
        else void ws.close();
      });
      await p.goto(`http://localhost:5183/${i < 7 ? `chat/t/${tid}` : 'home'}`, {
        waitUntil: 'domcontentloaded',
      });
      if (i < 7) await p.locator('[aria-label="Send this message"]').waitFor({ timeout: 12000 });
      else await p.locator('nav').first().waitFor({ timeout: 12000 });
      return p;
    }),
  );
  await sleep(1500);
  const run = Date.now().toString(36);
  const readers = pages.slice(7).map(async (p, i) => {
    await sleep(i * 190);
    while (!off) {
      await p.reload({ waitUntil: 'domcontentloaded' }).catch((e) => {
        if (!off) throw e;
      });
      await sleep(1500);
    }
  });
  const pct = (a, q) => [...a].sort((a, b) => a - b)[Math.ceil(a.length * q) - 1];
  let displaced = 0,
    unexplained = 0;
  const textVisible = [],
    latestVisible = [],
    visible = [],
    all = [],
    text = [],
    photo = [],
    slow = [],
    prep = [];
  for (let n = 0; n < rounds; n++) {
    const pic = mode === 'mix' && n % 2 === 1;
    const t = Date.now(),
      markers = users.slice(0, 4).map((_, i) => `probe_${run}_${n}_${i}`);
    await Promise.all(
      pages.slice(0, 4).map(async (p, i) => {
        if (pic)
          await p
            .locator('input[type=file]')
            .first()
            .setInputFiles({
              name: 'robot.png',
              mimeType: 'image/png',
              buffer: makePng('LT', markers[i], 256),
            });
        const box = p.getByRole('textbox', { name: /^Message/ });
        await box.fill(markers[i]);
        await box.blur();
        await p.waitForFunction(
          () => !document.querySelector('[aria-label="Send this message"]').disabled,
          null,
          { timeout: 5000 },
        );
      }),
    );
    prep.push(Date.now() - t);
    const sent = await Promise.all(
      pages.slice(0, 4).map((p) =>
        p.evaluate(() => {
          document.querySelector('[aria-label="Send this message"]').click();
          return window.sent;
        }),
      ),
    );
    const times = await Promise.all(
      pages.slice(0, 7).map(async (p, i) => {
        const keys = markers.filter((_, j) => j !== i);
        await p
          .waitForFunction((ks) => ks.every((k) => window.drawn[k]), keys, { timeout: 6000 })
          .catch(() => {});
        // Allow scrolling and intersection callbacks to finish within
        // the round. Keep the original click and visibility timestamps.
        await p
          .waitForFunction((ks) => ks.every((k) => window.times[k]), keys, { timeout: 1000 })
          .catch(() => {});
        return p.evaluate((ks) => {
          const log = document.querySelector('[role=log]');
          const scroller = log.parentElement;
          const gap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
          const rows = [...log.querySelectorAll('[data-mtest]')].filter((el) =>
            ks.includes(el.dataset.mtest),
          );
          const above = rows
            .filter(
              (el) =>
                Math.abs(gap) <= 2 &&
                el.getBoundingClientRect().bottom <= scroller.getBoundingClientRect().top,
            )
            .map((el) => el.dataset.mtest);
          return {
            times: window.times,
            drawn: window.drawn,
            above,
            gap: Math.round(gap),
            positions: rows.map((el) => [
              el.dataset.mtest,
              Math.round(el.getBoundingClientRect().top - scroller.getBoundingClientRect().top),
            ]),
            latest: rows.at(-1)?.dataset.mtest,
          };
        }, keys);
      }),
    );
    const rest = await Promise.all(
      pages.slice(0, 4).map((p, i) =>
        p.evaluate(
          (t) =>
            performance
              .getEntriesByType('resource')
              .filter(
                (x) =>
                  (x.name.includes('/chat_messages') || x.name.includes('/rpc/chat_send_once')) &&
                  x.startTime >= t - performance.timeOrigin - 3,
              )
              .map((x) => [
                Math.round(x.startTime + performance.timeOrigin - t),
                Math.round(x.responseEnd + performance.timeOrigin - t),
              ]),
          sent[i],
        ),
      ),
    );
    console.log(
      'trace',
      JSON.stringify(rest),
      markers.map((m, i) => Math.round(received[m] - sent[i])),
    );
    const vis = markers.map((k, i) =>
      times.flatMap((o, j) => (i === j ? [] : [Math.round(o.times[k] - sent[i])])),
    );
    visible.push(...vis.flat().filter(Number.isFinite));
    if (!pic) textVisible.push(...vis.flat().filter(Number.isFinite));
    for (const [j, o] of times.entries()) {
      const latest = o.times[o.latest] - sent[markers.indexOf(o.latest)];
      if (Number.isFinite(latest)) latestVisible.push(Math.round(latest));
      for (const [i, k] of markers.entries()) {
        if (i === j || o.times[k]) continue;
        console.log('miss', n, i, j, o.gap, o.positions.find(([id]) => id === k)?.[1]);
        if (pic && o.above.includes(k)) displaced++;
        else unexplained++;
      }
    }
    const ds = markers.map((k, i) =>
      times.flatMap((o, j) => (i === j ? [] : [Math.round(o.drawn[k] - sent[i])])),
    );
    if (ds.flat().some((x) => !Number.isFinite(x) || x < 0)) {
      console.log(
        'positions',
        JSON.stringify(
          await Promise.all(
            pages.slice(0, 7).map((p) =>
              p.evaluate(
                (ks) =>
                  ks.map((k) => {
                    const e = document.querySelector(`[data-mtest="${k}"]`);
                    return e
                      ? Math.round(e.getBoundingClientRect().top)
                      : document.querySelector('[role=log]')?.textContent.includes(k)
                        ? 'present'
                        : 'absent';
                  }),
                markers,
              ),
            ),
          ),
        ),
      );
      console.log('incomplete', n, ds, errors.slice(-3), posts);
      throw Error('missing delivery');
    }
    const a = ds.flat();
    (pic ? photo : text).push(...a);
    all.push(...a);
    slow.push(...ds.map((x) => Math.max(...x)));
    console.log(
      n,
      pic ? 'photo' : 'text',
      pct(a, 0.95),
      Math.max(...a),
      Math.round(Math.max(...sent) - Math.min(...sent)),
    );
    await sleep(Math.max(0, 2600 - (Date.now() - t)));
  }
  off = true;
  await Promise.all(readers);
  if (
    errors.length ||
    posts !== rounds * 4 ||
    !home ||
    unexplained ||
    latestVisible.length !== rounds * 7 ||
    pct(latestVisible, 0.95) >= 500 ||
    pct(textVisible, 0.95) >= 500 ||
    visible.filter((ms) => ms < 500).length < Math.ceil(all.length * 0.95)
  )
    process.exitCode = 1;
  console.log(
    JSON.stringify({
      n: all.length,
      visible: visible.length,
      displaced,
      unexplained,
      latestCount: latestVisible.length,
      latest95: pct(latestVisible, 0.95),
      textVisibleCount: textVisible.length,
      textVisible95: pct(textVisible, 0.95),
      visibleUnder500: visible.filter((ms) => ms < 500).length,
      // Upper bound with every missing observation ranked last.
      visibleP95UpperMs:
        [...visible].sort((a, b) => a - b)[Math.ceil(all.length * 0.95) - 1] ?? null,
      visibleP95: visible.length === all.length ? pct(visible, 0.95) : null,
      posts,
      home,
      errors: errors.length,
      sample: errors.slice(0, 2),
      p95: pct(all, 0.95),
      p50: pct(all, 0.5),
      text95: pct(text, 0.95),
      photo95: pct(photo, 0.95),
      slow95: pct(slow, 0.95),
      prep95: pct(prep, 0.95),
    }),
  );
} finally {
  off = true;
  await b.close();
  await db.end();
}
