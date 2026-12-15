/**
 * Database load (the owner, 2026-12-03: "start tracking the RPC impact of changes", "estimate
 * RPC count impact before a change is pushed, so we can flag and figure out what is up", and
 * "put all these estimates on admin for everyone to see").
 *
 * A change's database calls come from changes.json (changes-lib, databaseCalls); how many
 * requests each endpoint took, in 6-hour stretches, from admin_request_counts. From the two:
 *
 *   - a released change: what its calls did since the release. A call nobody made before is
 *     new, and all its requests since are the change's. A call made before counts by how its
 *     share of all requests moved, applied to today's traffic, since club traffic rises and
 *     falls by the day on its own. Under a day after the release it is too early to tell.
 *   - a change on its way: a guess. A new call runs about as often as the busiest live call
 *     beside it in the code (an upper guess); one taken out saves what it takes now.
 *
 * What a change took away counts as much as what it added (the owner, 2026-12-14: "account for
 * RPCs that went away with each change"): a call it took out, one its entry says it replaced,
 * and one it left only as a fallback for a database without the newer function, which stops
 * once the migration is applied. Each saves what it took before.
 */

export interface DatabaseCall {
  /** As the request logs name it: rpc:<function> or table:<name>. */
  endpoint: string;
  kind: 'added' | 'removed' | 'replaced' | 'touched' | 'rewritten' | 'fallback';
  /** A fallback the change took off the main path: it stops once the migration is applied. */
  replaced?: boolean;
  /** Quoted names within a few lines of a new call. */
  near?: string[];
  /** Made inside a loop: once for each item. */
  perItem?: boolean;
  /** file:line. */
  at?: string;
}

export interface RequestCounts {
  /** When the first stretch starts. */
  from: string;
  hours: number;
  total: number[];
  endpoints: Record<string, number[]>;
}

export interface CallLoad {
  endpoint: string;
  /** What the figure is. */
  kind:
    | 'new'
    | 'more'
    | 'fewer'
    | 'taken out'
    | 'replaced'
    | 'now a fallback'
    | 'rewritten'
    | 'fallback';
  /** Extra requests a day it brings (less than nothing when it saves some). */
  perDay: number;
  /** How the figure was come by. */
  basis: string;
  perItem: boolean;
  /** A new call with no live call beside it: no figure to give. */
  unknown?: boolean;
  /** Measured only until then: a later release took the call out. */
  until?: string;
  at?: string | undefined;
}

export interface Load {
  /** Measured since its release, or guessed for a change not released yet. */
  how: 'measured' | 'estimated';
  /** Under a day of requests since its release: no figure yet. */
  tooEarly: boolean;
  perDay: number;
  /** Of all the club's requests a day. */
  share: number;
  calls: CallLoad[];
  flagged: boolean;
  /** New calls it could not guess at. */
  unknown: number;
  /** Measured: whole days of requests since its release. */
  days?: number;
  /** Saved a week after its release (admin_keep_change_load), and shown as saved since. */
  kept?: boolean;
}

/**
 * The request counts reach back 21 days and a change's calls are listed for 14, so a released
 * change's figure is saved once it has this many whole days of requests (the owner, 2026-12-03:
 * "keep a permanent record"), and shown as saved from then on.
 */
export const KEEP_AFTER_DAYS = 7;

/** A saved figure, as admin_change_loads gives it. */
export interface KeptLoad {
  change_key: string;
  sha: string;
  released_at: string;
  per_day: number;
  share: number;
  days: number;
  calls: CallLoad[];
}

/** A saved figure as a load to show. */
export function keptLoad(row: KeptLoad): Load {
  return {
    how: 'measured',
    tooEarly: false,
    perDay: row.per_day,
    share: row.share,
    calls: row.calls,
    // A call a later release took out adds nothing now (measureLoad).
    flagged:
      row.calls.some((call) => !call.until) &&
      (row.per_day >= FLAG_PER_DAY || row.share >= FLAG_SHARE) &&
      row.calls.reduce((sum, call) => sum + (call.until ? 0 : call.perDay), 0) >= FLAG_PER_DAY,
    unknown: 0,
    days: row.days,
    kept: true,
  };
}

/** The figure to save for a released change, once it has KEEP_AFTER_DAYS of requests. */
export function toKeep(
  change: { key: string; sha: string },
  releasedAt: string,
  load: Load,
): KeptLoad | null {
  if (load.how !== 'measured' || load.tooEarly || (load.days ?? 0) < KEEP_AFTER_DAYS) return null;
  return {
    change_key: change.key,
    sha: change.sha,
    released_at: releasedAt,
    per_day: load.perDay,
    share: load.share,
    days: load.days ?? KEEP_AFTER_DAYS,
    calls: load.calls.map((call) => ({ ...call, perDay: Math.round(call.perDay) })),
  };
}

const DAY = 86_400_000;
/** A change is flagged from this many extra requests a day, or this share of all of them. */
export const FLAG_PER_DAY = 200;
export const FLAG_SHARE = 0.01;

/** The stretches of an endpoint (or of all requests) from one moment to another, as a rate. */
function rate(counts: RequestCounts, series: number[] | undefined, from: number, to: number) {
  if (!series) return { requests: 0, days: 0 };
  const start = Date.parse(counts.from);
  const step = counts.hours * 3_600_000;
  let requests = 0;
  let slots = 0;
  series.forEach((n, i) => {
    const at = start + i * step;
    if (at >= from && at + step <= to + 1) {
      requests += n;
      slots += 1;
    }
  });
  return { requests, days: (slots * step) / DAY };
}

const perDayOf = (r: { requests: number; days: number }) => (r.days > 0 ? r.requests / r.days : 0);

/** The end of the last whole stretch: the newest is still filling. */
function lastWhole(counts: RequestCounts): number {
  const step = counts.hours * 3_600_000;
  return Date.parse(counts.from) + (counts.total.length - 1) * step;
}

/** An endpoint's requests a day over the last 7 days. */
export function liveRate(counts: RequestCounts, endpoint: string): number {
  const end = lastWhole(counts);
  return perDayOf(rate(counts, counts.endpoints[endpoint], end - 7 * DAY, end));
}

/**
 * A call the change takes away: taken out of the code, replaced as its entry says, or left only
 * as a fallback.
 */
export function goesAway(call: DatabaseCall): boolean {
  return (
    call.kind === 'removed' ||
    call.kind === 'replaced' ||
    (call.kind === 'fallback' && !!call.replaced)
  );
}

/** What a call taken away is listed as, and what is said of it. */
function away(call: DatabaseCall): { kind: CallLoad['kind']; note?: string } {
  if (call.kind === 'replaced')
    return { kind: 'replaced', note: "the change's entry says it replaces this call" };
  if (call.kind === 'fallback') {
    return { kind: 'now a fallback', note: 'stops once the newer function is in the database' };
  }
  return { kind: 'taken out' };
}

/** A quoted name as the live call it is, if it is one. */
function liveName(counts: RequestCounts, name: string): string | null {
  for (const endpoint of [`rpc:${name}`, `table:${name}`]) {
    if (counts.endpoints[endpoint]?.some((n) => n > 0)) return endpoint;
  }
  return null;
}

function finish(
  how: Load['how'],
  tooEarly: boolean,
  calls: CallLoad[],
  counts: RequestCounts,
): Load {
  // The sum of the rounded figures, so the list adds up to what the pill says.
  const perDay = calls.reduce((sum, call) => sum + Math.round(call.perDay), 0);
  const end = lastWhole(counts);
  const all = perDayOf(rate(counts, counts.total, end - 7 * DAY, end));
  const share = all > 0 ? perDay / all : 0;
  // A call a later release took out adds nothing now: not flagged for it.
  const still = calls.reduce((sum, call) => sum + (call.until ? 0 : Math.round(call.perDay)), 0);
  const stillShare = all > 0 ? still / all : 0;
  return {
    how,
    tooEarly,
    perDay,
    share,
    calls,
    unknown: calls.filter((call) => call.unknown).length,
    flagged:
      !tooEarly &&
      (still >= FLAG_PER_DAY ||
        stillShare >= FLAG_SHARE ||
        (how === 'estimated' && calls.some((c) => c.perItem))),
  };
}

/** What a change on its way to live will add: a guess from the calls beside its new ones. */
export function estimateLoad(calls: DatabaseCall[], counts: RequestCounts): Load | null {
  const out: CallLoad[] = [];
  for (const call of calls) {
    const now = liveRate(counts, call.endpoint);
    if (goesAway(call)) {
      if (now > 0) {
        out.push({
          endpoint: call.endpoint,
          kind: away(call).kind,
          perDay: -now,
          basis: [`${fmt(now)} a day today`, away(call).note].filter(Boolean).join('; '),
          perItem: false,
          at: call.at,
        });
      }
      continue;
    }
    if (call.kind === 'fallback') {
      out.push({
        endpoint: call.endpoint,
        kind: 'fallback',
        perDay: 0,
        basis: 'only while the database lacks the newer function',
        perItem: false,
        at: call.at,
      });
      continue;
    }
    // Still made, from fewer places or more: only the request logs can say how often.
    if (call.kind === 'touched') continue;
    if (call.kind === 'rewritten') {
      if (now > 0) {
        out.push({
          endpoint: call.endpoint,
          kind: 'rewritten',
          perDay: 0,
          basis: `same calls, ${fmt(now)} a day; each may cost more or less`,
          perItem: false,
        });
      }
      continue;
    }
    let beside: string | null = null;
    let best = 0;
    for (const name of call.near ?? []) {
      const endpoint = liveName(counts, name);
      if (!endpoint || endpoint === call.endpoint) continue;
      const r = liveRate(counts, endpoint);
      if (r > best) {
        best = r;
        beside = endpoint;
      }
    }
    out.push({
      endpoint: call.endpoint,
      kind: now > 0 ? 'more' : 'new',
      perDay: best,
      basis: beside
        ? `about as often as ${shortName(beside)} beside it (${fmt(best)} a day)`
        : 'no live call beside it to go by',
      ...(beside ? {} : { unknown: true }),
      perItem: call.perItem ?? false,
      at: call.at,
    });
  }
  return out.length > 0 ? finish('estimated', false, out, counts) : null;
}

/**
 * What else a release did to a released change's calls (change-log.tsx, loadOf): how many of the
 * changes released with it make each call, and when a later release took a call out.
 */
export interface MeasureContext {
  /** Endpoint → how many changes in its release list it (itself included). */
  sharedWith?: ReadonlyMap<string, number>;
  /** Endpoint → when a later release took it out of the app. */
  takenOutAt?: ReadonlyMap<string, string>;
}

/**
 * What a released change's calls did since its release, in requests a day (the owner,
 * 2026-12-08: the change log said changes added load that they had not):
 *
 *   - Counts, not shares. A release that cut a quarter of the club's requests made every call it
 *     left alone a bigger share, which read as more load.
 *   - Before is the week before the release, or from when the call was first made if that is
 *     later: a call a release or two earlier brought in is not counted from zero.
 *   - A call that changed for several changes released together is split between them, not
 *     counted in full for each.
 *   - A call a later release took out is measured only until then, and says so; what still
 *     comes is from copies of the app not yet updated.
 *   - A fallback is left out: it runs only while the database lacks the newer function.
 */
export function measureLoad(
  calls: DatabaseCall[],
  releasedAt: string,
  counts: RequestCounts,
  context: MeasureContext = {},
): Load | null {
  const at = Date.parse(releasedAt);
  const last = lastWhole(counts);
  const start = firstData(counts);
  // The stretch it was released in is neither before nor after.
  const step = counts.hours * 3_600_000;
  const after = start + Math.ceil((at - start) / step) * step;
  const before = start + Math.floor((at - start) / step) * step;
  const tooEarly = last - after < DAY;
  const weekBefore = Math.max(start, before - 7 * DAY);
  const out: CallLoad[] = [];
  const seen = new Set<string>();
  for (const call of calls) {
    if (seen.has(call.endpoint)) continue;
    seen.add(call.endpoint);
    const gone = goesAway(call);
    if (call.kind === 'fallback' && !gone) {
      out.push({
        endpoint: call.endpoint,
        kind: 'fallback',
        perDay: 0,
        basis: 'only while the database lacks the newer function',
        perItem: false,
        at: call.at,
      });
      continue;
    }
    const series = counts.endpoints[call.endpoint];
    // From when it was first made, if that is within the week before.
    const first = series ? series.findIndex((n) => n > 0) : -1;
    const firstAt = first < 0 ? before : Date.parse(counts.from) + first * step;
    const beforeFrom = Math.max(weekBefore, firstAt);
    const takenOut = context.takenOutAt?.get(call.endpoint);
    const outAt = takenOut !== undefined && !gone ? Date.parse(takenOut) : null;
    const until =
      outAt !== null && outAt > after ? start + Math.floor((outAt - start) / step) * step : last;
    const b = rate(counts, series, beforeFrom, before);
    const a = rate(counts, series, after, until);
    if (b.requests === 0 && a.requests === 0) continue;
    const shared = Math.max(1, context.sharedWith?.get(call.endpoint) ?? 1);
    const notes: string[] = [];
    if (shared > 1)
      notes.push(`split with the ${count(shared - 1, 'other change')} released with it`);
    if (until < last) notes.push(`until a later release took it out, ${day(until)}`);
    const tooShort = tooEarly || until - after < DAY;
    if (b.requests === 0) {
      out.push({
        endpoint: call.endpoint,
        kind: 'new',
        perDay: tooShort ? 0 : perDayOf(a) / shared,
        basis: ['not called before the release', ...notes].join('; '),
        perItem: call.perItem ?? false,
        ...(until < last ? { until: new Date(until).toISOString() } : {}),
        at: call.at,
      });
      continue;
    }
    const extra = tooShort ? 0 : (perDayOf(a) - perDayOf(b)) / shared;
    const note = gone ? away(call).note : undefined;
    if (note) notes.push(note);
    if (gone && call.kind !== 'fallback' && shared === 1 && perDayOf(a) >= 1) {
      notes.push('what still comes is from copies of the app not yet updated');
    }
    out.push({
      endpoint: call.endpoint,
      kind: gone
        ? away(call).kind
        : call.kind === 'rewritten' && Math.abs(extra) < 1
          ? 'rewritten'
          : extra >= 0
            ? 'more'
            : 'fewer',
      perDay: extra,
      basis: [
        `${fmt(perDayOf(b))} a day before${b.days < 7 ? ` (since it was first made, ${day(beforeFrom)})` : ''}, ${fmt(perDayOf(a))} since`,
        ...notes,
      ].join('; '),
      perItem: call.perItem ?? false,
      ...(until < last ? { until: new Date(until).toISOString() } : {}),
      at: call.at,
    });
  }
  return out.length > 0
    ? { ...finish('measured', tooEarly, out, counts), days: Math.floor((last - after) / DAY) }
    : null;
}

const count = (n: number, word: string) => `${String(n)} ${word}${n === 1 ? '' : 's'}`;
const day = (ms: number) =>
  new Date(ms).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'America/Los_Angeles',
  });

/** Whether the counts reach back far enough to say anything of a change released then. */
export function measurable(releasedAt: string, counts: RequestCounts): boolean {
  return Date.parse(releasedAt) > firstData(counts) + DAY;
}

/** When the first stretch with any request starts: the logs began on a day, not with the counts. */
function firstData(counts: RequestCounts): number {
  const first = counts.total.findIndex((n) => n > 0);
  return Date.parse(counts.from) + Math.max(0, first) * counts.hours * 3_600_000;
}

export const fmt = (n: number) => Math.round(Math.abs(n)).toLocaleString('en-US');
export const shortName = (endpoint: string) => endpoint.replace(/^(rpc|table):/, '');
export const signed = (n: number) => (Math.round(n) === 0 ? '±0' : `${n > 0 ? '+' : '−'}${fmt(n)}`);
export const percent = (share: number) => {
  const p = Math.abs(share) * 100;
  const shown = p >= 10 || p === 0 ? p.toFixed(0) : p >= 1 ? p.toFixed(1) : p.toFixed(2);
  return `${shown.replace(/\.0+$/, '')}%`;
};
