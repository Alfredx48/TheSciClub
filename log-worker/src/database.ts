import { type ErrorRow, KEEP_MS, MAX_MS, type PageRow } from './entry';

/**
 * The log's own SQLite database: what is kept, for how long, and the numbers Admin › Cloudflare
 * stats asks for.
 *
 * Entries are kept 30 days. Each night the finished days are added up into `totals`, which are
 * kept: how many, how many failed and how many fell in each band of time, by page, request, app
 * version and release. No visit code is in them, and no single visit.
 *
 * A reading of 7 or 30 days takes the finished days from `totals` and only the rest from the
 * entries, because the free plan counts every row read. Times are kept in bands 5% apart, so a
 * median or a 90th percentile is within 2.5% of the exact one.
 */

type Value = string | number | null;
export type Row = Record<string, Value>;
/** The part of a Durable Object's `storage.sql` used here; tests give it Node's SQLite. */
export interface Sql {
  exec(query: string, ...bindings: Value[]): { toArray(): Row[] };
}

const DAY = 86_400_000;
const ZONE = 'America/Los_Angeles';
/** The most page openings kept in a day: under a third of the free plan's writes. */
export const MOST_A_DAY = 30_000;

export function setUp(sql: Sql): void {
  sql.exec(`
    create table if not exists pages (
      id integer primary key, at integer not null, visit text not null, app text not null,
      version text, release text, page text not null, came_by text not null, shown integer,
      opening text not null, content text not null, requests text not null, errors text not null,
      actions text not null);
    create index if not exists pages_at on pages (at);
    create table if not exists errors (
      id text primary key, at integer not null, visit text not null, app text not null,
      version text, release text, page text not null, kind text not null, said text not null,
      place text, after integer, before text not null) without rowid;
    create index if not exists errors_at on errors (at);
    create table if not exists totals (
      day text not null, kind text not null, name text not null, page text not null,
      detail text not null, app text not null, version text, release text,
      failed integer not null, ms_sum integer, ms_max integer, extra integer not null,
      first_at integer not null, last_at integer not null, bands text not null);
    create index if not exists totals_day on totals (day, kind);
    create table if not exists days (
      day text primary key, kept integer not null default 0, added_up integer) without rowid;
    create table if not exists error_days (day text primary key, n integer not null) without rowid;
    create table if not exists error_intake (minute integer primary key, n integer not null);
    create table if not exists hours (
      hour integer primary key, total integer not null, failed integer not null);
  `);
}

// ------------------------------------------------------------------ days --

const DATE = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE });
const HOUR = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  second: 'numeric',
});

/** The Pacific day a moment is in, as 2026-12-21. */
export function dayOf(at: number): string {
  return DATE.format(at);
}

/** When a Pacific day begins. */
export function dayStart(day: string): number {
  const utc = Date.parse(`${day}T00:00:00Z`);
  const offset = (at: number) => {
    const part = Object.fromEntries(HOUR.formatToParts(at).map((p) => [p.type, Number(p.value)]));
    const { year = 0, month = 1, day: d = 1, hour = 0, minute = 0, second = 0 } = part;
    return Date.UTC(year, month - 1, d, hour, minute, second) - Math.floor(at / 1000) * 1000;
  };
  // Twice: the first guess can fall on the other side of a clock change.
  const guess = utc - offset(utc);
  return utc - offset(guess);
}

export function nextDay(day: string, by = 1): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + by * DAY).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- writing --

/** Keeps what one call brought. A day past MOST_A_DAY keeps no more page openings. */
export function keep(sql: Sql, pages: PageRow[], errors: ErrorRow[], now: number): boolean {
  if (pages.length > 0) {
    const [today] = sql
      .exec(
        `insert into days (day, kept) values (?, ?)
         on conflict (day) do update set kept = kept + excluded.kept returning kept`,
        dayOf(now),
        pages.length,
      )
      .toArray();
    if (Number(today?.kept ?? 0) <= MOST_A_DAY) {
      sql.exec(
        `insert into pages (at, visit, app, version, release, page, came_by, shown, opening,
                            content, requests, errors, actions)
         select value ->> 'at', value ->> 'visit', value ->> 'app', value ->> 'version',
                value ->> 'release', value ->> 'page', value ->> 'came_by', value ->> 'shown',
                value -> 'opening', value -> 'content', value -> 'requests', value -> 'errors',
                value -> 'actions'
           from json_each(?)`,
        JSON.stringify(pages),
      );
    }
    // The page limit bounds detail storage, not server health monitoring.
    countHours(sql, pages, now);
  }
  if (errors.length > 0) {
    // Count arrivals by server minute, not the phone's reported age.
    // At most eleven counters to read, including the partial first minute.
    const minute = Math.floor(now / 60000);
    const [recent] = sql
      .exec('select sum(n) as n from error_intake where minute >= ?', minute - 10)
      .toArray();
    // A rolling burst limit alone still permits 288,000 errors a day.
    // Leave room for page reports and rollups even with sustained failures.
    const today = dayOf(now);
    const [daily] = sql.exec('select n from error_days where day=?', today).toArray();
    const room = Math.min(2000 - Number(recent?.n ?? 0), 5000 - Number(daily?.n ?? 0));
    // Reject the whole error batch so a successful response acknowledges every ID.
    if (room < errors.length) return false;
    // Sent again when the app never heard that the first arrived: kept once.
    const inserted = sql
      .exec(
        `insert or ignore into errors (id, at, visit, app, version, release, page, kind, said,
                                     place, after, before)
       select value ->> 'id', value ->> 'at', value ->> 'visit', value ->> 'app',
              value ->> 'version', value ->> 'release', value ->> 'page', value ->> 'kind',
              value ->> 'said', value ->> 'place', value ->> 'after', value -> 'before'
         from json_each(?) returning at`,
        JSON.stringify(errors),
      )
      .toArray();
    if (inserted.length === 0) return true;
    sql.exec(
      'insert into error_intake(minute,n) values(?,?) on conflict(minute) do update set n=n+excluded.n',
      minute,
      inserted.length,
    );
    sql.exec(
      'insert into error_days(day,n) values(?,?) on conflict(day) do update set n=n+excluded.n',
      today,
      inserted.length,
    );
    // Reopen an older day only on a new offline report. Never rebuild
    // from a partial day at the edge of retention.
    for (const day of new Set(inserted.map((row) => dayOf(Number(row.at))))) {
      if (day < today && dayStart(day) >= now - KEEP_MS) {
        sql.exec('update days set added_up=0 where day=? and added_up>0', day);
      }
    }
  }
  return true;
}

const HOUR_MS = 3_600_000;
/** How far back a bad hour is looked for: a phone sends when the app is put away, not at once. */
const LOOK_BACK_MS = 6 * HOUR_MS;

/** Requests by the hour they were sent, so that asking every few minutes reads six rows. */
function countHours(sql: Sql, pages: PageRow[], now: number): void {
  const hours = new Map<number, { total: number; failed: number }>();
  for (const { at, requests } of pages) {
    for (const [, sent, , status] of requests) {
      if (status === 0) continue;
      const hour = Math.floor((at + sent) / HOUR_MS) * HOUR_MS;
      if (hour <= now - LOOK_BACK_MS || hour > now) continue;
      const count = hours.get(hour) ?? { total: 0, failed: 0 };
      count.total += 1;
      // Not 0, no answer: mostly a phone without a connection.
      if (status >= 500) count.failed += 1;
      hours.set(hour, count);
    }
  }
  for (const [hour, { total, failed }] of hours) {
    sql.exec(
      `insert into hours (hour, total, failed) values (?, ?, ?)
       on conflict (hour) do update
         set total = total + excluded.total, failed = failed + excluded.failed`,
      hour,
      total,
      failed,
    );
  }
}

/** The newest hour with at least 10 server errors that were over 5% of its requests. */
export function badHour(sql: Sql, now: number): Row | null {
  const [bad] = sql
    .exec(
      `select hour, failed, total from hours
        where hour > ? and failed >= 10 and failed * 20 > total order by hour desc limit 1`,
      now - LOOK_BACK_MS,
    )
    .toArray();
  return bad ?? null;
}

/**
 * Each night: adds up the finished days, and deletes entries past 30 days. The two newest
 * finished days are added up again, since a phone put away after midnight sends a page opened
 * before it.
 */
export function settle(sql: Sql, now: number): void {
  const today = dayOf(now);
  const again = nextDay(today, -2);
  const [oldest] = sql
    .exec(
      'select min(at) as at from (select min(at) at from pages union all select min(at) at from errors)',
    )
    .toArray();
  if (oldest?.at != null) {
    // Zero marks an already settled day with new errors. Recompute only
    // those counts. Leave the much larger page and request totals intact.
    const done = new Map(
      sql
        .exec('select day, added_up from days where added_up is not null')
        .toArray()
        .map((row) => [row.day, row.added_up]),
    );
    for (let day = dayOf(Number(oldest.at)); day < today; day = nextDay(day)) {
      const errorsOnly = done.get(day) === 0 && day < again;
      if (done.has(day) && day < again && !errorsOnly) continue;
      if (errorsOnly) sql.exec("delete from totals where day=? and kind='error'", day);
      else sql.exec('delete from totals where day = ?', day);
      const whole: Bucket[] = [{ key: day, from: dayStart(day), to: dayStart(nextDay(day)) }];
      for (const kind of ['load', 'request', 'action', 'visit', 'error'] as const) {
        if (errorsOnly && kind !== 'error') continue;
        sql.exec(`
          insert into totals (day, kind, name, page, detail, app, version, release, failed,
                              ms_sum, ms_max, extra, first_at, last_at, bands)
          select bucket, '${kind}', name, page, detail, app, version, release, sum(failed),
                 sum(ms_sum), max(ms_max), sum(extra), min(first_at), max(last_at),
                 json_group_array(json_array(band, n))
            from (${fromEntries(kind, whole)})
           group by bucket, name, page, detail, app, version, release`);
      }
      sql.exec(
        `insert into days (day, added_up) values (?, ?)
         on conflict (day) do update set added_up = excluded.added_up`,
        day,
        now,
      );
    }
  }
  sql.exec('delete from pages where at < ?', now - KEEP_MS);
  sql.exec('delete from errors where at < ?', now - KEEP_MS);
  sql.exec('delete from error_days where day < ?', today);
  sql.exec('delete from error_intake where minute < ?', Math.floor(now / 60000) - 10);
  sql.exec('delete from hours where hour < ?', now - LOOK_BACK_MS);
}

// ---------------------------------------------------------------- reading --

type Kind = 'load' | 'request' | 'action' | 'visit' | 'error';

/** A stretch of time under one name: a day, or one minute of an hour's chart. */
interface Bucket {
  key: string | number;
  from: number;
  to: number;
}

const FAILED = `case when r.value ->> 3 between 200 and 399 then 0 else 1 end`;
const WHO = 'p.app as app, p.version as version, p.release as release, p.visit as visit';

/** Each thing of a kind in the entries, one row each. A page's later taps count at their time. */
function each(kind: Exclude<Kind, 'visit'>, from: number, to: number): string {
  const pages = `pages p where p.at >= ${from} and p.at < ${to}`;
  // Requests and taps can start hours after the page opened. placed()
  // assigns each one by its own timestamp, even across Pacific midnight.
  const earliest = from - MAX_MS;
  const inPages = (list: string) =>
    `pages p, json_each(p.${list}) r where p.at >= ${list === 'requests' ? earliest : from} and p.at < ${to}`;
  if (kind === 'load') {
    return `
      select p.at as at, r.key as name, p.page as page, '' as detail, ${WHO},
             r.value as ms, 0 as failed, 0 as extra
        from ${inPages('opening')}
      union all
      select p.at, case p.came_by when 'app opened' then 'cards-after-open'
                                  else 'cards-after-tap' end,
             p.page, '', ${WHO}, p.shown, 0, 0
        from ${pages} and p.shown is not null and p.came_by <> 'came back'
      union all
      select p.at, 'opened', p.page, '', ${WHO}, 0, 0, 0
        from ${pages} and p.came_by <> 'came back'`;
  }
  if (kind === 'request') {
    return `
      select p.at + (r.value ->> 1) as at, r.value ->> 0 as name, p.page as page,
             case ${FAILED} when 0 then '' else cast(r.value ->> 3 as text) end as detail, ${WHO},
             (r.value ->> 2) - (r.value ->> 1) as ms, ${FAILED} as failed, 0 as extra
        from ${inPages('requests')}`;
  }
  if (kind === 'action') {
    // Once for the whole app and once for its section, if it has one.
    return `
      select p.at + (r.value ->> 0) as at, s.value as name, '' as page, '' as detail, ${WHO},
             r.value ->> 2 as ms, 0 as failed, r.value ->> 1 as extra
        from pages p, json_each(p.actions) r, json_each(json_array('all', r.value ->> 3)) s
       where p.at >= ${earliest} and p.at < ${to} and s.value <> ''`;
  }
  return `
    select p.at as at, p.said as name, p.page as page,
           p.kind || '|' || coalesce(p.place, '') as detail, ${WHO},
           p.after as ms, 0 as failed, 0 as extra
      from errors p where p.at >= ${from} and p.at < ${to}`;
}

/** Entries as facts: how many of each thing there were in each bucket, by band of time. */
function fromEntries(kind: Kind, buckets: readonly Bucket[]): string {
  const from = Math.min(...buckets.map((b) => b.from));
  const to = Math.max(...buckets.map((b) => b.to));
  const names = buckets
    .map((b) => `(${typeof b.key === 'number' ? b.key : `'${b.key}'`}, ${b.from}, ${b.to})`)
    .join(', ');
  const placed = (things: string, columns: string) => `
    select b.bucket as bucket, ${columns}
      from (${things}) e
      join (select column1 as bucket, column2 as begins, column3 as ends from (values ${names})) b
        on e.at >= b.begins and e.at < b.ends`;
  if (kind === 'visit') {
    // How many visits: in all, with a tap in each section, and with each failed request.
    const seen = `
      select at, '' as name, '' as detail, app, version, release, visit
        from (select p.at as at, ${WHO} from pages p where p.at >= ${from} and p.at < ${to})
      union all
      select at, 'action:' || name, '', app, version, release, visit
        from (${each('action', from, to)})
      union all
      select at, 'failed:' || name, detail, app, version, release, visit
        from (${each('request', from, to)}) where failed = 1`;
    return `
      select bucket, name, '' as page, detail, app, version, release, null as band,
             count(*) as n, 0 as failed, null as ms_sum, null as ms_max, 0 as extra,
             min(first_at) as first_at, max(last_at) as last_at
        from (select bucket, name, detail, app, version, release, visit,
                     min(at) as first_at, max(at) as last_at
                from (${placed(seen, 'e.*')})
               group by bucket, name, detail, app, version, release, visit)
       group by bucket, name, detail, app, version, release`;
  }
  return `
    select bucket, name, page, detail, app, version, release,
           cast(round(ln(max(ms, 1)) / ln(1.05)) as integer) as band, count(*) as n,
           sum(failed) as failed, sum(ms) as ms_sum, max(ms) as ms_max, sum(extra) as extra,
           min(at) as first_at, max(at) as last_at
      from (${placed(each(kind, from, to), 'e.*')})
     group by bucket, name, page, detail, app, version, release, band`;
}

/** The same facts from days already added up. */
function fromTotals(kind: Kind, days: readonly string[]): string {
  // A row's sums go with its first band only, so that adding the bands up counts them once.
  const once = (column: string) => `case when b.key = 0 then t.${column} else 0 end as ${column}`;
  return `
    select t.day as bucket, t.name as name, t.page as page, t.detail as detail, t.app as app,
           t.version as version, t.release as release, b.value ->> 0 as band,
           b.value ->> 1 as n, ${once('failed')}, ${once('ms_sum')}, t.ms_max as ms_max,
           ${once('extra')}, t.first_at as first_at, t.last_at as last_at
      from totals t, json_each(t.bands) b
     where t.kind = '${kind}' and t.day in (${days.map((day) => `'${day}'`).join(', ')})`;
}

/** Which apps to count: a kind of device, one app on it, one version (a store app's, else a release). */
export interface Only {
  device?: string | null;
  app?: string | null;
  version?: string | null;
}

function whose({ device, app, version }: Only): [where: string, bindings: string[]] {
  const where = ['1 = 1'];
  const bindings: string[] = [];
  const and = (condition: string, ...values: string[]) => {
    where.push(condition);
    bindings.push(...values);
  };
  // As the server's logs count them, an iPad is an iPhone (deviceOf, copy-request-logs).
  if (device === 'iphone') and("(app like 'iphone%' or app like 'ipad%')");
  else if (device) and("app like ? || '%'", device);
  if (app) and('app = ?', app);
  if (version) and('coalesce(version, release) = ?', version);
  return [where.join(' and '), bindings];
}

/**
 * Which store's app sent it, or null: the website and its Home Screen app. An iPad can call
 * itself a computer, and only Apple's and Google's phones and tablets have a store app.
 */
const STORE = `case when app like 'android-store%' then 'android'
                    when app like '%-store%' then 'ios' end`;

const time = (band: Value | undefined) => (band == null ? null : Math.round(1.05 ** Number(band)));

export class Reader {
  private readonly sql: Sql;
  private readonly now: number;
  /** Days added up and past changing: read from `totals`. */
  private readonly added: ReadonlyMap<string, boolean>;

  constructor(sql: Sql, now: number) {
    this.sql = sql;
    this.now = now;
    this.added = new Map(
      sql
        .exec('select day, added_up from days where added_up is not null')
        .toArray()
        .map((row) => [String(row.day), row.added_up !== 0]),
    );
  }

  /** The last `days` × 24 hours, cut where Pacific days begin. */
  private window(days: number): Bucket[] {
    const from = this.now - days * DAY;
    const out: Bucket[] = [];
    for (let day = dayOf(from); dayStart(day) <= this.now; day = nextDay(day)) {
      out.push({
        key: day,
        from: Math.max(from, dayStart(day)),
        to: Math.min(this.now + 1, dayStart(nextDay(day))),
      });
    }
    return out;
  }

  private facts(kind: Kind, buckets: readonly Bucket[]): string {
    const whole = (b: Bucket) =>
      typeof b.key === 'string' &&
      // A delayed error invalidates only the error totals.
      (kind === 'error' ? this.added.get(b.key) : this.added.has(b.key)) &&
      b.to - b.from === dayStart(nextDay(b.key)) - dayStart(b.key);
    const totals = buckets.filter(whole).map((b) => String(b.key));
    const entries = buckets.filter((b) => !whole(b));
    return [
      ...(totals.length > 0 ? [fromTotals(kind, totals)] : []),
      ...(entries.length > 0 ? [fromEntries(kind, entries)] : []),
    ].join(' union all ');
  }

  /** The facts added up by `keys`, with the median and the 90th percentile of their times. */
  private sums(
    kind: Kind,
    buckets: readonly Bucket[],
    keys: string,
    where = '1 = 1',
    ...bindings: string[]
  ): Row[] {
    return this.sql
      .exec(
        `
        with f as (select *, ${STORE} as store from (${this.facts(kind, buckets)})),
        g as (select ${keys}, band, sum(n) as n, sum(failed) as failed, sum(ms_sum) as ms_sum,
                     max(ms_max) as ms_max, sum(extra) as extra, min(first_at) as first_at,
                     max(last_at) as last_at
                from f where ${where} group by ${keys}, band),
        c as (select *, sum(n) over (partition by ${keys} order by band) as so_far,
                     sum(n) over (partition by ${keys}) as whole from g)
        select ${keys}, sum(n) as n, sum(failed) as failed, sum(ms_sum) as ms_sum,
               max(ms_max) as ms_max, sum(extra) as extra, min(first_at) as first_at,
               max(last_at) as last_at,
               min(case when so_far >= whole * 0.5 then band end) as p50,
               min(case when so_far >= whole * 0.9 then band end) as p90
          from c group by ${keys}`,
        ...bindings,
      )
      .toArray();
  }

  /**
   * Admin › App speed's shape (public.admin_app_speed), from these entries: of every app, or of
   * those `only` names. `versions` is what there is to choose from in this time, whatever `only`.
   */
  appSpeed(span: 'hour' | '48h' | '7d' | '30d', only: Only = {}) {
    const [ends] = this.sql.exec('select min(at) as first, max(at) as last from pages').toArray();
    const last = ends?.last == null ? null : Number(ends.last);
    let unit: 'minute' | 'hour' | 'day' = 'day';
    let buckets: Bucket[];
    let since: number | undefined;
    if (span === 'hour' || span === '48h') {
      unit = span === 'hour' ? 'minute' : 'hour';
      const step = span === 'hour' ? 60_000 : 3_600_000;
      const slots = span === 'hour' ? 60 : 48;
      const until =
        (Math.floor((span === 'hour' ? (last ?? this.now) : this.now) / step) + 1) * step;
      buckets = Array.from({ length: slots }, (_, i) => ({
        key: i,
        from: until - (slots - i) * step,
        to: until - (slots - i - 1) * step,
      }));
    } else {
      const today = dayOf(this.now);
      const slots = span === '7d' ? 7 : 30;
      buckets = Array.from({ length: slots }, (_, i) => {
        const day = nextDay(today, i - slots);
        return { key: day, from: dayStart(day), to: dayStart(nextDay(day)) };
      });
      // The day the log began is not whole, so the days begin with the next one.
      const [first] = this.sql.exec('select min(day) as day from days').toArray();
      const whole = dayStart(nextDay(first?.day == null ? today : String(first.day)));
      since = Math.max(whole, buckets[0]?.from ?? whole);
    }
    const from = buckets[0]?.from ?? this.now;
    const names = ['all', 'home', 'peers', 'chats', 'events', 'me', 'notifications', 'wheelies'];
    const sections = Object.fromEntries(
      names.map((name) => [name, buckets.map((): (number | null)[] | null => null)]),
    );
    const place = new Map(buckets.map((b, i) => [b.key, i]));
    const [which, bindings] = whose(only);
    const visits = new Map(
      this.sums(
        'visit',
        buckets,
        'bucket, name',
        `name like 'action:%' and ${which}`,
        ...bindings,
      ).map((row) => [`${String(row.bucket)}|${String(row.name).slice(7)}`, Number(row.n)]),
    );
    for (const row of this.sums('action', buckets, 'bucket, name', which, ...bindings)) {
      const i = place.get(row.bucket ?? '');
      const points = sections[String(row.name)];
      if (i === undefined || !points || (since !== undefined && (buckets[i]?.from ?? 0) < since)) {
        continue;
      }
      const n = Number(row.n);
      points[i] = [
        n,
        Math.round((Number(row.extra) / n) * 10) / 10,
        time(row.p50),
        Math.round(Number(row.ms_sum) / n),
        time(row.p90),
        Number(row.ms_max),
        visits.get(`${String(row.bucket)}|${String(row.name)}`) ?? 0,
      ];
    }
    return {
      span,
      unit,
      from: new Date(from).toISOString(),
      through: last === null ? null : new Date(last).toISOString(),
      buckets: buckets.length,
      sections,
      versions: this.sums('visit', buckets, 'app, version, release', "name = ''").map((row) => ({
        app: row.app,
        version: row.version,
        release: row.release,
        visits: row.n,
      })),
      ...(since === undefined ? {} : { since: new Date(since).toISOString() }),
    };
  }

  /** public.admin_page_speed's rows. */
  pageSpeed(days: number) {
    const buckets = this.window(days);
    const row = (kind: string, screen: string, r: Row) => ({
      kind,
      screen,
      metric: r.name,
      samples: r.n,
      visits: 0,
      p50_ms: time(r.p50),
      p90_ms: time(r.p90),
      max_ms: r.ms_max,
      failed: r.failed,
    });
    return [
      ...this.sums('load', buckets, 'name, page', "name <> 'opened'").map((r) =>
        row('load', String(r.page), r),
      ),
      ...this.sums('request', buckets, 'name').map((r) => row('request', '', r)),
    ];
  }

  /** public.admin_page_speed_trends' rows: by hour for a day, else by day. */
  trends(days: number) {
    let buckets = this.window(days);
    if (days === 1) {
      const until = (Math.floor(this.now / 3_600_000) + 1) * 3_600_000;
      buckets = Array.from({ length: 25 }, (_, i) => ({
        key: i,
        from: until - (25 - i) * 3_600_000,
        to: until - (24 - i) * 3_600_000,
      }));
    }
    const begins = new Map(
      buckets.map((b) => [b.key, typeof b.key === 'string' ? dayStart(b.key) : b.from]),
    );
    return this.sums(
      'load',
      buckets,
      'name, bucket',
      "name in ('first-paint', 'cards-after-tap')",
    ).map((r) => ({
      metric: r.name,
      bucket: new Date(begins.get(r.bucket ?? '') ?? 0).toISOString(),
      loads: r.n,
      p50_ms: time(r.p50),
      p90_ms: time(r.p90),
    }));
  }

  /** One line per `keys`: visits, opening, moving, requests. */
  private versionsBy(days: number, keys: string) {
    const buckets = this.window(days);
    const id = (r: Row) => JSON.stringify(keys.split(', ').map((key) => r[key] ?? null));
    const by = (rows: Row[]) => new Map(rows.map((r) => [id(r), r]));
    const opening = by(this.sums('load', buckets, keys, "name = 'first-paint'"));
    const cards = by(this.sums('load', buckets, keys, "name = 'cards-after-tap'"));
    const requests = by(this.sums('request', buckets, keys));
    const errors = by(this.sums('error', buckets, keys));
    return this.sums('visit', buckets, keys, "name = ''").map((r) => {
      const key = id(r);
      return {
        app: r.app ?? null,
        store: r.store ?? null,
        version: r.version ?? null,
        release: r.release ?? null,
        first_seen: new Date(Number(r.first_at)).toISOString(),
        last_seen: new Date(Number(r.last_at)).toISOString(),
        visits: r.n,
        opening_p50_ms: time(opening.get(key)?.p50),
        opening_p90_ms: time(opening.get(key)?.p90),
        cards_p50_ms: time(cards.get(key)?.p50),
        cards_p90_ms: time(cards.get(key)?.p90),
        requests: requests.get(key)?.n ?? 0,
        request_p50_ms: time(requests.get(key)?.p50),
        request_p90_ms: time(requests.get(key)?.p90),
        failed: requests.get(key)?.failed ?? 0,
        errors: errors.get(key)?.n ?? 0,
      };
    });
  }

  /**
   * public.admin_page_speed_by_release's rows, with the store apps' versions apart from the
   * website's releases (`store`), the newest first: 1.10 after 1.9.
   */
  byRelease(days: number) {
    const newest = (r: { version: Value; release: Value }) =>
      `${String(r.version ?? '')} ${String(r.release ?? '')}`;
    return this.versionsBy(days, 'store, version, release')
      .filter((r) => r.release !== null || r.version !== null)
      .sort((a, b) => newest(b).localeCompare(newest(a), 'en', { numeric: true }));
  }

  /** Each kind of app and its version (a store app's, else the web release). */
  versions(days: number) {
    return this.versionsBy(days, 'app, version, release');
  }

  /** Each page: how often it was opened, until its content showed, and what it asked for. */
  pages(days: number) {
    const buckets = this.window(days);
    const by = (rows: Row[]) => new Map(rows.map((r) => [String(r.page), r]));
    const shown = by(this.sums('load', buckets, 'page', "name like 'cards-after-%'"));
    const errors = by(this.sums('error', buckets, 'page'));
    const requests = this.sums('request', buckets, 'page, name').sort(
      (a, b) => Number(b.n) - Number(a.n),
    );
    return this.sums('load', buckets, 'page', "name = 'opened'")
      .sort((a, b) => Number(b.n) - Number(a.n))
      .map((r) => {
        const page = String(r.page);
        const its = requests.filter((a) => a.page === page);
        return {
          page,
          opened: r.n,
          shown_p50_ms: time(shown.get(page)?.p50),
          shown_p90_ms: time(shown.get(page)?.p90),
          errors: errors.get(page)?.n ?? 0,
          asked: its.reduce((sum, a) => sum + Number(a.n), 0),
          requests: its.slice(0, 25).map((a) => ({
            name: a.name,
            times: a.n,
            p50_ms: time(a.p50),
            p90_ms: time(a.p90),
            failed: a.failed,
          })),
        };
      });
  }

  /** public.admin_page_speed_failures' rows. */
  failures(days: number) {
    const buckets = this.window(days);
    const visits = new Map(
      this.sums('visit', buckets, 'name, detail', "name like 'failed:%'").map((r) => [
        `${String(r.name).slice(7)}|${String(r.detail)}`,
        Number(r.n),
      ]),
    );
    return this.sums('request', buckets, 'name, detail', "detail <> ''")
      .sort((a, b) => Number(b.n) - Number(a.n))
      .slice(0, 30)
      .map((r) => ({
        metric: r.name,
        failure: r.detail === '0' ? 'no connection' : r.detail,
        failed: r.n,
        visits: visits.get(`${String(r.name)}|${String(r.detail)}`) ?? 0,
        last_at: new Date(Number(r.last_at)).toISOString(),
      }));
  }

  /**
   * Alike red messages, or crashes, counted together, with the newest one's time since its page
   * opened and the requests just before it.
   */
  errors(days: number, shown: boolean) {
    const from = this.now - days * DAY;
    const keys = shown ? 'said, place, page' : 'kind, said, place';
    // With one max() and no other min or max, SQLite gives the other columns of that same row.
    const rows = this.sql
      .exec(
        `select ${keys}, count(*) as times, json_group_array(distinct page) as screens,
                json_group_array(distinct release) as releases,
                json_group_array(distinct app) as devices,
                json_group_array(distinct version) as versions,
                began as first_at, max(at) as last_at, after, before
           from (select *, min(at) over (partition by ${keys}) as began from errors
                  where at >= ? and kind ${shown ? '=' : '<>'} 'shown')
          group by ${keys} order by max(at) desc limit ${shown ? 200 : 100}`,
        from,
      )
      .toArray();
    const some = (value: Value | undefined, most = 99) =>
      (JSON.parse(String(value)) as (string | null)[]).filter((v) => v !== null).slice(0, most);
    return rows.map((r) => ({
      kind: shown ? 'shown' : r.kind,
      message: r.said,
      source: r.place,
      screen: shown ? r.page : null,
      times: r.times,
      screens: some(r.screens, 5),
      releases: some(r.releases, 5),
      devices: some(r.devices),
      app_versions: some(r.versions, 5),
      first_at: new Date(Number(r.first_at)).toISOString(),
      last_at: new Date(Number(r.last_at)).toISOString(),
      after_ms: r.after,
      before: JSON.parse(String(r.before)) as unknown,
    }));
  }
}
