import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ReadStats } from '@/routes/admin/read-stats';
import { AppSpeed } from './app-speed';
import { Reports } from './posthog-reports';
import { getSupabase } from './supabase';

const sections = [
  ['live', 'Live activity'],
  ['speed', 'App speed'],
  ['engagement', 'Engagement'],
  ['journeys', 'Journeys'],
  ['heatmaps', 'Heatmaps'],
  ['performance', 'Speed & errors'],
  ['retention', 'Retention'],
  ['insights', 'Insights'],
] as const;
const descriptions = {
  speed: 'Screen load times from the test site only.',
  live: 'A person counts as active if PostHog recorded at least one action or screen view in that time.',
  engagement:
    'A visit groups activity in one session. Visit length runs from the first recorded action to the last.',
  journeys:
    'Each journey counts visits that reached the steps in order. A person who skips a step drops out of the count.',
  heatmaps: 'A heatmap shows where people tap. Larger spots mean more taps near that point.',
  performance:
    'A release is a version of the site. Errors are crashes or code problems. Failed actions are tasks that did not finish successfully.',
  retention:
    'Retention tells you how many people came back on a particular day after their first recorded visit.',
  insights:
    'These summaries compare the selected period with the period of equal length just before it.',
};
const screens = [
  ['/events', 'Events'],
  ['/home', 'Home'],
  ['/events/:id', 'All event pages'],
  ['/organizations', 'All organizations'],
  ['/peers/header', 'Peers header'],
  ['/wheelie-points', 'Points guide'],
  ['/about', 'About'],
  ['/terms', 'Terms'],
  ['/privacy', 'Privacy'],
] as const;
interface Payload {
  updated: number;
  start: number;
  end: number;
  rows?: (string | number | null)[][];
  friction?: { type: string; total: number; partial: boolean }[];
}
const field = 'min-h-11 rounded-xl border border-line bg-paper px-3 text-sm font-semibold text-ink';
async function fetchReport(query: string, signal?: AbortSignal) {
  const { data } = await getSupabase().auth.getSession();
  if (!data.session) throw Error('Sign in again to load reports.');
  const r = await fetch(`/posthog-report?${query}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${data.session.access_token}` },
    credentials: 'omit',
    referrerPolicy: 'origin',
    redirect: 'error',
    signal: signal ?? null,
  });
  if (!r.ok)
    throw Error(
      r.status === 503
        ? 'PostHog read access needs setup.'
        : r.status === 403
          ? 'Active administrator access required.'
          : r.status === 429
            ? 'Too many requests. Try again in a minute.'
            : 'PostHog could not load this report. Try again shortly.',
    );
  return r;
}
function PosthogSpeed({ audience }: { audience: string }) {
  const read = useCallback<ReadStats>(
    async (_, args) => {
      const params = new URLSearchParams({ section: 'speed', audience });
      for (const [field, key] of [
        ['p_span', 'range'],
        ['p_area', 'area'],
        ['p_device', 'device'],
        ['p_version', 'version'],
      ] as const) {
        const value = args[field];
        if (typeof value === 'string') params.set(key, value);
      }
      try {
        const response = await fetchReport(params.toString());
        const result = (await response.json()) as { speed?: unknown };
        if (!result.speed) throw Error('No report received.');
        return { data: result.speed, error: null };
      } catch (e) {
        return {
          data: null,
          error: {
            message:
              e instanceof Error && !(e instanceof TypeError)
                ? e.message
                : 'Unable to reach PostHog.',
            code: 'POSTHOG',
          },
        };
      }
    },
    [audience],
  );
  return <AppSpeed read={read} atPosthog />;
}
function useReport(query: string, auto: boolean, revision: number) {
  const [reply, setReply] = useState<{ query: string; data?: Payload; error?: string }>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const stopped = () => controller.signal.aborted;
    let timer: number;
    async function load() {
      if (stopped()) return;
      setBusy(true);
      try {
        const r = await fetchReport(query, controller.signal);
        const payload = (await r.json()) as Payload;
        if (!Array.isArray(payload.rows) && !Array.isArray(payload.friction))
          throw Error('No report received.');
        if (!stopped()) setReply({ query, data: payload });
      } catch (e) {
        if (!stopped())
          setReply({
            query,
            error:
              e instanceof Error && !(e instanceof TypeError)
                ? e.message
                : 'Unable to reach the reports service.',
          });
      } finally {
        if (!stopped()) {
          setBusy(false);
          if (auto)
            timer = window.setTimeout(refresh, query.includes('section=live') ? 60000 : 180000);
        }
      }
    }
    function refresh() {
      if (document.hidden) timer = window.setTimeout(refresh, 15000);
      else void load();
    }
    timer = window.setTimeout(refresh, revision === 0 ? 100 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, auto, revision]);
  return { busy, ...(reply?.query === query ? reply : {}) };
}
function Friction({
  filters,
  auto,
  revision,
}: {
  filters: string;
  auto: boolean;
  revision: number;
}) {
  const [screen, setScreen] = useState('/events');
  const { data, error } = useReport(
    `${filters}&section=friction&screen=${encodeURIComponent(screen)}`,
    auto,
    revision,
  );
  return (
    <section className="mt-4 rounded-2xl border border-line bg-paper p-4">
      <h3 className="font-bold text-lg">Repeated and unresponsive taps</h3>
      <p className="my-2 text-ink2 text-sm">
        All test traffic, including QA. PostHog groups these by screen for the selected period.
      </p>
      <select
        className={field}
        aria-label="Heatmap screen"
        value={screen}
        onChange={(e) => {
          setScreen(e.target.value);
        }}
      >
        {screens.map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      <div className="mt-3 flex flex-wrap gap-5">
        {error ??
          data?.friction?.map((item) => (
            <p key={item.type} className="text-sm">
              {item.type === 'rageclick' ? 'Rage clicks' : 'Dead clicks'}{' '}
              <strong className="text-xl">
                {item.total.toLocaleString()}
                {item.partial ? '+' : ''}
              </strong>
            </p>
          )) ??
          'Loading taps…'}
      </div>
      <div className="mt-3 space-y-2 text-ink2 text-sm">
        <p>
          <strong>Rage clicks</strong> count bursts of at least three taps within 30 pixels of one
          another in one second. Each burst counts once.
        </p>
        <p>
          <strong>Dead clicks</strong> are taps with no detected page response within one second.
        </p>
        <p>
          One burst can count in both groups. These can point to a problem, but a slow response can
          also explain them. A + means at least that many.
        </p>
      </div>
    </section>
  );
}
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
export default function Posthog() {
  const [params, setParams] = useSearchParams();
  const section = sections.find(([id]) => id === params.get('report'))?.[0] ?? 'live';
  const live = section === 'live';
  const [audience, setAudience] = useState('members');
  const [range, setRange] = useState('7d');
  const [from, setFrom] = useState(iso(Date.now() - 6 * 86400000));
  const [to, setTo] = useState(iso(Date.now()));
  const [comparison, setComparison] = useState(true);
  const compare = !live && (section === 'insights' || comparison);
  const [auto, setAuto] = useState(true);
  const [revision, setRevision] = useState(0);
  const invalid =
    !live &&
    range === 'custom' &&
    (!from ||
      !to ||
      to < from ||
      to > iso(Date.now()) ||
      Date.parse(to) - Date.parse(from) >= 90 * 86400000);
  const filters = new URLSearchParams({
    audience,
    range: live ? '30m' : range,
    ...(!live && range === 'custom' ? { from, to } : {}),
  }).toString();
  const query =
    section === 'speed' || invalid
      ? ''
      : `${filters}&section=${section}&compare=${Number(compare).toString()}`;
  const { data, error, busy } = useReport(query, auto, revision);
  return (
    <div className="min-w-0 pb-10 text-ink">
      <h2 className="mb-1 font-extrabold text-2xl">PostHog Analytics</h2>
      <p className="text-ink2 text-sm">
        Test site data only · Consenting accounts ·{' '}
        {section === 'speed' ? 'Pacific time' : 'UTC (world time)'} · QA means quality testing
      </p>
      <nav className="my-4 flex flex-wrap gap-1.5" aria-label="PostHog reports">
        {sections.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-current={id === section ? 'page' : undefined}
            className={
              id === section
                ? 'min-h-10 rounded-xl bg-action px-3 font-bold text-sm text-white'
                : 'min-h-10 rounded-xl border border-line bg-paper px-3 font-semibold text-sm'
            }
            onClick={() => {
              setParams(
                (current) => {
                  current.set('view', 'posthog');
                  current.set('report', id);
                  return current;
                },
                { replace: true },
              );
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      <p className="mb-3 text-sm text-ink2">{descriptions[section]}</p>
      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-paper p-3 text-sm">
        <select
          className={field}
          aria-label="Audience"
          value={audience}
          onChange={(e) => {
            setAudience(e.target.value);
          }}
        >
          <option value="members">Listed members</option>
          <option value="qa">Other accounts (QA)</option>
        </select>
        {section !== 'speed' && (
          <>
            {live ? (
              <strong>Last 30 minutes</strong>
            ) : (
              <select
                className={field}
                aria-label="Period"
                value={range}
                onChange={(e) => {
                  setRange(e.target.value);
                }}
              >
                <option value="today">Today</option>
                <option value="24h">Last 24 hours</option>
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
                <option value="custom">Custom dates</option>
              </select>
            )}
            {!live && range === 'custom' && (
              <>
                <label>
                  From{' '}
                  <input
                    className={field}
                    type="date"
                    value={from}
                    max={to}
                    onChange={(e) => {
                      setFrom(e.target.value);
                    }}
                  />
                </label>
                <label>
                  To{' '}
                  <input
                    className={field}
                    type="date"
                    value={to}
                    max={iso(Date.now())}
                    onChange={(e) => {
                      setTo(e.target.value);
                    }}
                  />
                </label>
              </>
            )}
            {!live && section !== 'insights' && (
              <label className="flex min-h-10 items-center gap-2 px-1">
                <input
                  type="checkbox"
                  checked={compare}
                  onChange={(e) => {
                    setComparison(e.target.checked);
                  }}
                />
                Compare with the preceding period of equal length
              </label>
            )}
            <label className="flex min-h-10 items-center gap-2 px-1">
              <input
                type="checkbox"
                checked={auto}
                onChange={(e) => {
                  setAuto(e.target.checked);
                }}
              />
              Refresh every {live ? 'minute' : '3 minutes'}
            </label>
            <button
              className={field}
              type="button"
              disabled={invalid || busy}
              onClick={() => {
                setRevision((v) => v + 1);
              }}
            >
              Refresh
            </button>
          </>
        )}
      </div>
      {section === 'speed' ? (
        <PosthogSpeed key={audience} audience={audience} />
      ) : invalid ? (
        <p role="alert">Choose up to 90 days ending today or earlier.</p>
      ) : (
        <>
          <p className="mb-3 text-ink2 text-sm" role="status">
            {error ??
              (busy || !data
                ? 'Loading report…'
                : 'Updated ' +
                  new Date(data.updated).toISOString().slice(11, 16) +
                  ' UTC · Results reused for up to ' +
                  (live ? '30 seconds' : '3 minutes'))}
          </p>
          {data?.rows && (
            <Reports updated={data.updated} section={section} rows={data.rows} compare={compare} />
          )}
          {section === 'heatmaps' && <Friction filters={filters} auto={auto} revision={revision} />}
        </>
      )}
    </div>
  );
}
