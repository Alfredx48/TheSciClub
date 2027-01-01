import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SegmentPills } from '@/components/segment-pills';
import { SmallButton } from '@/routes/admin/controls';
import { FIELD, LABEL } from '@/routes/admin/experiments-section';
import { type ReadStats, readDatabase } from '@/routes/admin/read-stats';
import { seconds } from '@/routes/admin/speed-charts';
import { bucketLabel, type ChartUnit, DualAxisChart } from './dual-axis-chart';
import { DEVICE_NAMES, releaseTime } from './watch';

/**
 * Stats › App speed (the owner, 2026-12-05: "implement the charts that we can get from the
 * current logs … Ability to select the different surface, length of time"): three charts for
 * the whole app or one section, from the request logs the club already keeps, read by
 * public.admin_app_speed (20261205210000), which also says how requests become actions.
 *
 * 1. Traffic: page loads (any page opening or tap: the owner's unit, an "action" in the
 *    database) per bucket, left; RPCs per page load, right.
 * 2. Delay: median and average, left; 90th percentile and worst, right. The server's part of an
 *    action only: the logs have no connection or drawing time.
 * 3. Users: active users, left; page loads per user, right. Counted by sign-in session, so a
 *    member signed in on two devices counts twice.
 *
 * 30 days (the owner, 2026-12-10: "Can we add a 30 day view"): the logs are kept 7 days, so the
 * database keeps each finished day's numbers instead (public.app_speed_days, 20261210210000) and
 * says in `since` where they begin. A day from before that has no point, not a zero.
 *
 * Both 7 and 30 days are whole days ending with yesterday (the owner, 2026-12-12: "ignore the
 * current day, which is not complete and can skew the stats"; 20261215000000).
 *
 * One device, and at Cloudflare one app on it and one version (the owner, 2026-12-22): the
 * server's logs say only iPhone, Android or computer (20261223020000).
 */

type Span = 'hour' | '48h' | '7d' | '30d';
type Kind = 'phone' | 'tablet' | 'desktop' | 'iphone' | 'android' | 'computer';
/** Every device, all of a kind, or one app (a DEVICE_NAMES key). */
type Device = 'all' | `kind:${Kind}` | `app:${string}`;
type Section =
  | 'organizations'
  | 'all'
  | 'home'
  | 'peers'
  | 'chats'
  | 'events'
  | 'me'
  | 'notifications'
  | 'wheelies';

const SPANS: readonly (readonly [Span, string])[] = [
  ['hour', 'Last hour'],
  ['48h', '48 hours'],
  ['7d', '7 days'],
  ['30d', '30 days'],
];
const SECTIONS: readonly (readonly [Section, string])[] = [
  ['all', 'Whole app'],
  ['home', 'Home'],
  ['peers', 'Peers'],
  ['chats', 'Chats'],
  ['events', 'Events'],
  ['me', 'Me'],
  ['notifications', 'Notifications'],
  ['wheelies', 'Wheelie points'],
];

const POSTHOG_SECTIONS: typeof SECTIONS = [
  ...SECTIONS.filter(([id]) => id !== 'chats'),
  ['organizations', 'Organizations'],
];
const POSTHOG_DEVICES: typeof KINDS = [
  ['phone', 'Phone'],
  ['tablet', 'Tablet'],
  ['desktop', 'Computer'],
];
const KINDS: readonly (readonly [Kind, string])[] = [
  ['iphone', 'iPhone and iPad'],
  ['android', 'Android'],
  ['computer', 'Computer'],
];
/** An iPad is counted as an iPhone, as the server's logs do. */
const kindOf = (app: string) => (app.startsWith('ipad') ? 'iphone' : app.replace(/-.*/, ''));

/** An app that sent something in the time shown, with a store app's version or a web release. */
interface AppVersion {
  app: string;
  version: string | null;
  release: string | null;
}
const versionOf = (v: AppVersion) => v.version ?? v.release;

/** [actions, rpcs per action (PostHog counts loads of 2s or more here), median ms, average ms, p90 ms, worst ms, sessions], or none. */
type Point = [number, number, number, number, number, number, number] | null;

interface Speed {
  span: Span;
  unit: ChartUnit;
  from: string;
  through: string | null;
  /** 30 days only: where the kept days begin. */
  since?: string | null;
  buckets: number;
  sections: Partial<Record<Section, Point[]>>;
  /** Available builds from Cloudflare or PostHog. */
  versions?: AppVersion[];
}

const STEP_MS: Record<ChartUnit, number> = { minute: 60_000, hour: 3_600_000, day: 86_400_000 };
const PER: Record<ChartUnit, string> = { minute: 'minute', hour: 'hour', day: 'day' };

const whole = (n: number) => Math.round(n).toLocaleString('en-US');
/** The axis starts at a plain 0, not "0 ms". */
const axisTime = (ms: number) => (ms === 0 ? '0' : seconds(ms));
const tenth = (n: number) => (Math.round(n * 10) / 10).toLocaleString('en-US');

const HEADING = 'font-extrabold font-head text-[0.75rem] text-grey uppercase tracking-[0.13em]';
const CARD = 'rounded-[14px] border border-line bg-paper p-3';

function useAppSpeed(span: Span, device: Device, version: string, read: ReadStats, area?: Section) {
  const [answer, setAnswer] = useState<{ key: string; speed: Speed } | null>(null);
  const key = [span, device, version, area].join('|');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Only the newest read lands: a slow read for another span, or an older Refresh, is dropped.
  const latest = useRef(0);
  const load = useCallback(async () => {
    const ask = ++latest.current;
    setLoading(true);
    const [by, which] = device.split(':');
    const reply = await read('admin_app_speed', {
      p_span: span,
      ...(area ? { p_area: area } : {}),
      ...(by === 'kind' ? { p_device: which } : by === 'app' ? { p_app: which } : {}),
      ...(version === 'all' ? {} : { p_version: version }),
    });
    const failed = reply.error;
    if (ask !== latest.current) return;
    setLoading(false);
    if (failed) {
      setError(failed.message);
      return;
    }
    setError(null);
    setAnswer({ key, speed: reply.data as Speed });
  }, [key, span, device, version, read, area]);
  useEffect(() => {
    void load();
  }, [load]);
  return {
    speed: answer?.key === key ? answer.speed : null,
    // Still there to choose from while the next numbers are read.
    versions: answer?.speed.versions ?? [],
    error,
    loading,
    reload: load,
  };
}

const nameOf = (device: Device) => {
  const [by, which = ''] = device.split(':');
  if (by === 'app') return DEVICE_NAMES[which] ?? which;
  return [...KINDS, ...POSTHOG_DEVICES].find(([kind]) => kind === which)?.[1] ?? 'All devices';
};
const isOf = (device: Device, app: string) =>
  device === 'all' || device === `app:${app}` || device === `kind:${kindOf(app)}`;
const versionName = (version: string) =>
  version.includes('T') ? `Release ${releaseTime(version)}` : version;

/** Each kind of device, and the apps on it that sent something in the time shown. */
function DeviceChoice({
  kinds = KINDS,
  device,
  apps,
  onChange,
}: {
  device: Device;
  kinds?: typeof KINDS;
  apps: readonly string[];
  onChange: (next: Device) => void;
}) {
  // The one chosen stays in the list when another length of time has nothing from it.
  const chosen = device.startsWith('app:') ? [device.slice(4)] : [];
  const seen = new Set([...apps, ...chosen]);
  const known = Object.keys(DEVICE_NAMES).filter((app) => seen.has(app));
  return (
    <label className={LABEL}>
      Device
      <select
        className={FIELD}
        value={device}
        onChange={(e) => {
          onChange(e.target.value as Device);
        }}
      >
        <option value="all">All devices</option>
        {kinds.map(([kind, name]) => (
          <option key={kind} value={`kind:${kind}`}>
            {name}
          </option>
        ))}
        {known.length > 0 ? (
          <optgroup label="One app">
            {known.map((app) => (
              <option key={app} value={`app:${app}`}>
                {DEVICE_NAMES[app]}
              </option>
            ))}
          </optgroup>
        ) : null}
      </select>
    </label>
  );
}

/** A store app's versions and the website's releases, the newest first. */
function VersionChoice({
  version,
  versions,
  onChange,
}: {
  version: string;
  versions: readonly AppVersion[];
  onChange: (next: string) => void;
}) {
  const seen = new Set(versions.map(versionOf).filter((v) => v !== null));
  if (version !== 'all') seen.add(version);
  const newestFirst = [...seen].sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  return (
    <label className={LABEL}>
      App version
      <select
        className={FIELD}
        value={version}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      >
        <option value="all">All versions</option>
        {newestFirst.map((v) => (
          <option key={v} value={v}>
            {versionName(v)}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * `atCloudflare`: the same three charts from the club's own log (admin/cloudflare-stats.tsx,
 * the owner, 2026-12-21), where times are the phone's and a visit is one opening of the app.
 */
export function AppSpeed({
  read = readDatabase,
  atCloudflare = false,
  atPosthog = false,
}: {
  read?: ReadStats;
  atCloudflare?: boolean;
  atPosthog?: boolean;
}) {
  const [span, setSpan] = useState<Span>('hour');
  const [section, setSection] = useState<Section>('all');
  const [device, setDevice] = useState<Device>('all');
  const [version, setVersion] = useState('all');
  const { speed, versions, error, loading, reload } = useAppSpeed(
    span,
    device,
    version,
    read,
    atPosthog ? section : undefined,
  );
  const sections = atPosthog ? POSTHOG_SECTIONS : SECTIONS;
  const visits = atPosthog || atCloudflare;
  const loads = atPosthog ? 'Screen loads' : 'Page loads';

  const buckets = useMemo(() => {
    if (!speed) return [];
    const start = new Date(speed.from).getTime();
    return Array.from({ length: speed.buckets }, (_, i) =>
      // Days follow the calendar, not 24-hour steps, across a clock change.
      speed.unit === 'day'
        ? new Date(start + i * STEP_MS.day + 12 * 3_600_000).toISOString()
        : new Date(start + i * STEP_MS[speed.unit]).toISOString(),
    );
  }, [speed]);

  const points = speed?.sections[section] ?? [];
  const at = (k: number) => points.map((p) => (p ? (p[k] ?? null) : null));
  // A count is zero in a bucket with no actions, once the logs have been copied that far; a
  // time or a ratio has no value there, and its line breaks.
  const newest = speed?.through ? new Date(speed.through).getTime() : 0;
  const start = speed ? new Date(speed.from).getTime() : 0;
  // Two hours' leeway: a bucket's start is counted in 24-hour steps, a day off by an hour
  // across a clock change.
  const since = speed?.since ? new Date(speed.since).getTime() - 2 * 3_600_000 : 0;
  const count = (k: number) =>
    points.map((p, i) => {
      if (p) return p[k] ?? null;
      const from = start + i * STEP_MS[speed?.unit ?? 'minute'];
      return from >= since && from <= newest ? 0 : null;
    });
  // Said only while the 30 days are not all there yet: since when, and when they will be.
  const day = (ms: number) =>
    new Date(ms).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'America/Los_Angeles',
    });
  const savedFrom = speed?.since ? new Date(speed.since).getTime() : 0;
  const filling =
    device !== 'all' && !atCloudflare
      ? null
      : (span === '30d' || (atCloudflare && span === '7d')) && savedFrom > start + STEP_MS.day / 2
        ? // Noon of each day, so a clock change cannot move it to the day before.
          {
            since: day(savedFrom + STEP_MS.day / 2),
            full: day(savedFrom + (speed?.buckets ?? 30) * STEP_MS.day + STEP_MS.day / 2),
          }
        : null;
  const unit = speed?.unit ?? 'minute';
  const per = PER[unit];
  const through = speed?.through
    ? new Date(speed.through).toLocaleString('en-US', {
        weekday: 'short',
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'America/Los_Angeles',
      })
    : null;
  // A sign-in session under Stats; at Cloudflare, one opening of the app: nothing says who.
  const users = visits ? 'Visits' : 'Users';
  const label = [
    sections.find(([value]) => value === section)?.[1] ?? 'Whole app',
    ...(device === 'all' ? [] : [nameOf(device)]),
    ...(version === 'all' ? [] : [versionName(version)]),
  ].join(' · ');

  return (
    <section aria-labelledby="app-speed-heading" className="pt-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="app-speed-heading" className={HEADING}>
          How fast the app answers
        </h2>
        <SmallButton
          onClick={() => {
            void reload();
          }}
          disabled={loading}
        >
          {loading ? 'Loading…' : 'Refresh'}
        </SmallButton>
      </div>
      {atPosthog ? (
        <div className="mt-1 space-y-1 text-[0.8125rem] text-ink2 leading-[1.5]">
          <p>
            PostHog measures from opening a screen until its content appears. Each timed opening
            counts as one load. A visit groups activity in one session. Chats have no screen
            timings.
          </p>
          <p>
            Times are Pacific{through ? `, with the newest measurement at ${through}` : ''}. The
            last hour and 48 hours include the current interval. Daily charts end yesterday. Gaps
            mean no timings were recorded. Results can be reused for 30 seconds.
          </p>
          <details>
            <summary className="cursor-pointer font-semibold">What do the lines mean?</summary>
            <p>
              The dashed traffic line counts loads that took at least two seconds. The median is the
              middle load time. The 90th percentile is the time within which 9 in 10 loads finished.
              Worst is the longest wait.
            </p>
          </details>
        </div>
      ) : (
        <p className="mt-1 text-[0.8125rem] text-ink2 leading-[1.5]">
          {atCloudflare
            ? 'From members’ phones and computers, which send what they measured when the app is put away'
            : 'From the server’s request logs, copied every 8 hours'}
          {through ? ` (newest: ${through})` : ''}. Last hour is the hour up to the newest{' '}
          {atCloudflare ? 'entry' : 'copy'}. A page load is any page opening or tap, with the
          requests it sets off. Delay is{' '}
          {atCloudflare
            ? 'what the phone or computer waited, from the first request to the last answer, the member’s connection included, so it is longer than under Stats.'
            : 'the server’s part, from the first request to the last answer; members also wait for their connection and for the screen to draw.'}{' '}
          A break in a line is a time with nothing to measure, and the last minute or hour may still
          be filling. 7 days and 30 days are whole days and end with yesterday, so a day still
          filling does not skew the numbers.
          {atCloudflare
            ? ''
            : ' The logs go back 7 days, so the 30 days view is drawn from each day’s numbers, saved when the day ends.'}
        </p>
      )}
      <div className="mt-2">
        <p className="font-bold text-[0.75rem] text-ink">Time</p>
        <SegmentPills segments={SPANS} value={span} onChange={setSpan} className="py-[7px]" />
        <p className="mt-1 font-bold text-[0.75rem] text-ink">Section</p>
        <SegmentPills
          segments={sections}
          value={section}
          onChange={setSection}
          className="py-[7px]"
        />
        <div className="mt-1 grid gap-3 sm:grid-cols-2">
          <DeviceChoice
            kinds={atPosthog ? POSTHOG_DEVICES : KINDS}
            device={device}
            apps={atCloudflare ? versions.map((v) => v.app) : []}
            onChange={(next) => {
              setDevice(next);
              // Another device may never have had this version.
              setVersion('all');
            }}
          />
          {visits ? (
            <VersionChoice
              version={version}
              versions={atPosthog ? versions : versions.filter((v) => isOf(device, v.app))}
              onChange={setVersion}
            />
          ) : null}
        </div>
      </div>

      {error ? (
        <p
          role="alert"
          className="mt-3 rounded-[11px] border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-[0.8125rem] text-destructive leading-[1.45]"
        >
          {atPosthog ? 'Could not load PostHog data. ' : 'Could not read the logs: '}
          {error}
        </p>
      ) : null}

      {filling ? (
        <p className="mt-3 rounded-[11px] border border-line bg-paper px-3 py-2.5 text-[0.8125rem] text-ink2 leading-[1.45]">
          <b className="font-bold text-ink">
            {atCloudflare ? 'The first whole day is' : 'Daily numbers have been saved since'}{' '}
            {filling.since}.
          </b>{' '}
          Earlier days were never saved, so these charts start there and reach a full{' '}
          {speed?.buckets ?? 30} days around {filling.full}.
          {span === '30d' ? ' Until then, 7 days shows the same days larger.' : ''}
        </p>
      ) : null}

      {speed && !visits && device !== 'all' && unit === 'day' ? (
        <p className="mt-3 rounded-[11px] border border-line bg-paper px-3 py-2.5 text-[0.8125rem] text-ink2 leading-[1.45]">
          <b className="font-bold text-ink">One kind of device can be shown for 7 days at most.</b>{' '}
          The daily numbers saved before that put all devices together.
        </p>
      ) : null}

      {speed?.sections[section]?.every((p) => p === null) ? (
        <p className="mt-3 rounded-[11px] border border-line bg-paper px-3 py-2.5 text-[0.8125rem] text-ink2 leading-[1.45]">
          <b className="font-bold text-ink">{label}:</b>{' '}
          {atPosthog ? 'no timed screen loads for these filters.' : 'no page loads in this time.'}
        </p>
      ) : null}

      {speed ? (
        <div className="mt-3 space-y-3">
          <div className={CARD}>
            <DualAxisChart
              title={`1. Traffic · ${label}`}
              buckets={buckets}
              unit={unit}
              leftFormat={whole}
              rightFormat={atPosthog ? whole : tenth}
              series={[
                {
                  name: `${loads} per ${per}`,
                  side: 'left',
                  color: 'var(--chart-1)',
                  values: count(0),
                  format: whole,
                },
                {
                  name: atPosthog ? 'Loads taking 2 seconds or more' : 'RPCs per page load',
                  side: 'right',
                  color: 'var(--chart-2)',
                  dash: '5 4',
                  values: at(1),
                  format: atPosthog ? whole : tenth,
                },
              ]}
            />
          </div>
          <div className={CARD}>
            <DualAxisChart
              title={`2. Delay · ${label}`}
              buckets={buckets}
              unit={unit}
              leftFormat={axisTime}
              rightFormat={axisTime}
              series={[
                {
                  name: 'Median',
                  side: 'left',
                  color: 'var(--chart-1)',
                  values: at(2),
                  format: seconds,
                },
                {
                  name: 'Average',
                  side: 'left',
                  color: 'var(--chart-1)',
                  faded: true,
                  values: at(3),
                  format: seconds,
                },
                {
                  name: '90th percentile',
                  side: 'right',
                  color: 'var(--chart-2)',
                  dash: '5 4',
                  values: at(4),
                  format: seconds,
                },
                {
                  name: 'Worst',
                  side: 'right',
                  color: 'var(--chart-2)',
                  dash: '1.5 4',
                  faded: true,
                  values: at(5),
                  format: seconds,
                },
              ]}
            />
          </div>
          <div className={CARD}>
            <DualAxisChart
              title={`3. ${users} · ${label}`}
              buckets={buckets}
              unit={unit}
              leftFormat={whole}
              rightFormat={tenth}
              series={[
                {
                  name: visits ? 'Visits' : 'Active users',
                  side: 'left',
                  color: 'var(--chart-1)',
                  values: count(6),
                  format: whole,
                },
                {
                  name: `${loads} per ${visits ? 'visit' : 'user'}`,
                  side: 'right',
                  color: 'var(--chart-2)',
                  dash: '5 4',
                  values: points.map((p) => (p && p[6] > 0 ? p[0] / p[6] : null)),
                  format: tenth,
                },
              ]}
            />
          </div>
          <details className={CARD}>
            <summary className="min-h-11 cursor-pointer content-center font-semibold text-[0.8125rem] text-ink">
              The numbers, as a table
            </summary>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full text-left text-[0.75rem] tabular-nums">
                <thead className="text-grey">
                  <tr>
                    <th className="py-1 pr-3 font-semibold">{unit === 'day' ? 'Day' : 'Time'}</th>
                    <th className="py-1 pr-3 font-semibold">{loads}</th>
                    <th className="py-1 pr-3 font-semibold">
                      {atPosthog ? '2s or more' : 'RPCs each'}
                    </th>
                    <th className="py-1 pr-3 font-semibold">Median</th>
                    <th className="py-1 pr-3 font-semibold">Average</th>
                    <th className="py-1 pr-3 font-semibold">90th pct</th>
                    <th className="py-1 pr-3 font-semibold">Worst</th>
                    <th className="py-1 font-semibold">{users}</th>
                  </tr>
                </thead>
                <tbody>
                  {points.map((p, i) =>
                    p ? (
                      <tr key={buckets[i]} className="border-line border-t">
                        <td className="py-1 pr-3">{bucketLabel(buckets[i] ?? '', unit, true)}</td>
                        <td className="py-1 pr-3">{whole(p[0])}</td>
                        <td className="py-1 pr-3">{atPosthog ? whole(p[1]) : tenth(p[1])}</td>
                        <td className="py-1 pr-3">{seconds(p[2])}</td>
                        <td className="py-1 pr-3">{seconds(p[3])}</td>
                        <td className="py-1 pr-3">{seconds(p[4])}</td>
                        <td className="py-1 pr-3">{seconds(p[5])}</td>
                        <td className="py-1">{whole(p[6])}</td>
                      </tr>
                    ) : null,
                  )}
                </tbody>
              </table>
            </div>
          </details>
        </div>
      ) : loading ? (
        <p className="py-10 text-center text-[0.875rem] text-grey">
          {atPosthog ? 'Reading PostHog…' : 'Reading the logs…'}
        </p>
      ) : null}
    </section>
  );
}
