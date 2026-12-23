import { type ReactNode, useEffect, useState } from 'react';
import { SegmentPills } from '@/components/segment-pills';
import { type ReadStats, readDatabase } from '@/routes/admin/read-stats';
import { seconds } from '@/routes/admin/speed-charts';
import { andList, plainCrash, plainScreen } from './crash-words';
import { AppLink } from './invite-log';
import { type PlatformSpeedRow, ReleasePlatformSpeed } from './release-platform-speed';
import { getSupabase } from './supabase';

/**
 * The admin site's own screens (the owner, 2026-11-22): Health (the free plan, uptime and the
 * alerts), Crashes, Sent (emails and pushes) and Releases. Only here, never in the app's Admin
 * tab: admin/ is the admin site's alone (CLAUDE.md, "The admin site"). The reads are the
 * admin_* functions of 20261122090000, refused to anybody but an administrator.
 */

type Read<T> = { ok: true; value: T } | { ok: false; error: string; code?: string };

export async function call<T>(
  name: string,
  args: Record<string, unknown> = {},
  read: ReadStats = readDatabase,
): Promise<Read<T>> {
  try {
    const { data, error } = (await read(name, args)) as {
      data: T | null;
      error: { message: string; code: string } | null;
    };
    if (error) return { ok: false, error: error.message, code: error.code };
    return { ok: true, value: data as T };
  } catch (thrown) {
    return { ok: false, error: thrown instanceof Error ? thrown.message : String(thrown) };
  }
}

export function useRead<T>(load: () => Promise<Read<T>>, key: string): Read<T> | null {
  const [read, setRead] = useState<Read<T> | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` names what the read depends on.
  useEffect(() => {
    let live = true;
    setRead(null);
    void load().then((value) => {
      if (live) setRead(value);
    });
    return () => {
      live = false;
    };
  }, [key]);
  return read;
}

export const PERIODS = [
  ['1', '24 hours'],
  ['7', '7 days'],
  ['30', '30 days'],
] as const;

export function Heading({ children }: { children: ReactNode }) {
  return <h2 className="mt-5 mb-2 font-bold font-head text-[1rem] text-ink">{children}</h2>;
}

export function Note({ children }: { children: ReactNode }) {
  return <p className="text-[0.75rem] text-ink2 leading-[1.45]">{children}</p>;
}

export function Waiting<T>({
  read,
  children,
}: {
  read: Read<T> | null;
  children: (value: T) => ReactNode;
}) {
  if (read === null) return <p className="py-2 text-[0.8125rem] text-grey">Loading…</p>;
  if (!read.ok) {
    return (
      <p role="alert" className="py-2 text-[0.8125rem] text-destructive">
        Could not read it: {read.error}
      </p>
    );
  }
  return <>{children(read.value)}</>;
}

export const CARD = 'rounded-[14px] border border-line bg-paper px-3 py-2.5';

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/Los_Angeles',
  });
}

function size(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

interface PlanUsage {
  database_bytes: number;
  database_limit: number;
  files_bytes: number;
  files_limit: number;
  buckets: { bucket: string; bytes: number; files: number }[];
  tables: { table: string; bytes: number }[];
  connections: number;
  connections_limit: number;
  sent_bytes_month: number;
  sent_limit: number;
  members_active_month: number;
  active_limit: number;
}

function Meter({
  label,
  used,
  limit,
  shown,
  note,
}: {
  label: string;
  used: number;
  limit: number;
  shown: string;
  note?: string;
}) {
  const share = limit > 0 ? used / limit : 0;
  const tone = share >= 0.9 ? 'bg-destructive' : share >= 0.7 ? 'bg-amber-500' : 'bg-emphasis';
  return (
    <div className={CARD}>
      <div className="flex items-baseline justify-between gap-2 text-[0.8125rem]">
        <span className="font-semibold text-ink">{label}</span>
        <span className="tabular-nums text-ink2">{shown}</span>
      </div>
      <div aria-hidden="true" className="mt-1.5 h-2 overflow-hidden rounded-full bg-line">
        <div
          className={`h-full ${tone}`}
          style={{ width: `${String(Math.min(100, share * 100))}%` }}
        />
      </div>
      <p className="mt-1 text-[0.71875rem] text-grey">
        {Math.round(share * 100)}% of the free plan’s limit{note ? `. ${note}` : ''}
      </p>
    </div>
  );
}

interface Uptime {
  checks: number;
  failed: number;
  first_at: string | null;
  latest: { at: string; ok: boolean; ms: number | null; error: string | null } | null;
  hours: {
    hour: string;
    checks: number;
    failed: number;
    p50_ms: number | null;
    max_ms: number | null;
  }[];
  gaps: { from: string; to: string }[];
  alerts: { kind: string; opened_at: string; closed_at: string | null; detail: string | null }[];
}

const ALERT_NAMES: Record<string, string> = {
  app_down: 'App not answering',
  server_errors: 'Server errors',
  realtime_partitions: 'Live-update partition missing',
};

export function Health() {
  const [days, setDays] = useState('7');
  const plan = useRead(() => call<PlanUsage>('admin_plan_usage'), 'plan');
  const uptime = useRead(() => call<Uptime>('admin_uptime', { p_days: Number(days) }), days);

  return (
    <div>
      <Heading>The free plan</Heading>
      <Note>
        The live Supabase project is on the free plan. Past a limit, Supabase slows or stops the
        club, so these are worth watching as it grows.
      </Note>
      <Waiting read={plan}>
        {(p) => (
          <>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <Meter
                label="Database"
                used={p.database_bytes}
                limit={p.database_limit}
                shown={`${size(p.database_bytes)} of ${size(p.database_limit)}`}
              />
              <Meter
                label="Photos and files"
                used={p.files_bytes}
                limit={p.files_limit}
                shown={`${size(p.files_bytes)} of ${size(p.files_limit)}`}
              />
              <Meter
                label="Data sent this month"
                used={p.sent_bytes_month}
                limit={p.sent_limit}
                shown={`at least ${size(p.sent_bytes_month)} of ${size(p.sent_limit)}`}
                note="Only what the logs carry a size for, so the real figure is higher; Supabase’s Usage page has it exactly"
              />
              <Meter
                label="Connections now"
                used={p.connections}
                limit={p.connections_limit}
                shown={`${String(p.connections)} of ${String(p.connections_limit)}`}
              />
            </div>
            <p className="mt-2 text-[0.75rem] text-ink2">
              {p.members_active_month} members signed in this month (the free plan allows{' '}
              {p.active_limit.toLocaleString('en-US')}).
            </p>
            <details className="mt-2 text-[0.75rem] text-ink2">
              <summary className="min-h-11 cursor-pointer content-center font-semibold">
                What takes the space
              </summary>
              <ul className="mt-1 space-y-0.5">
                {p.buckets.map((b) => (
                  <li key={b.bucket}>
                    Photos in {b.bucket}: {size(b.bytes)} ({b.files} files)
                  </li>
                ))}
                {p.tables.map((t) => (
                  <li key={t.table}>
                    Table {t.table}: {size(t.bytes)}
                  </li>
                ))}
              </ul>
            </details>
          </>
        )}
      </Waiting>

      <Heading>Is the app up?</Heading>
      <Note>
        Supabase checks the app every 5 minutes. When it fails twice running, or the server’s errors
        pile up, every administrator gets a notification, and another when it is back.
      </Note>
      <SegmentPills segments={PERIODS} value={days} onChange={setDays} className="pt-1" />
      <Waiting read={uptime}>
        {(u) => (
          <>
            <p className="mt-1 text-[0.875rem] text-ink">
              {u.checks === 0 ? (
                'No checks yet: the first comes within 5 minutes.'
              ) : (
                <>
                  <strong>
                    {(((u.checks - u.failed) / u.checks) * 100).toFixed(u.failed ? 2 : 0)}% up
                  </strong>{' '}
                  ({u.checks} checks, {u.failed} failed)
                  {u.latest
                    ? `. Last: ${u.latest.ok ? 'answered' : 'failed'}${
                        u.latest.ms === null ? '' : ` in ${String(u.latest.ms)} ms`
                      }, ${when(u.latest.at)}.`
                    : ''}
                </>
              )}
            </p>
            <UptimeStrip hours={u.hours} />
            {u.gaps.length > 0 ? (
              <div className="mt-2">
                <p className="font-semibold text-[0.8125rem] text-ink">No checks at all</p>
                <Note>
                  The database or its scheduler was not running, so it could not check. That is
                  Supabase itself down.
                </Note>
                <ul className="mt-1 text-[0.75rem] text-ink2">
                  {u.gaps.map((g) => (
                    <li key={g.from}>
                      {when(g.from)} to {when(g.to)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p className="mt-3 font-semibold text-[0.8125rem] text-ink">Alerts</p>
            {u.alerts.length === 0 ? (
              <Note>None in this time.</Note>
            ) : (
              <ul className="mt-1 divide-y divide-line rounded-[12px] border border-line bg-paper text-[0.8125rem]">
                {u.alerts.map((a) => (
                  <li key={`${a.kind}-${a.opened_at}`} className="px-2.5 py-1.5">
                    <span className="font-semibold text-ink">{ALERT_NAMES[a.kind] ?? a.kind}</span>
                    <span className="block text-[0.75rem] text-ink2">
                      {when(a.opened_at)}
                      {a.kind === 'app_down' || a.kind === 'realtime_partitions'
                        ? a.closed_at
                          ? ` to ${when(a.closed_at)}`
                          : a.kind === 'app_down'
                            ? ', still not answering'
                            : ', still missing'
                        : ''}
                      {a.detail ? ` · ${a.detail}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Waiting>
    </div>
  );
}

/** One block an hour: green answered, red some failed, grey no checks. */
function UptimeStrip({ hours }: { hours: Uptime['hours'] }) {
  if (hours.length === 0) return null;
  return (
    <div className="mt-2">
      <div
        className="flex h-6 items-stretch gap-px overflow-hidden rounded-[6px]"
        aria-hidden="true"
      >
        {hours.map((h) => (
          <span
            key={h.hour}
            title={`${when(h.hour)}: ${String(h.checks - h.failed)} of ${String(h.checks)} answered${
              h.p50_ms === null ? '' : `, typically ${String(h.p50_ms)} ms`
            }`}
            className={`min-w-px flex-1 ${h.failed === 0 ? 'bg-emerald-500/80' : h.failed < h.checks ? 'bg-amber-500' : 'bg-destructive'}`}
          />
        ))}
      </div>
      <p className="mt-0.5 flex justify-between text-[0.6875rem] text-grey">
        <span>{when(hours[0]?.hour ?? '')}</span>
        <span>now</span>
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Crashes
// ---------------------------------------------------------------------------

interface CrashRow extends Lead {
  kind: string;
  message: string;
  source: string | null;
  times: number;
  screens: string[] | null;
  releases: string[] | null;
  devices: string[] | null;
  app_versions: string[] | null;
  first_at: string;
  last_at: string;
}

const CRASH_KINDS: Record<string, string> = {
  error: 'Something broke',
  promise: 'Something in the background failed',
  render: 'A screen failed to draw',
  database: 'The database refused',
};

export const DEVICE_NAMES: Record<string, string> = {
  'iphone-store-app': 'iPhone App Store app',
  'iphone-app': 'iPhone Home Screen app',
  iphone: 'iPhone Safari',
  'ipad-store-app': 'iPad App Store app',
  'ipad-app': 'iPad Home Screen app',
  ipad: 'iPad Safari',
  'android-store-app': 'Android Play Store app',
  'android-app': 'Android installed web app',
  android: 'Android browser',
  'computer-app': 'Computer installed web app',
  computer: 'Computer browser',
};

/** A release's build minute (UTC) in Pacific time. */
export const releaseTime = (release: string) =>
  new Date(`${release}Z`).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/Los_Angeles',
  });

/** A device's kind, and its versions where known: "iPhone App Store app 1.4 (52), release 11-22 00:40". */
export function deviceLine(
  device: string | null,
  release: string | null,
  appVersion: string | null,
  service: string | null = null,
): string {
  // Not told by the app yet; the service it is on still says which store app.
  if (!device && service === 'fcm') return 'Android Play Store app, version not known yet';
  if (!device && service?.startsWith('apns')) return 'iPhone App Store app, version not known yet';
  if (!device) return 'device not known yet';
  const name = DEVICE_NAMES[device] ?? device;
  const parts = [appVersion ? `${name} ${appVersion}` : name];
  if (release) parts.push(`release ${release.slice(5).replace('T', ' ')}`);
  return parts.join(', ');
}

/** The club's log at Cloudflare has it: when after the page was reached, and what came before. */
interface Lead {
  after_ms?: number | null;
  before?: [name: string, sent: number, answered: number, status: number][];
}

/** The newest one's moment, and the requests just before it, for whoever fixes it. */
function LeadUp({ of }: { of: Lead }) {
  if (of.after_ms == null) return null;
  const requests = of.before ?? [];
  return (
    <div className="mt-1 text-[0.71875rem] text-ink2 leading-[1.45]">
      The newest came {seconds(of.after_ms)} after its page was reached
      {requests.length ? ', after these requests:' : ', with no request before it.'}
      {requests.length ? (
        <ul className="font-mono text-ink">
          {requests.map(([name, sent, answered, status]) => (
            <li key={`${name}-${String(sent)}-${String(answered)}`}>
              {name} · {seconds(answered - sent)}
              {status >= 200 && status < 400
                ? ''
                : ` · ${status === 0 ? 'no connection' : `failed ${String(status)}`}`}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function Crashes({ read = readDatabase }: { read?: ReadStats }) {
  const [days, setDays] = useState('7');
  const crashes = useRead(
    () => call<CrashRow[]>('admin_app_errors', { p_days: Number(days) }, read),
    days,
  );
  return (
    <div>
      <Heading>The app’s crashes</Heading>
      <Note>
        What broke in members’ apps, alike ones counted together, newest first. Never who:
        addresses, ids and numbers are taken out on the phone before it is sent.
      </Note>
      <SegmentPills segments={PERIODS} value={days} onChange={setDays} className="pt-1" />
      <Waiting read={crashes}>
        {(all) => {
          const rows = all.filter((c) => c.kind !== 'shown');
          return rows.length === 0 ? (
            <p className="py-2 text-[0.8125rem] text-ink2">No crashes in this time.</p>
          ) : (
            <ul className="mt-1 space-y-2">
              {rows.map((c) => (
                <li key={`${c.kind}|${c.message}|${c.source ?? ''}`} className={CARD}>
                  <p className="flex items-baseline justify-between gap-2 text-[0.75rem]">
                    <span className="font-semibold text-ink2">{CRASH_KINDS[c.kind] ?? c.kind}</span>
                    <span className="font-bold tabular-nums text-ink">
                      {c.times} {c.times === 1 ? 'time' : 'times'}
                    </span>
                  </p>
                  <p className="mt-1 text-[0.875rem] text-ink leading-[1.45]">
                    {plainCrash(c.kind, c.message)}
                  </p>
                  <p className="mt-1 text-[0.8125rem] text-ink2 leading-[1.45]">
                    On {andList((c.screens ?? []).map(plainScreen)) || 'a screen not known'}, in the{' '}
                    {andList((c.devices ?? []).map((d) => DEVICE_NAMES[d] ?? d)) || 'app'}. Last{' '}
                    {when(c.last_at)}
                    {c.first_at !== c.last_at ? `, first ${when(c.first_at)}` : ''}.
                  </p>
                  <details className="mt-0.5">
                    {/* The whole line is pressed, and on a phone it is as tall as a finger needs. */}
                    <summary className="min-h-11 cursor-pointer content-center font-semibold text-[0.75rem] text-ink2 md:min-h-8">
                      Technical details
                    </summary>
                    <p className="break-words font-mono text-[0.75rem] text-ink">{c.message}</p>
                    <p className="mt-1 text-[0.71875rem] text-grey leading-[1.45]">
                      {c.source ? `${c.source} · ` : ''}
                      {(c.screens ?? []).join(', ') || 'no screen'}
                      <br />
                      Releases {(c.releases ?? []).map(releaseName).join('; ') || 'unknown'}
                      {c.app_versions?.length ? ` · app ${c.app_versions.join(', ')}` : ''}
                    </p>
                    <LeadUp of={c} />
                  </details>
                </li>
              ))}
            </ul>
          );
        }}
      </Waiting>
      <ShownErrors days={days} read={read} />
    </div>
  );
}

interface ShownRow extends Lead {
  message: string;
  source: string | null;
  screen: string | null;
  times: number;
  devices: string[] | null;
  app_versions: string[] | null;
  first_at: string;
  last_at: string;
}

/** The control that showed an error to a member (useShownError in the app). */
const SHOWN_WHERE: Record<string, string> = {
  photos: 'Adding photos',
  send: 'Sending',
  'red line': 'An error line',
};

/**
 * Errors the app showed members, not crashes (the owner, 2026-12-04: "We should have stats of
 * these errors in admin"), one card for each screen they appeared on ("log them with the screen
 * they appear on"): admin_shown_errors, 20261204200000.
 */
function ShownErrors({ days, read }: { days: string; read: ReadStats }) {
  const shown = useRead(
    () => call<ShownRow[]>('admin_shown_errors', { p_days: Number(days) }, read),
    days,
  );
  return (
    <>
      <h3 className="mt-5 font-bold font-head text-[0.9375rem] text-ink">Errors members saw</h3>
      <p className="mt-0.5 text-[0.8125rem] text-ink2 leading-[1.45]">
        Not crashes: what the app told a member went wrong, such as a photo that could not be added
        or a message that was not sent, by the screen it was on. Each is counted once a visit, and
        file names are removed. From the App Store and Play Store apps, the app’s version is shown
        too, so an error that only an old version shows stands out.
      </p>
      <Waiting read={shown}>
        {(rows) =>
          rows.length === 0 ? (
            <p className="py-2 text-[0.8125rem] text-ink2">
              No errors shown to members in this time.
            </p>
          ) : (
            <ul className="mt-1 space-y-2">
              {rows.map((c) => {
                const screen = c.screen ? plainScreen(c.screen) : 'a screen not known';
                return (
                  <li key={`${c.message}|${c.source ?? ''}|${c.screen ?? ''}`} className={CARD}>
                    <p className="flex items-baseline justify-between gap-2 text-[0.75rem]">
                      <span className="text-ink2">
                        <span className="font-bold text-ink">
                          {screen.charAt(0).toUpperCase() + screen.slice(1)}
                        </span>{' '}
                        · {(SHOWN_WHERE[c.source ?? ''] ?? c.source ?? 'shown').toLowerCase()}
                      </span>
                      <span className="font-bold tabular-nums text-ink">
                        {c.times} {c.times === 1 ? 'time' : 'times'}
                      </span>
                    </p>
                    <p className="mt-1 text-[0.875rem] text-ink leading-[1.45]">
                      “{c.message.replace(/<file>/g, '[file name]')}”
                    </p>
                    <p className="mt-1 text-[0.8125rem] text-ink2 leading-[1.45]">
                      In the {andList((c.devices ?? []).map((d) => DEVICE_NAMES[d] ?? d)) || 'app'}
                      {c.app_versions?.length ? `, version ${c.app_versions.join(', ')}` : ''}. Last{' '}
                      {when(c.last_at)}
                      {c.first_at !== c.last_at ? `, first ${when(c.first_at)}` : ''}.
                      {c.screen ? <span className="text-grey"> ({c.screen})</span> : null}
                    </p>
                    {c.after_ms == null ? null : (
                      <details className="mt-0.5">
                        <summary className="min-h-11 cursor-pointer content-center font-semibold text-[0.75rem] text-ink2 md:min-h-8">
                          What led to it
                        </summary>
                        <LeadUp of={c} />
                      </details>
                    )}
                  </li>
                );
              })}
            </ul>
          )
        }
      </Waiting>
    </>
  );
}

// ---------------------------------------------------------------------------
// Sent
// ---------------------------------------------------------------------------

interface Deliveries {
  by_outcome: { channel: string; kind: string | null; outcome: string; count: number }[];
  /** Pushes only; missing before 20261123020000. */
  by_device?: { device: string | null; outcome: string; count: number }[];
  latest: {
    /** Missing before 20261123150000. */
    id?: number;
    /** An email Resend can be asked about (admin-email). */
    readable?: boolean;
    at: string;
    channel: string;
    kind: string | null;
    outcome: string;
    reason: string | null;
    service: string | null;
    device?: string | null;
    release?: string | null;
    app_version?: string | null;
    /** Who it went to, if a member; missing before 20261217200000. */
    to_id?: string | null;
    to_name?: string | null;
    /** A push about a group's messages: the group. */
    about?: string | null;
  }[];
}

const GOOD = new Set(['sent', 'delivered']);

type Show = 'all' | 'failed' | 'push' | 'email';

const SHOW = [
  ['all', 'All'],
  ['failed', 'Did not arrive'],
  ['push', 'Pushes'],
  ['email', 'Emails'],
] as const satisfies readonly (readonly [Show, string])[];

/** The latest list, cut to what is asked for: failed emails and pushes, or emails only. */
function shown<T extends { channel: string; outcome: string }>(rows: T[], show: Show): T[] {
  if (show === 'failed') return rows.filter((r) => !GOOD.has(r.outcome));
  if (show === 'email') return rows.filter((r) => r.channel === 'email');
  if (show === 'push') return rows.filter((r) => r.channel === 'push');
  return rows;
}

/**
 * The list with each notification's pushes together: push-notify logs one notification's
 * pushes, to every member and device it went to, in one statement, so they share their time,
 * kind and group. One push alone stays a row of its own.
 */
export function bundled<
  T extends { channel: string; kind: string | null; at: string; about?: string | null },
>(rows: T[]): T[][] {
  const out: T[][] = [];
  const byKey = new Map<string, T[]>();
  for (const r of rows) {
    if (r.channel !== 'push') {
      out.push([r]);
      continue;
    }
    const key = `${r.kind ?? ''}|${r.about ?? ''}|${r.at}`;
    const same = byKey.get(key);
    if (same) same.push(r);
    else {
      const group = [r];
      byKey.set(key, group);
      out.push(group);
    }
  }
  return out;
}

/**
 * Why a push did not arrive, in plain words, from the reason push-notify logged
 * (supabase/functions/push-notify/index.ts, deliver). Null for one it does not know,
 * whose reason is shown as it is.
 */
export function pushWhy(reason: string | null, outcome: string): string | null {
  const r = reason ?? '';
  if (r === 'FCM credentials not set')
    return 'Android notifications are not set up on the server yet, so no Android phone gets them. They start once the club’s Android notification key is added.';
  if (r === 'APNs keys not set')
    return 'iPhone app notifications are not set up on the server, so no iPhone app gets them. They start once the club’s Apple keys are added.';
  if (r === 'VAPID keys not set')
    return 'Browser notifications are not set up on the server, so no browser gets them.';
  if (outcome === 'gone')
    return 'This device stopped taking the club’s notifications (the app was removed or notifications were turned off), so the club no longer sends to it. They come back when the member opens the app again with notifications on.';
  if (r === 'not a push address')
    return 'The device’s saved address is broken, so nothing could be sent.';
  if (r === 'FCM request failed') return 'Google’s notification service could not be reached.';
  if (r.startsWith('FCM answered'))
    return `Google’s notification service refused it (${r.slice(13)}).`;
  if (r.startsWith('Apple ')) return `Apple refused it (${r.slice(6)}).`;
  if (r.startsWith('answered '))
    return `The browser’s notification service refused it (${r.slice(9)}).`;
  return null;
}

const PUSH_KINDS: Record<string, string> = {
  admin_alert: 'admin alert',
  direct: 'direct message',
  group: 'group message',
  reply: 'reply',
  reply_participant: 'reply in a topic',
  like: 'like',
  reaction: 'reaction',
  mention: 'mention',
  introduction: 'introduction',
  group_add: 'added to a group',
  report: 'report',
  invite_joined: 'invite joined',
  invite_request: 'invite request',
  organization_request: 'organization request',
  join_request: 'request to join',
  event_reminder: 'event reminder',
  event_starting: 'event starting',
  event_followup: 'after an event',
  calendar_invite: 'calendar invite',
  important: 'important post',
  event_join_request: 'request to join an event',
  staff_verified: 'staff verified',
  event_changed: 'event changed',
  check_in_reminder: 'check-in reminder',
  event_notice: 'event notice',
  org_events: "an organization's events",
  profile_reminder: 'profile reminder',
};

interface SentEmail {
  subject: string | null;
  from: string | null;
  at: string | null;
  last_event: string | null;
  html: string | null;
  text: string | null;
}

async function readEmail(id: number): Promise<Read<SentEmail>> {
  try {
    const supabase = getSupabase();
    const { data } = await supabase.auth.getSession();
    const response = await fetch(
      `${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/admin-email`,
      {
        method: 'POST',
        headers: {
          apikey: import.meta.env.VITE_SUPABASE_ANON_KEY as string,
          Authorization: `Bearer ${data.session?.access_token ?? ''}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id }),
      },
    );
    const body = (await response.json()) as SentEmail & { error?: string };
    if (!response.ok)
      return { ok: false, error: body.error ?? `Answered ${String(response.status)}` };
    return { ok: true, value: body };
  } catch (thrown) {
    return { ok: false, error: thrown instanceof Error ? thrown.message : String(thrown) };
  }
}

/** What an email said, from Resend; codes and one-time links hidden (admin-email). */
function EmailMessage({ id }: { id: number }) {
  const read = useRead(() => readEmail(id), String(id));
  return (
    <div className="mt-2">
      <Waiting read={read}>
        {(e) => (
          <>
            <p className="font-semibold text-ink">{e.subject ?? '(no subject)'}</p>
            <p className="text-[0.71875rem] text-grey">
              {[e.from, e.at ? when(e.at) : null].filter(Boolean).join(' · ')}
            </p>
            {e.html ? (
              <iframe
                title={e.subject ?? 'The email'}
                sandbox=""
                srcDoc={e.html}
                className="mt-2 h-[28rem] w-full rounded-[10px] border border-line bg-white"
              />
            ) : (
              <pre className="mt-2 whitespace-pre-wrap break-words rounded-[10px] border border-line p-2 font-sans text-[0.78125rem] text-ink">
                {e.text ?? '(empty)'}
              </pre>
            )}
            <p className="mt-1 text-[0.71875rem] text-grey">
              Sign-in codes and one-time links are hidden; pictures are not loaded.
            </p>
          </>
        )}
      </Waiting>
    </div>
  );
}

interface ClicksByKind {
  kind: string;
  sent: number;
  clicked: number;
  clicks: number;
  guestClicks: number;
  joined: number;
  active: number;
  notifications: number;
  install: number;
}

/** What each kind of email is called here. */
const EMAIL_KINDS: Record<string, string> = {
  invite: 'Invite',
  event_invite: 'Event invite',
  member_event_invite: 'Event invite to a member',
  notification: 'Notification',
  roundup: 'Roundup',
  reminder: 'Event reminder',
  waiting: 'Waiting messages',
  event_change: 'Event changed',
  calendar_reply: 'Calendar reply',
};

/** Emails that only go to people who are members already: nobody can join from one. */
const TO_MEMBERS = new Set([
  'notification',
  'roundup',
  'reminder',
  'waiting',
  'event_change',
  'member_event_invite',
  'calendar_reply',
]);

/** A count with its share of the emails sent under it. */
function Share({ n, of }: { n: number; of: number }) {
  return (
    <>
      <span className={n === 0 ? 'text-grey' : undefined}>{n}</span>
      {of > 0 ? (
        <span className="block text-[0.6875rem] text-grey">{Math.round((n / of) * 100)}%</span>
      ) : null}
    </>
  );
}

/**
 * Clicks on the links in the club's emails, by kind (the owner, 2026-12-03:
 * "track clicks on all the e-mails … if that click resulted in activity,
 * turning notifications on, or clicking the nudge to install the app";
 * admin_email_clicks, 20261203110000). Each email's links carry its own code,
 * so a click is that email's, a guest's included. What it led to is what the
 * person did in the 24 hours after it.
 */
function EmailClicks({ days }: { days: string }) {
  const read = useRead(
    () => call<ClicksByKind[]>('admin_email_clicks', { p_days: Number(days) }),
    `clicks|${days}`,
  );
  // Not there yet: a database before 20261203110000.
  if (read && !read.ok && read.code === 'PGRST202') return null;
  const head = 'whitespace-nowrap px-2 py-1.5 text-right align-bottom font-semibold text-ink2';
  const cell = 'px-2 py-1.5 text-right align-top tabular-nums';
  return (
    <>
      <p className="mt-3 font-semibold text-[0.8125rem] text-ink">Clicks on emails</p>
      <Waiting read={read}>
        {(rows) =>
          rows.length === 0 ? (
            <Note>No emails with counted links in this time yet.</Note>
          ) : (
            <>
              <div className="mt-1 overflow-x-auto rounded-[12px] border border-line bg-paper">
                <table className="w-full text-[0.78125rem]">
                  <thead>
                    <tr>
                      <th className="px-2 py-1.5 text-left align-bottom font-semibold text-ink2">
                        Email
                      </th>
                      <th className={head}>Sent</th>
                      <th className={head}>Clicked</th>
                      <th className={head}>Joined</th>
                      <th className={head}>Active</th>
                      <th className={head}>
                        Alerts
                        <span className="block">on</span>
                      </th>
                      <th className={head}>
                        Get the
                        <span className="block">app</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.kind} className="border-line border-t">
                        <td className="whitespace-nowrap px-2 py-1.5 align-top text-ink">
                          {EMAIL_KINDS[r.kind] ?? r.kind.replace(/_/g, ' ')}
                        </td>
                        <td className={`${cell} font-bold`}>{r.sent}</td>
                        <td className={cell}>
                          <Share n={r.clicked} of={r.sent} />
                          {r.guestClicks > 0 ? (
                            <span className="block whitespace-nowrap text-[0.6875rem] text-grey">
                              {r.guestClicks === 1
                                ? '1 guest click'
                                : `${String(r.guestClicks)} guest clicks`}
                            </span>
                          ) : null}
                        </td>
                        <td className={cell}>
                          {TO_MEMBERS.has(r.kind) ? (
                            <span className="text-grey">–</span>
                          ) : (
                            <Share n={r.joined} of={r.sent} />
                          )}
                        </td>
                        <td className={cell}>
                          <Share n={r.active} of={r.sent} />
                        </td>
                        <td className={cell}>
                          <Share n={r.notifications} of={r.sent} />
                        </td>
                        <td className={cell}>
                          <Share n={r.install} of={r.sent} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-1">
                <Note>
                  Clicked: emails with at least one link clicked, by the member or, before they
                  joined, by a guest (the guest click line under the number counts those). The other
                  columns count emails whose click was followed within 24 hours by joining; activity
                  (a message, a post, a reaction to a message or an RSVP); turning notifications on
                  (Alerts on); or a tap on the nudge to get the app. Percentages are of the emails
                  sent; – means it cannot happen, as those emails go to members. Sign-in codes are
                  not counted: their links only sign in. Opens are not tracked.
                </Note>
              </div>
            </>
          )
        }
      </Waiting>
    </>
  );
}

interface TapsByKind {
  kind: string;
  sent: number;
  tapped: number;
  wrote: number;
  active: number;
}

/**
 * Taps on pushed notifications, by kind (the owner, 2026-12-09: "how many of
 * the notifications were tapped on to return to the club and which taps
 * resulted in activity"; admin_push_taps, 20261209120000). A member's devices
 * pushed together are one notification; a tap is the latest one's of its
 * kind. What it led to is what the member did within the hour.
 */
function PushTaps({ days }: { days: string }) {
  const read = useRead(
    () => call<TapsByKind[]>('admin_push_taps', { p_days: Number(days) }),
    `taps|${days}`,
  );
  // Not there yet: a database before 20261209120000.
  if (read && !read.ok && read.code === 'PGRST202') return null;
  const head = 'whitespace-nowrap px-2 py-1.5 text-right align-bottom font-semibold text-ink2';
  const cell = 'px-2 py-1.5 text-right align-top tabular-nums';
  return (
    <>
      <p className="mt-3 font-semibold text-[0.8125rem] text-ink">Taps on notifications</p>
      <Waiting read={read}>
        {(rows) =>
          rows.length === 0 ? (
            <Note>No notifications counted in this time yet.</Note>
          ) : (
            <>
              <div className="mt-1 overflow-x-auto rounded-[12px] border border-line bg-paper">
                <table className="w-full text-[0.78125rem]">
                  <thead>
                    <tr>
                      <th className="px-2 py-1.5 text-left align-bottom font-semibold text-ink2">
                        Notification
                      </th>
                      <th className={head}>Sent</th>
                      <th className={head}>Tapped</th>
                      <th className={head}>Wrote</th>
                      <th className={head}>Active</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const name = PUSH_KINDS[r.kind] ?? r.kind.replace(/_/g, ' ');
                      return (
                        <tr key={r.kind} className="border-line border-t">
                          <td className="px-2 py-1.5 align-top text-ink">
                            {name.charAt(0).toUpperCase() + name.slice(1)}
                          </td>
                          <td className={`${cell} font-bold`}>{r.sent}</td>
                          <td className={cell}>
                            <Share n={r.tapped} of={r.sent} />
                          </td>
                          <td className={cell}>
                            <Share n={r.wrote} of={r.sent} />
                          </td>
                          <td className={cell}>
                            <Share n={r.active} of={r.sent} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="mt-1">
                <Note>
                  Sent: notifications that reached a phone or computer; one sent to several of a
                  member's devices counts once. Tapped: the member tapped or clicked it and came
                  into the club. Wrote: the member sent a message, post or reply within an hour of
                  the tap. Active: within that hour, any of those, a reaction to a message or an
                  RSVP. The window is an hour, not the 24 hours used for emails, because a tap opens
                  the club straight away. Percentages are of the notifications sent. Notifications
                  sent before taps were counted are left out.
                </Note>
              </div>
            </>
          )
        }
      </Waiting>
    </>
  );
}

interface EmailClicksOf {
  id: number;
  clicks: number;
  guestClicks: number;
  ledTo: string[];
}

/** What a click on an email led to, in words (admin_sent_email_clicks). */
const LED_TO: Record<string, string> = {
  joined: 'joined',
  wrote: 'wrote a message or post',
  reacted: 'reacted to a message',
  answered: 'RSVPed to an event',
  notifications: 'turned notifications on',
  install: 'tapped Get the app',
};

function inWords(list: string[]): string {
  if (list.length <= 1) return list.join('');
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1] ?? ''}`;
}

/** One email in the list: whether it was clicked, and what followed in 24 hours. */
function ClickLine({ of }: { of: EmailClicksOf | undefined }) {
  // An email without counted links (a sign-in code), or a database before 20261209120000.
  if (!of) return null;
  const line =
    of.clicks === 0
      ? 'Not clicked'
      : `Clicked${of.clicks === 1 ? '' : ` ${String(of.clicks)} times`}${
          of.guestClicks === of.clicks ? ' by a guest, not signed in' : ''
        }${
          of.ledTo.length > 0
            ? ` · then ${inWords(of.ledTo.map((o) => LED_TO[o] ?? o))} within 24 hours`
            : of.guestClicks === of.clicks
              ? ''
              : ' · nothing else within 24 hours'
        }`;
  return (
    <span className={`block text-[0.71875rem] ${of.clicks > 0 ? 'text-ink2' : 'text-grey'}`}>
      {line}
    </span>
  );
}

type Delivered = Deliveries['latest'][number];

/** Who an email or push went to: the member, linked to their profile, or why nobody is named. */
function MemberName({ r }: { r: Delivered }) {
  if (r.to_id && r.to_name)
    return (
      <AppLink
        to={`/peers/${encodeURIComponent(r.to_id)}`}
        className="font-semibold text-action underline underline-offset-2"
      >
        {r.to_name}
      </AppLink>
    );
  return (
    <>
      {r.channel === 'email'
        ? 'someone who is not a member yet'
        : 'a member not recorded (pushes before 9 December)'}
    </>
  );
}

/** One notification's pushes to several members: how they went, why some did not, and who. */
function PushBundle({
  rows,
  open,
  onToggle,
}: {
  rows: Delivered[];
  open: boolean;
  onToggle: () => void;
}) {
  const first = rows[0];
  if (!first) return null;
  const outcomes = new Map<string, number>();
  const whys = new Map<string, number>();
  for (const r of rows) {
    outcomes.set(r.outcome, (outcomes.get(r.outcome) ?? 0) + 1);
    const why = pushWhy(r.reason, r.outcome) ?? (GOOD.has(r.outcome) ? null : r.reason);
    if (why) whys.set(why, (whys.get(why) ?? 0) + 1);
  }
  const members = new Set(rows.map((r, i) => r.to_id ?? `unknown-${String(i)}`)).size;
  // Those that did not arrive first, then by name.
  const people = [...rows].sort(
    (a, b) =>
      Number(GOOD.has(a.outcome)) - Number(GOOD.has(b.outcome)) ||
      (a.to_name ?? '').localeCompare(b.to_name ?? ''),
  );
  return (
    <>
      <span className="text-ink">
        Push: {PUSH_KINDS[first.kind ?? ''] ?? first.kind ?? ''}
        {first.about ? ` in ${first.about}` : ''}
      </span>
      <span className="block">
        {[...outcomes].map(([outcome, n], i) => (
          <span key={outcome}>
            {i > 0 ? ' · ' : ''}
            <span
              className={
                GOOD.has(outcome) ? 'font-semibold text-ink' : 'font-semibold text-destructive'
              }
            >
              {n} {outcome}
            </span>
          </span>
        ))}
      </span>
      <span className="block text-[0.75rem] text-ink">
        For {members === 1 ? '1 member' : `${String(members)} members`}
        {rows.length > members ? ` (${String(rows.length)} devices)` : ''}
      </span>
      {[...whys].map(([why, n]) => (
        <span key={why} className="block text-[0.75rem] text-ink">
          <span className="font-semibold">
            Why {n === rows.length ? 'none arrived' : `${String(n)} did not arrive`}:
          </span>{' '}
          {why}
        </span>
      ))}
      <span className="block text-[0.71875rem] text-grey">{when(first.at)}</span>
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="inline-flex min-h-11 items-center text-left font-semibold text-[0.75rem] text-action underline underline-offset-2"
      >
        {open ? 'Hide members' : `Show members (${String(members)})`}
      </button>
      {open ? (
        <ul className="divide-y divide-line border-line border-t">
          {people.map((r, i) => (
            <li key={`${r.to_id ?? ''}-${String(i)}`} className="py-1 text-[0.75rem] text-ink">
              <MemberName r={r} />{' '}
              <span
                className={
                  GOOD.has(r.outcome) ? 'font-semibold text-ink2' : 'font-semibold text-destructive'
                }
              >
                {r.outcome}
              </span>
              <span className="block text-[0.71875rem] text-grey">
                {deviceLine(r.device ?? null, r.release ?? null, r.app_version ?? null, r.service)}
                {r.reason ? ` · ${r.reason}` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

export function Sent() {
  const [days, setDays] = useState('7');
  const [typed, setTyped] = useState('');
  const [email, setEmail] = useState('');
  const [open, setOpen] = useState<number | null>(null);
  const [show, setShow] = useState<Show>('all');
  const [openBundle, setOpenBundle] = useState<string | null>(null);
  const read = useRead(
    () => call<Deliveries>('admin_deliveries', { p_days: Number(days), p_email: email || null }),
    `${days}|${email}`,
  );
  const emailIds =
    read?.ok === true
      ? read.value.latest.flatMap((r) =>
          r.channel === 'email' && r.id !== undefined ? [r.id] : [],
        )
      : [];
  const clicksRead = useRead(
    () =>
      emailIds.length === 0
        ? Promise.resolve<Read<EmailClicksOf[]>>({ ok: true, value: [] })
        : call<EmailClicksOf[]>('admin_sent_email_clicks', { p_ids: emailIds }),
    emailIds.join(','),
  );
  const clicksOf = new Map((clicksRead?.ok ? clicksRead.value : []).map((c) => [c.id, c]));

  return (
    <div>
      <Heading>What was emailed and pushed</Heading>
      <Note>
        Every notification the club pushed and every email it sent (sign-in codes, invites,
        reminders), and what became of them. Emails are reported by Resend, so a bounce shows here
        with its reason. Each one below names who it was for (a group's notification, once opened),
        and a push that did not arrive says why. Addresses are never kept: to check one, type it
        below.
      </Note>
      <SegmentPills segments={PERIODS} value={days} onChange={setDays} className="pt-1" />
      <form
        className="mt-1 flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setEmail(typed.trim());
        }}
      >
        <label className="flex min-w-[14rem] flex-1 flex-col text-[0.75rem] text-ink2">
          Did an email reach…
          <input
            type="email"
            value={typed}
            placeholder="someone@example.com"
            onChange={(event) => {
              setTyped(event.target.value);
            }}
            className="mt-0.5 min-h-11 rounded-[10px] border border-line bg-paper px-2 text-[0.875rem] text-ink"
          />
        </label>
        <button
          type="submit"
          className="min-h-11 rounded-full bg-action px-4 font-bold text-[0.8125rem] text-white"
        >
          Look
        </button>
        {email ? (
          <button
            type="button"
            onClick={() => {
              setTyped('');
              setEmail('');
            }}
            className="min-h-11 px-2 font-semibold text-[0.8125rem] text-ink2 underline underline-offset-2"
          >
            Everybody
          </button>
        ) : null}
      </form>
      <Waiting read={read}>
        {(d) => (
          <>
            {email ? null : (
              <>
                <PushTaps days={days} />
                <EmailClicks days={days} />
                <p className="mt-3 font-semibold text-[0.8125rem] text-ink">Delivery, by subject</p>
                {d.by_outcome.length === 0 ? (
                  <Note>Nothing recorded in this time yet.</Note>
                ) : (
                  <div className="mt-1 overflow-x-auto rounded-[12px] border border-line bg-paper">
                    <table className="w-full text-[0.78125rem]">
                      <tbody>
                        {d.by_outcome.map((r) => (
                          <tr
                            key={`${r.channel}|${r.kind ?? ''}|${r.outcome}`}
                            className="border-line border-t first:border-t-0"
                          >
                            <td className="px-2 py-1.5 text-ink2">
                              {r.channel === 'push' ? 'Push' : 'Email'}
                            </td>
                            <td className="px-2 py-1.5 text-ink">
                              {r.channel === 'push'
                                ? (PUSH_KINDS[r.kind ?? ''] ?? r.kind?.replace(/_/g, ' '))
                                : r.kind}
                            </td>
                            <td
                              className={`px-2 py-1.5 ${GOOD.has(r.outcome) ? 'text-ink2' : 'font-semibold text-destructive'}`}
                            >
                              {r.outcome}
                            </td>
                            <td className="px-2 py-1.5 text-right font-bold tabular-nums">
                              {r.count}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {d.by_device?.length ? (
                  <>
                    <p className="mt-3 font-semibold text-[0.8125rem] text-ink">Pushes by device</p>
                    <div className="mt-1 overflow-x-auto rounded-[12px] border border-line bg-paper">
                      <table className="w-full text-[0.78125rem]">
                        <tbody>
                          {d.by_device.map((r) => (
                            <tr
                              key={`${r.device ?? ''}|${r.outcome}`}
                              className="border-line border-t first:border-t-0"
                            >
                              <td className="px-2 py-1.5 text-ink">
                                {r.device ? (DEVICE_NAMES[r.device] ?? r.device) : 'Not known yet'}
                              </td>
                              <td
                                className={`px-2 py-1.5 ${GOOD.has(r.outcome) ? 'text-ink2' : 'font-semibold text-destructive'}`}
                              >
                                {r.outcome}
                              </td>
                              <td className="px-2 py-1.5 text-right font-bold tabular-nums">
                                {r.count}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : null}
              </>
            )}
            <p className="mt-3 font-semibold text-[0.8125rem] text-ink">
              {email ? `Emails to ${email}` : 'Latest emails and pushes'}
            </p>
            {email ? null : (
              <>
                <SegmentPills segments={SHOW} value={show} onChange={setShow} className="pt-1" />
                <Note>
                  The newest 60 emails and 400 pushes in this time (100 that did not arrive, 300
                  that did). A notification sent to several members is one row: open it to see them.
                </Note>
              </>
            )}
            {shown(d.latest, email ? 'all' : show).length === 0 ? (
              <Note>
                {email
                  ? 'No emails to that address in this time.'
                  : show === 'failed'
                    ? 'Everything in this time arrived.'
                    : 'Nothing in this time.'}
              </Note>
            ) : (
              <ul className="mt-1 divide-y divide-line overflow-hidden rounded-[12px] border border-line bg-paper text-[0.8125rem]">
                {bundled(shown(d.latest, email ? 'all' : show)).map((group, i) => {
                  const r = group[0];
                  if (!r) return null;
                  if (group.length > 1) {
                    const key = `${r.kind ?? ''}|${r.about ?? ''}|${r.at}`;
                    return (
                      <li
                        key={key}
                        className={`border-l-4 px-2.5 py-1.5 ${
                          group.every((g) => GOOD.has(g.outcome))
                            ? 'border-l-transparent'
                            : group.some((g) => GOOD.has(g.outcome))
                              ? 'border-l-destructive/30'
                              : 'border-l-destructive'
                        }`}
                      >
                        <PushBundle
                          rows={group}
                          open={openBundle === key}
                          onToggle={() => {
                            setOpenBundle(openBundle === key ? null : key);
                          }}
                        />
                      </li>
                    );
                  }
                  const id = r.channel === 'email' && r.readable ? r.id : undefined;
                  const why = r.channel === 'push' ? pushWhy(r.reason, r.outcome) : null;
                  const row = (
                    <>
                      <span
                        className={
                          GOOD.has(r.outcome)
                            ? 'font-semibold text-ink'
                            : 'font-semibold text-destructive'
                        }
                      >
                        {r.outcome}
                      </span>{' '}
                      <span className="text-ink">
                        {r.channel === 'push'
                          ? `push: ${PUSH_KINDS[r.kind ?? ''] ?? r.kind ?? ''}${r.about ? ` in ${r.about}` : ''}`
                          : `email: ${r.kind ?? ''}`}
                      </span>
                      <span className="block text-[0.75rem] text-ink">
                        {r.channel === 'push' ? 'For' : 'To'} <MemberName r={r} />
                      </span>
                      {why ? (
                        <span className="block text-[0.75rem] text-ink">
                          <span className="font-semibold">Why:</span> {why}
                        </span>
                      ) : null}
                      <span className="block text-[0.71875rem] text-grey">
                        {when(r.at)}
                        {r.service ? ` · ${r.service}` : ''}
                        {r.reason ? ` · ${r.reason}` : ''}
                      </span>
                      {r.channel === 'push' ? (
                        <span className="block text-[0.71875rem] text-grey">
                          {deviceLine(
                            r.device ?? null,
                            r.release ?? null,
                            r.app_version ?? null,
                            r.service,
                          )}
                        </span>
                      ) : (
                        <ClickLine of={r.id === undefined ? undefined : clicksOf.get(r.id)} />
                      )}
                    </>
                  );
                  return (
                    <li
                      key={`${r.at}-${String(i)}`}
                      className={`border-l-4 px-2.5 py-1.5 ${GOOD.has(r.outcome) ? 'border-l-transparent' : 'border-l-destructive'}`}
                    >
                      {id !== undefined ? (
                        <>
                          {row}
                          {/* Only the words are the button: the row holds a link to the member. */}
                          <button
                            type="button"
                            aria-expanded={open === id}
                            onClick={() => {
                              setOpen(open === id ? null : id);
                            }}
                            className="block py-1 text-left font-semibold text-[0.71875rem] text-action underline underline-offset-2"
                          >
                            {open === id ? 'Hide the message' : 'Show the message'}
                          </button>
                          {open === id ? <EmailMessage id={id} /> : null}
                        </>
                      ) : (
                        row
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </Waiting>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Notifications: who turns them off (admin_notification_settings, 20261219100000)
// ---------------------------------------------------------------------------

interface NotificationSettings {
  members: number;
  texts: {
    saidYes: number;
    on: number;
    stopped: number;
    stoppedThemselves: number;
    stoppedByReply: number;
    stoppedInPeriod: number;
  };
  email: {
    switches: { setting: string; off: number; turnedOff: number; turnedOn: number }[];
    anyOff: number;
    allOff: number;
    keptSince: string | null;
  };
  push: { noDevice: number; mutedKinds: { kind: string; members: number }[] };
  mutes: {
    groupMembers: number;
    groupMutes: number;
    groupMutedInPeriod: number;
    topGroups: { name: string | null; muted: number; members: number }[];
    directMembers: number;
    roomMembers: number;
    topicMembers: number;
  };
}

/** Me › Settings › Email's switches, as the app names them (src/routes/me/email-settings.tsx). */
const EMAIL_SWITCHES: Record<string, string> = {
  email_messages: 'Messages and mentions',
  email_roundup: 'Morning roundup',
  email_event_reminders: 'Event reminders and changes',
  email_waiting: 'Requests waiting on you',
};

/** The kinds a member can switch off on Me › Notifications (src/lib/push/notifications.ts). */
const MUTED_KINDS: Record<string, string> = {
  event_reminder: 'Events I am going to, the day before',
  event_starting: 'Events I am going to, 10 minutes before',
  event_changed: 'Changes to events I am going to',
  check_in_reminder: 'Reminders to check in after an event',
  checked_in: 'An organizer checking me in to an event',
  important: 'A message marked Important in my groups',
  event_followup: 'How an event I checked in to went',
  org_events: 'New events from organizations I belong to',
  event_notice: 'Events my organizations invite me to',
  grant_open: 'Grants opening from organizations I belong to',
  profile_reminder: 'Reminders to finish my profile',
  reply_participant: 'Replies to posts I have replied to',
  like: 'Likes on my posts and replies',
  reaction: 'Reactions to my posts, replies and messages',
  mention: 'Being mentioned in a post or reply',
  group_add: 'Being added to a group',
  introduction: 'Introductions to another member',
  family_link: 'Family links',
  invite_joined: 'Somebody I invited joining',
  invite_request: 'Somebody asking me for an invite',
  join_request: 'Somebody asking to join my organization',
  calendar_invite: 'Events I add from my calendar',
  organization_request: 'Requests to add an organization',
  report: 'New reports, and the weekly count of blocks',
};

const LONG_PERIODS = [
  ['7', '7 days'],
  ['30', '30 days'],
  ['90', '90 days'],
] as const;

/** "12 (8%)": a count and its share of the active members. */
export function share(n: number, of: number): string {
  if (of <= 0 || n === 0) return String(n);
  const percent = (n / of) * 100;
  return `${String(n)} (${percent < 1 ? '<1' : String(Math.round(percent))}%)`;
}

function Fact({ label, value, sub }: { label: string; value: string; sub?: string | undefined }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-line border-t py-1.5 first:border-t-0">
      <dt className="text-[0.8125rem] text-ink">
        {label}
        {sub ? <span className="block text-[0.71875rem] text-ink2">{sub}</span> : null}
      </dt>
      <dd className="shrink-0 font-bold text-[0.875rem] text-ink tabular-nums">{value}</dd>
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={`mt-3 ${CARD}`}>
      <h3 className="mb-1 font-semibold text-[0.875rem] text-ink">{title}</h3>
      {children}
    </section>
  );
}

function day(iso: string): string {
  return new Date(iso).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    timeZone: 'America/Los_Angeles',
  });
}

export function NotificationSettingsSection() {
  const [days, setDays] = useState('30');
  const read = useRead(
    () => call<NotificationSettings>('admin_notification_settings', { p_days: Number(days) }),
    days,
  );
  return (
    <div>
      <Heading>Who turns notifications off</Heading>
      <Note>
        How many active members stopped texts, switched emails off, muted chats or get no
        notifications on their phone or computer. Percentages are of all active members unless a
        line says otherwise. The period changes only the “in the last” numbers.
      </Note>
      <SegmentPills segments={LONG_PERIODS} value={days} onChange={setDays} className="pt-2" />
      <Waiting read={read}>
        {(d) => {
          // Email switches are recorded from the day this shipped: until the period is covered,
          // say from when, not "in the last 90 days".
          const kept = d.email.keptSince;
          const covered =
            kept !== null && Date.parse(kept) <= Date.now() - Number(days) * 86_400_000;
          const emailPeriod = covered
            ? `in the last ${days} days`
            : kept
              ? `since ${day(kept)}`
              : '';
          return (
            <>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <Tile
                  value={String(d.texts.stopped)}
                  label="stopped texts"
                  sub={d.texts.saidYes > 0 ? `of ${String(d.texts.saidYes)} who said yes` : ''}
                />
                <Tile
                  value={share(d.email.anyOff, d.members)}
                  label="switched an email off"
                  sub={`of ${String(d.members)} members`}
                />
                <Tile
                  value={share(d.mutes.groupMembers, d.members)}
                  label="muted a group chat"
                  sub={`of ${String(d.members)} members`}
                />
              </div>

              <Card title="Texts">
                <dl>
                  <Fact
                    label="Stopped texts"
                    value={share(d.texts.stopped, d.texts.saidYes)}
                    sub={`Of those who said yes: ${String(d.texts.stoppedThemselves)} in the app, ${String(d.texts.stoppedByReply)} by replying STOP`}
                  />
                  <Fact
                    label={`Stopped in the last ${days} days`}
                    value={String(d.texts.stoppedInPeriod)}
                  />
                  <Fact label="Still get texts" value={String(d.texts.on)} />
                  <Fact
                    label="Said yes to texts"
                    value={share(d.texts.saidYes, d.members)}
                    sub="Members who never said yes get no texts and are not counted as stopped"
                  />
                </dl>
                <FootNote>Counts only. Names and phone numbers are never shown here.</FootNote>
              </Card>

              <Card title="Emails">
                <dl>
                  <Fact
                    label="Switched at least one off"
                    value={share(d.email.anyOff, d.members)}
                  />
                  <Fact label="Switched all four off" value={share(d.email.allOff, d.members)} />
                  {d.email.switches.map((e) => (
                    <Fact
                      key={e.setting}
                      label={`“${EMAIL_SWITCHES[e.setting] ?? e.setting}” off`}
                      value={share(e.off, d.members)}
                      sub={
                        kept
                          ? `${String(e.turnedOff)} switched it off and ${String(e.turnedOn)} back on ${emailPeriod}`
                          : undefined
                      }
                    />
                  ))}
                </dl>
                <FootNote>
                  {kept
                    ? `Switching on and off is recorded from ${day(kept)}, so earlier changes are not in these numbers.`
                    : 'Switching on and off is recorded from now on; nobody has switched one since.'}{' '}
                  Members who joined by phone with no email are counted here too: these switches
                  also stop their texts.
                </FootNote>
              </Card>

              <Card title="Muted chats">
                <dl>
                  <Fact
                    label="Muted a group chat"
                    value={share(d.mutes.groupMembers, d.members)}
                    sub={`${String(d.mutes.groupMutes)} group mutes in all, ${String(d.mutes.groupMutedInPeriod)} in the last ${days} days`}
                  />
                  <Fact
                    label="Muted a direct conversation"
                    value={share(d.mutes.directMembers, d.members)}
                  />
                  <Fact
                    label="Muted a room"
                    value={share(d.mutes.roomMembers, d.members)}
                    sub="The club’s shared rooms of posts, apart from group chats"
                  />
                  <Fact
                    label="Muted the replies to a post"
                    value={share(d.mutes.topicMembers, d.members)}
                  />
                </dl>
                {d.mutes.topGroups.length > 0 ? (
                  <>
                    <p className="mt-3 font-semibold text-[0.8125rem] text-ink">
                      The groups muted by most
                    </p>
                    <dl>
                      {d.mutes.topGroups.map((g, i) => (
                        <Fact
                          key={`${g.name ?? ''}-${String(i)}`}
                          label={g.name ?? 'A group with no name'}
                          value={`${String(g.muted)} of ${String(g.members)} members`}
                        />
                      ))}
                    </dl>
                  </>
                ) : null}
              </Card>

              <Card title="Notifications on phones and computers">
                <dl>
                  <Fact
                    label="Get none on any phone or computer"
                    value={share(d.push.noDevice, d.members)}
                    sub="Turned them off, never turned them on, or only use a device that cannot get them"
                  />
                </dl>
                {d.push.mutedKinds.length > 0 ? (
                  <>
                    <p className="mt-3 font-semibold text-[0.8125rem] text-ink">
                      Kinds switched off in the app’s notification settings
                    </p>
                    <dl>
                      {d.push.mutedKinds.map((k) => (
                        <Fact
                          key={k.kind}
                          label={`“${MUTED_KINDS[k.kind] ?? k.kind.replace(/_/g, ' ')}”`}
                          value={share(k.members, d.members)}
                        />
                      ))}
                    </dl>
                  </>
                ) : (
                  <FootNote>Nobody has switched off a kind of notification.</FootNote>
                )}
              </Card>
            </>
          );
        }}
      </Waiting>
    </div>
  );
}

function Tile({ value, label, sub }: { value: string; label: string; sub: string }) {
  return (
    <div className="rounded-[12px] border border-line bg-paper px-2 py-2">
      <p className="font-bold text-[1.0625rem] text-ink tabular-nums leading-tight">{value}</p>
      <p className="mt-0.5 text-[0.75rem] text-ink leading-snug">{label}</p>
      {sub ? <p className="text-[0.6875rem] text-ink2 leading-snug">{sub}</p> : null}
    </div>
  );
}

function FootNote({ children }: { children: ReactNode }) {
  return (
    <p className="mt-2 border-line border-t pt-2 text-[0.71875rem] text-ink2 leading-[1.45]">
      {children}
    </p>
  );
}

// ---------------------------------------------------------------------------
// App versions (Stats)
// ---------------------------------------------------------------------------

type VersionKind = 'ios' | 'android' | 'home_screen' | 'browser';

interface VersionCount {
  version: string | null;
  members: number;
  firstSeen: string | null;
  lastSeen: string | null;
}

interface AppVersions {
  members: number;
  recordedSince: string | null;
  kinds: Partial<Record<VersionKind, VersionCount[]>>;
  newest: Partial<Record<VersionKind, string>>;
}

const VERSION_KINDS: readonly { kind: VersionKind; title: string }[] = [
  { kind: 'ios', title: 'iPhone and iPad app (App Store)' },
  { kind: 'android', title: 'Android app (Google Play)' },
  { kind: 'home_screen', title: 'Web app added to the Home Screen' },
  { kind: 'browser', title: 'In a browser' },
];

/** How many web releases a card lists before folding the rest into one line. */
const RELEASES_SHOWN = 5;

const isStore = (kind: VersionKind) => kind === 'ios' || kind === 'android';

/** "1.10 (60)" → [1, 10, 60]: the build in brackets counts last, as the stores do. */
function versionParts(version: string): number[] {
  const build = /\((\d+)\)/.exec(version)?.[1];
  const dotted = version
    .replace(/\(.*\)/, '')
    .trim()
    .split('.')
    .map((part) => Number.parseInt(part, 10))
    .map((n) => (Number.isNaN(n) ? 0 : n));
  return build === undefined ? dotted : [...dotted, Number(build)];
}

/**
 * Newest first, an unknown version last. A store app's "1.10 (60)" is newer than "1.9 (55)",
 * which a plain string sort gets wrong; a web release is its build minute, which sorts as text.
 */
export function newestFirst(kind: VersionKind, a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  if (!isStore(kind)) return a < b ? 1 : -1;
  const x = versionParts(a);
  const y = versionParts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
    const diff = (y[i] ?? 0) - (x[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return a < b ? 1 : -1;
}

/** A web release's build minute (UTC), in Pacific time: its day, "December 18", and "7:12 PM". */
function releaseWhen(built: string): { day: string; time: string } {
  const at = new Date(`${built}Z`);
  if (Number.isNaN(at.getTime())) return { day: built, time: '' };
  const zone = { timeZone: 'America/Los_Angeles' } as const;
  return {
    day: at.toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...zone }),
    time: at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...zone }),
  };
}

/** "December 18, 10:11 PM", the same words everywhere a release is named in full. */
function releaseName(built: string): string {
  const { day, time } = releaseWhen(built);
  return time ? `${day}, ${time}` : day;
}

function versionLabel(kind: VersionKind, version: string | null): string {
  if (version === null) return 'Version not known';
  if (!isStore(kind)) return `${releaseWhen(version).day} release`;
  // "1.6 (71)" is version 1.6, build 71: said in words, so the build is not read as a count.
  const parts = /^(.*?)\s*\((\d+)\)$/.exec(version);
  return parts ? `Version ${parts[1] ?? ''}, build ${parts[2] ?? ''}` : `Version ${version}`;
}

/** App versions' periods: a day as well (the owner, 2026-12-20: "add a 1 day option"). */
const VERSION_PERIODS = [['1', '1 day'], ...LONG_PERIODS] as const;

const lastPeriod = (days: string) => (days === '1' ? 'the last 24 hours' : `the last ${days} days`);

/** A Pacific day in words, "today" and "yesterday" said so. */
export function seenDay(iso: string, now: Date = new Date()): string {
  const pacific = (at: Date) => at.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });
  const at = new Date(iso);
  if (pacific(at) === pacific(now)) return 'today';
  if (pacific(at) === pacific(new Date(now.getTime() - 86_400_000))) return 'yesterday';
  return day(iso);
}

/**
 * Under a version: when it was first and last seen on any member's device (the owner,
 * 2026-12-20: "note down the last date a particular version was seen"). A release is named by
 * its day, so its build time is only said when another release listed shares that day.
 */
function versionSub(kind: VersionKind, v: VersionCount, sameDay: boolean): string | undefined {
  if (v.version === null) {
    const why = isStore(kind)
      ? 'An older app that does not say its version'
      : 'An older copy that does not say its release';
    return v.lastSeen ? `${why}\nLast seen ${seenDay(v.lastSeen)}` : why;
  }
  const seen = [
    isStore(kind) && v.firstSeen ? `First seen ${day(v.firstSeen)}` : null,
    v.lastSeen ? `last seen ${seenDay(v.lastSeen)}` : null,
  ].filter((part): part is string => part !== null);
  const built =
    !isStore(kind) && sameDay ? `Built at ${releaseWhen(v.version).time} Pacific` : null;
  const words = [built, ...seen].filter((part): part is string => part !== null).join(', ');
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : undefined;
}

export function AppVersionsSection() {
  const [days, setDays] = useState('30');
  const read = useRead(
    () => call<AppVersions>('admin_app_versions', { p_days: Number(days) }),
    days,
  );
  return (
    <div>
      <Heading>App versions</Heading>
      <Note>
        Which version each member had the last time they opened the club in the period. The store
        apps change version when the member updates them; the web app and browsers take a new
        release the next time they open. Under each version is the last time any member’s device was
        seen on it, whatever the period.
      </Note>
      <SegmentPills segments={VERSION_PERIODS} value={days} onChange={setDays} className="pt-2" />
      <Waiting read={read}>
        {(d) => (
          <>
            <p className="mt-3 text-[0.8125rem] text-ink2 leading-[1.45]">
              {`${String(d.members)} members active in ${lastPeriod(days)}. Somebody who uses two kinds, a phone and a computer say, counts in each.`}
            </p>
            {VERSION_KINDS.map((k) => {
              const list = [...(d.kinds[k.kind] ?? [])].sort((a, b) =>
                newestFirst(k.kind, a.version, b.version),
              );
              const total = list.reduce((sum, v) => sum + v.members, 0);
              const newest = d.newest[k.kind] ?? null;
              const onNewest = list.find((v) => v.version === newest)?.members ?? 0;
              const listed = isStore(k.kind) ? list : list.slice(0, RELEASES_SHOWN);
              const rest = list.slice(listed.length);
              const restMembers = rest.reduce((sum, v) => sum + v.members, 0);
              const releaseDays = listed.map((v) =>
                v.version ? releaseWhen(v.version).day : null,
              );
              return (
                <section key={k.kind} className={`mt-3 ${CARD}`}>
                  <h3 className="font-semibold text-[0.875rem] text-ink">{k.title}</h3>
                  <p className="mb-1 text-[0.75rem] text-ink2">
                    {total
                      ? `${String(total)} members, ${share(onNewest, total)} on the newest ${isStore(k.kind) ? 'version' : 'release'}`
                      : `Nobody used it in ${lastPeriod(days)}`}
                  </p>
                  {total ? (
                    <dl>
                      {listed.map((v, i) => (
                        <VersionRow
                          key={v.version ?? 'unknown'}
                          label={versionLabel(k.kind, v.version)}
                          newest={v.version !== null && v.version === newest}
                          muted={v.version === null}
                          value={share(v.members, total)}
                          sub={versionSub(
                            k.kind,
                            v,
                            releaseDays[i] !== null &&
                              releaseDays.filter((other) => other === releaseDays[i]).length > 1,
                          )}
                        />
                      ))}
                    </dl>
                  ) : null}
                  {rest.length ? (
                    <p className="border-line border-t pt-1.5 pb-0.5 text-[0.75rem] text-ink2">
                      {`And ${share(restMembers, total)} on ${String(rest.length)} older releases`}
                    </p>
                  ) : null}
                </section>
              );
            })}
            {d.recordedSince ? (
              <p className="mt-3 text-[0.71875rem] text-ink2 leading-[1.45]">
                {`Dates are in Pacific time. Versions have only been noted since ${day(d.recordedSince)}, so no “first seen” can be earlier.`}
              </p>
            ) : null}
          </>
        )}
      </Waiting>
    </div>
  );
}

function VersionRow({
  label,
  newest,
  muted,
  value,
  sub,
}: {
  label: string;
  newest: boolean;
  muted: boolean;
  value: string;
  sub?: string | undefined;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-line border-t py-1.5 first:border-t-0">
      <dt className={`text-[0.8125rem] ${muted ? 'text-ink2' : 'text-ink'}`}>
        {label}
        {newest ? (
          <span className="ml-1.5 rounded-full bg-canvas px-1.5 py-px font-semibold text-[0.6875rem] text-ink2">
            newest
          </span>
        ) : null}
        {sub ? (
          <span className="block whitespace-pre-line text-[0.71875rem] text-ink2">{sub}</span>
        ) : null}
      </dt>
      <dd
        className={`shrink-0 text-[0.875rem] tabular-nums ${muted ? 'font-semibold text-ink2' : 'font-bold text-ink'}`}
      >
        {value}
      </dd>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Releases
// ---------------------------------------------------------------------------

interface Release {
  tag: string;
  built: string;
  sha: string;
  commits: { sha: string; title: string; author: string }[];
}

interface ReleaseSpeed {
  release: string;
  visits: number;
  opening_p50_ms: number | null;
  cards_p50_ms: number | null;
  request_p50_ms: number | null;
  failed: number;
}

function ms(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return value >= 1000 ? `${(value / 1000).toFixed(1)} s` : `${String(value)} ms`;
}

export function Releases() {
  const list = useRead(async (): Promise<Read<Release[]>> => {
    try {
      // Written into the site's build from the release tags (admin/releases.mjs).
      const response = await fetch('/releases.json', { cache: 'no-store' });
      const body = (await response.json()) as Release[] | { error: string };
      return Array.isArray(body) ? { ok: true, value: body } : { ok: false, error: body.error };
    } catch (thrown) {
      return { ok: false, error: String(thrown) };
    }
  }, 'releases');
  const speed = useRead(
    () => call<ReleaseSpeed[]>('admin_page_speed_by_release', { days: 30 }),
    'speed',
  );
  const speedOf = new Map((speed?.ok ? speed.value : []).map((s) => [s.release, s]));
  const platformSpeed = useRead(
    () => call<PlatformSpeedRow[]>('admin_page_speed_by_platform', { days: 30 }),
    'platform-speed',
  );

  return (
    <div>
      <Heading>Releases</Heading>
      <Note>
        Each time the app went out, what was in it, and how fast phones found it (typical times,
        from page speed). A release that is slower than the one before is the first place to look.
      </Note>
      {platformSpeed && !platformSpeed.ok && platformSpeed.code === 'PGRST202' ? (
        <div className="mt-3 rounded-[14px] border border-line bg-paper p-3">
          <h3 className="font-semibold text-ink">Speed by platform</h3>
          <Note>
            Platform measurements will appear after the database update and new app builds report
            them.
          </Note>
        </div>
      ) : (
        <Waiting read={platformSpeed}>{(rows) => <ReleasePlatformSpeed rows={rows} />}</Waiting>
      )}
      <Waiting read={list}>
        {(releases) => (
          <ul className="mt-2 space-y-2">
            {releases.map((r) => {
              const s = speedOf.get(r.built);
              return (
                <li key={r.tag} className={CARD}>
                  <p className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-semibold text-[0.875rem] text-ink">
                      {when(`${r.built}:00Z`)}
                    </span>
                    <span className="font-mono text-[0.6875rem] text-grey">{r.sha}</span>
                  </p>
                  <p className="mt-0.5 text-[0.75rem] text-ink2">
                    {s
                      ? `Opening ${ms(s.opening_p50_ms)} · screens ${ms(s.cards_p50_ms)} · requests ${ms(s.request_p50_ms)} · ${String(s.visits)} ${s.visits === 1 ? 'visit' : 'visits'}${s.failed ? ` · ${String(s.failed)} failed` : ''}`
                      : 'No page speed for it yet.'}
                  </p>
                  {r.commits.length > 0 ? (
                    <details className="mt-1 text-[0.75rem]">
                      <summary className="min-h-11 cursor-pointer content-center font-semibold text-ink2">
                        {r.commits.length} {r.commits.length === 1 ? 'change' : 'changes'}
                      </summary>
                      <ul className="mt-1 list-disc space-y-1 pl-4 text-ink">
                        {r.commits.map((c) => (
                          <li key={c.sha}>
                            {c.title}
                            {c.author ? <span className="text-grey"> ({c.author})</span> : null}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </Waiting>
    </div>
  );
}
