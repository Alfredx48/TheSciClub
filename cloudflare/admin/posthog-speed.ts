import { trialTrackedScreens } from './report-fields.ts';

const paths = {
  all: trialTrackedScreens,
  home: ['/home'],
  peers: ['/peers'],
  events: ['/events', '/events/:id'],
  me: ['/me'],
  notifications: ['/notifications'],
  wheelies: ['/wheelie-points'],
  organizations: ['/organizations'],
};
const windows = {
  hour: ['minute', 60, 60],
  '48h': ['hour', 48, 3600],
  '7d': ['day', 7, 86400],
  '30d': ['day', 30, 86400],
} as const;
const versionPattern = /^(?:20\d\d-\d\d-\d\dT\d\d:\d\d|\d+(?:\.\d+){1,3})$/;
const pacific = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// The chart labels days in Pacific time. Compare calendar dates in PostHog so
// a 23- or 25-hour day still occupies one point.
export function speedPlan(p: URLSearchParams, now: number) {
  const span = p.get('range') ?? '';
  const area = p.get('area') ?? 'all';
  const device = p.get('device') ?? 'all';
  const version = p.get('version') ?? 'all';
  if (
    !Object.hasOwn(windows, span) ||
    !Object.hasOwn(paths, area) ||
    !['all', 'phone', 'tablet', 'desktop'].includes(device) ||
    (version !== 'all' && (version.length > 32 || !versionPattern.test(version)))
  )
    return null;
  const [unit, buckets, step] = windows[span as keyof typeof windows];
  const daily = unit === 'day';
  const start = daily
    ? Date.parse(`${pacific.format(now * 1000)}T00:00:00Z`) / 1000 - buckets * step
    : (Math.floor(now / step) - buckets + 1) * step;
  const from = new Date(start * 1000).toISOString();
  const slot = daily
    ? `dateDiff('day',toDate('${from.slice(0, 10)}'),toDate(toTimeZone(timestamp,'America/Los_Angeles')))`
    : `floor((toUnixTimestamp(timestamp)-${start})/${step})`;
  const build = "coalesce(nullIf(properties.app_version,''),properties.release)";
  const filter = `event = 'screen_ready' AND properties.env='tests' AND properties.member=true
 AND toString(properties.schema_version)='1' AND properties.qa=${p.get('audience') === 'qa' ? 'true' : 'false'}
 AND timestamp >= toDateTime(${start}) AND timestamp < toDateTime(${now})
 AND properties.ms IS NOT NULL
 AND properties.$pathname IN (${paths[area as keyof typeof paths].map((path) => `'${path}'`).join(',')})
 ${daily ? `AND ${slot} >= 0 AND ${slot} < ${buckets}` : ''}
 ${device === 'all' ? '' : `AND properties.device='${device}'`}`;
  const ms = 'toFloat(properties.ms)';
  const sql = `SELECT ${slot} AS idx, count(), countIf(${ms} >= 2000), quantile(0.5)(${ms}), avg(${ms}),
 quantile(0.9)(${ms}), max(${ms}), uniqExact(properties.$session_id), max(toUnixTimestamp(timestamp))
 FROM events WHERE ${filter} ${version === 'all' ? '' : `AND ${build}='${version}'`} GROUP BY idx LIMIT 60`;
  const versions = `SELECT toString(${build}) AS build FROM events WHERE ${filter} GROUP BY build ORDER BY max(timestamp) DESC LIMIT 100`;
  return { span, area, device, version, from, unit, buckets, sql, versions };
}

export function speedData(
  plan: NonNullable<ReturnType<typeof speedPlan>>,
  rows: unknown,
  builds: unknown,
) {
  if (
    !Array.isArray(rows) ||
    !Array.isArray(builds) ||
    rows.length > plan.buckets ||
    builds.length > 100
  )
    throw Error('Invalid speed report');
  const points = Array<number[] | null>(plan.buckets).fill(null);
  let latest = 0;
  for (const row of rows as unknown[]) {
    if (
      !Array.isArray(row) ||
      row.length !== 9 ||
      !row.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0)
    )
      throw Error('Invalid point');
    const [index, ...values] = row as number[];
    if (index === undefined || !Number.isInteger(index) || index >= plan.buckets)
      throw Error('Invalid interval');
    latest = Math.max(latest, values.pop() ?? 0);
    points[index] = values;
  }
  const versions = [];
  for (const row of builds as unknown[]) {
    if (
      Array.isArray(row) &&
      typeof row[0] === 'string' &&
      row[0].length <= 32 &&
      versionPattern.test(row[0])
    )
      versions.push({ app: plan.device, version: row[0], release: null });
  }
  return {
    span: plan.span,
    unit: plan.unit,
    from: plan.from,
    buckets: plan.buckets,
    through: latest ? new Date(latest * 1000).toISOString() : null,
    sections: { [plan.area]: points },
    versions,
  };
}
