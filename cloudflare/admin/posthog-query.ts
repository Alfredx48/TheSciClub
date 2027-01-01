import { trialActions, trialControls, trialTrackedScreens } from '../../src/lib/trial-contract.ts';
import { journeys, retention } from './posthog-cohorts.ts';

const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(',');
const screen = 'properties.$pathname';
const session = 'properties.$session_id';
const view = "event = '$pageview'";
const failures = `event IN (${list(trialActions.filter((e) => e.endsWith('_failed')))})`;
const ready = "event = 'screen_ready'";
const ms = 'toFloat(properties.ms)';
const device = "properties.device IN ('phone','desktop','tablet')";
const path = `${screen} IN (${list(trialTrackedScreens)})`;
const release = "coalesce(nullIf(properties.release,''),'Unknown')";
export function reportQuery(section: string, qa: boolean, start: number, end: number) {
  const scope = `properties.env = 'tests' AND toString(properties.schema_version) = '1'
    AND properties.member = true AND properties.qa = ${qa ? 'true' : 'false'}`;
  if (section === 'journeys') return journeys(scope, start, end);
  if (section === 'retention') return retention(scope, start, end);
  const during = (since: number) =>
    `${scope} AND timestamp >= toDateTime(${since}) AND timestamp < toDateTime(${end})`;
  const range = during(start);
  const metric = (label: string, expression: string, where = range, kind = 'metric') =>
    `SELECT '${kind}' AS kind, '${label}' AS label, toFloat(${expression}) AS value FROM events WHERE ${where}`;
  const group = (kind: string, label: string, filter: string, expression = 'count()') =>
    `SELECT '${kind}' AS kind, toString(${label}) AS label, toFloat(${expression}) AS value FROM events WHERE ${range} AND ${filter} GROUP BY label`;
  const people = 'uniqExact(distinct_id)';
  const visits = `uniqExact(${session})`;
  const activity = [metric('Active people', people), metric('Visits', visits)];
  const utc = "toTimeZone(timestamp,'UTC')";
  let parts: string[];
  switch (section) {
    case 'live':
      parts = [
        ...[5, 15, 30].map((n) => metric(String(n), people, during(end - n * 60), 'active')),
        group('minute', `formatDateTime(${utc},'%H:%i')`, view),
        group('screen', screen, `${view} AND ${path}`),
        group('device', 'properties.device', device, people),
      ];
      break;
    case 'engagement':
      parts = [
        ...activity,
        ...[1, 7, 30].map((n, i) =>
          metric(['DAU', 'WAU', 'MAU'][i] ?? '', people, during(end - n * 86400)),
        ),
        `SELECT 'metric','Seconds per visit',avg(seconds) FROM (SELECT dateDiff('second',min(timestamp),max(timestamp)) AS seconds FROM events WHERE ${range} GROUP BY ${session})`,
        `SELECT 'metric','Returning people',toFloat(count()) FROM (SELECT distinct_id FROM events WHERE ${range} GROUP BY distinct_id HAVING ${visits}>1)`,
        group('feature', 'event', `event IN (${list(trialActions)})`),
        group('day', `toDate(${utc})`, '1=1', people),
        group('hour', `toHour(${utc})`, view),
        group('weekday', `toDayOfWeek(${utc})`, view),
      ];
      break;
    case 'heatmaps':
      parts = [
        group(
          'control',
          'properties.control_id',
          `event='$autocapture' AND properties.control_id IN (${list(trialControls)})`,
        ),
        group(
          'depth',
          screen,
          `event='$pageleave' AND ${path} AND properties.scroll_depth_pct IS NOT NULL AND properties.$pathname!='/peers'`,
          'avg(toFloat(properties.scroll_depth_pct))',
        ),
      ];
      break;
    case 'performance':
      parts = [
        group('speed', screen, `${ready} AND ${path}`, `avg(${ms})`),
        group('failure', 'event', failures),
        group('error', release, "event='$exception'"),
        group('release', release, ready, `avg(${ms})`),
        group('device', 'properties.device', `${ready} AND ${device}`, `avg(${ms})`),
      ];
      break;
    case 'insights':
      parts = [
        ...activity,
        metric('RSVPs', "countIf(event='rsvp_confirmed')"),
        metric('Errors', "countIf(event='$exception')"),
        metric('Failed actions', `countIf(${failures})`),
        metric('Home load (ms)', `avgIf(${ms},${ready} AND ${screen}='/home')`),
        metric('Empty searches', "countIf(event='search_empty')"),
      ];
      break;
    default:
      throw Error('Unknown report');
  }
  return `SELECT * FROM (${parts.join(' UNION ALL ')}) LIMIT 1000`;
}
