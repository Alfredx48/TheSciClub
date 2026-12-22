import { type ReactNode, useState } from 'react';
import { SegmentPills } from '@/components/segment-pills';
import { PhoneSpeed } from '@/routes/admin/page-speed-section';
import { seconds } from '@/routes/admin/speed-charts';
import { AppSpeed } from './app-speed';
import { readCloudflare } from './cloudflare-log';
import { plainScreen } from './crash-words';
import {
  CARD,
  Crashes,
  call,
  DEVICE_NAMES,
  Heading,
  Note,
  PERIODS,
  useRead,
  Waiting,
} from './watch';

/**
 * Cloudflare stats (the owner, 2026-12-21: "a new 'Cloudflare stats' section on admin with all
 * the stats we are now getting from cloudflare … Have it mimic what we have in stats so we can
 * compare"): the screens of Stats and Crashes & errors, drawn from the club's own log
 * (log-worker/), which the app sends to directly. Where the two differ, the page says why.
 */
export type CloudflarePart =
  | 'cf-app-speed'
  | 'cf-page-speed'
  | 'cf-pages'
  | 'cf-errors'
  | 'cf-versions';

export const CLOUDFLARE_TABS: readonly { value: CloudflarePart; label: string }[] = [
  { value: 'cf-app-speed', label: 'App speed' },
  { value: 'cf-page-speed', label: 'Page speed' },
  { value: 'cf-pages', label: 'Pages & requests' },
  { value: 'cf-errors', label: 'Crashes & errors' },
  { value: 'cf-versions', label: 'App versions' },
];

/** What to compare a tab with, and why the two will not be the same number. */
const COMPARE: Record<CloudflarePart, string> = {
  'cf-app-speed':
    'Compare with Stats › App speed. Fewer page loads here at first: an app starts sending only after it has updated.',
  'cf-page-speed':
    'Compare with Stats › Page speed, which counts one visit in three. This counts every visit, so times should be close and counts here about three times as high.',
  'cf-pages': 'Only here: what each page asks the server for.',
  'cf-errors':
    'Compare with Health › Crashes & errors. Here each also says which requests came just before it.',
  'cf-versions':
    'Compare with Stats › App versions. That counts members; this counts visits, as the log does not know who.',
};

export function CloudflareStats({ part }: { part: CloudflarePart }) {
  return (
    <>
      <p className="mt-3 rounded-[11px] border border-line bg-paper px-3 py-2.5 text-[0.8125rem] text-ink2 leading-[1.45]">
        <b className="font-bold text-ink">From the club’s own log at Cloudflare.</b> {COMPARE[part]}
      </p>
      {part === 'cf-app-speed' ? (
        <AppSpeed read={readCloudflare} atCloudflare />
      ) : part === 'cf-page-speed' ? (
        <section aria-labelledby="cf-page-speed-heading">
          <Heading>
            <span id="cf-page-speed-heading">Page speed</span>
          </Heading>
          <PhoneSpeed read={readCloudflare} everyVisit />
        </section>
      ) : part === 'cf-pages' ? (
        <PagesAndRequests />
      ) : part === 'cf-errors' ? (
        <Crashes read={readCloudflare} />
      ) : (
        <Versions />
      )}
    </>
  );
}

/** A time whose unit stays beside it where the cell is narrow. */
const whole = (ms: number) => seconds(ms).replace(' ', '\u00a0');
const pair = (p50: number | null, p90: number | null) =>
  p50 === null || p90 === null ? '—' : `${whole(p50)} / ${whole(p90)}`;
const count = (n: number, one: string) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`;
const CELL = 'px-1 py-1.5 sm:px-2 text-right tabular-nums';
const HEAD = 'px-1 py-1.5 sm:px-2 text-right font-semibold';

/** What went wrong, under the number it belongs to, so a table fits a phone. */
const Wrong = ({ children }: { children: ReactNode }) => (
  <span className="block text-[0.71875rem] text-destructive">{children}</span>
);

interface PageRow {
  page: string;
  opened: number;
  shown_p50_ms: number | null;
  shown_p90_ms: number | null;
  errors: number;
  /** All of them; `requests` has the 25 made most. */
  asked: number;
  requests: {
    name: string;
    times: number;
    p50_ms: number;
    p90_ms: number;
    failed: number;
  }[];
}

function PagesAndRequests() {
  const [days, setDays] = useState('7');
  const pages = useRead(
    () => call<PageRow[]>('pages', { days: Number(days) }, readCloudflare),
    days,
  );
  return (
    <div>
      <Heading>Pages and what they ask for</Heading>
      <Note>
        Each page, the most opened first: how long until its content showed, and the requests made
        while it was open. Typical (p50) / slow end (p90). Errors are what a member saw or what
        broke; a failed request does not always cause one. Tap a page for its requests.
      </Note>
      <SegmentPills segments={PERIODS} value={days} onChange={setDays} className="pt-1" />
      <Waiting read={pages}>
        {(rows) =>
          rows.length === 0 ? (
            <p className="py-2 text-[0.8125rem] text-ink2">No page opened in this time.</p>
          ) : (
            <ul className="mt-1 space-y-2">
              {rows.map((row) => (
                <PageCard key={row.page} row={row} />
              ))}
            </ul>
          )
        }
      </Waiting>
    </div>
  );
}

function PageCard({ row }: { row: PageRow }) {
  const screen = plainScreen(row.page);
  return (
    <li className={CARD}>
      <details>
        <summary className="min-h-11 cursor-pointer content-center text-[0.8125rem] text-ink2 leading-[1.45]">
          <span className="font-bold text-[0.875rem] text-ink">
            {screen.charAt(0).toUpperCase() + screen.slice(1)}
          </span>{' '}
          <span className="font-mono text-[0.71875rem] text-grey">{row.page}</span>
          <span className="block">
            Opened {count(row.opened, 'time')}
            {row.shown_p50_ms === null
              ? ''
              : ` · content shown in ${pair(row.shown_p50_ms, row.shown_p90_ms)}`}
            {` · ${(row.asked / row.opened).toFixed(1)} requests each time`}
            {row.errors > 0 ? (
              <span className="text-destructive">{` · ${count(row.errors, 'error')}`}</span>
            ) : null}
          </span>
        </summary>
        <div className="mt-1 overflow-x-auto">
          <table className="w-full text-[0.8125rem] text-ink">
            <thead className="text-grey">
              <tr>
                <th className="py-1.5 pr-1 text-left sm:px-2 font-semibold">Request</th>
                <th className={HEAD}>Times</th>
                <th className={HEAD}>Answered in</th>
              </tr>
            </thead>
            <tbody>
              {row.requests.map((r) => (
                <tr key={r.name} className="border-line border-t">
                  <td className="py-1.5 pr-1 text-left sm:px-2 break-all font-mono text-[0.75rem]">
                    {r.name}
                  </td>
                  <td className={CELL}>{r.times.toLocaleString('en-US')}</td>
                  <td className={CELL}>
                    {pair(r.p50_ms, r.p90_ms)}
                    {r.failed > 0 ? <Wrong>{r.failed} failed</Wrong> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </li>
  );
}

interface VersionRow {
  app: string;
  version: string | null;
  release: string | null;
  visits: number;
  opening_p50_ms: number | null;
  opening_p90_ms: number | null;
  cards_p50_ms: number | null;
  cards_p90_ms: number | null;
  request_p50_ms: number | null;
  request_p90_ms: number | null;
  errors: number;
}

/** A release's build minute (UTC) in Pacific time. */
const releaseTime = (release: string) =>
  new Date(`${release}Z`).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/Los_Angeles',
  });

/** A store app's version first, then its release: 1.10 after 1.9. */
const newest = (r: VersionRow) => `${r.version ?? ''} ${r.release ?? ''}`;

function Versions() {
  const kinds = Object.keys(DEVICE_NAMES);
  const [days, setDays] = useState('7');
  const versions = useRead(
    () => call<VersionRow[]>('versions', { days: Number(days) }, readCloudflare),
    days,
  );
  return (
    <div>
      <Heading>App versions</Heading>
      <Note>
        Each kind of app and the version it ran: how many visits, how fast, and what went wrong. A
        visit is one opening of the app. Typical (p50) / slow end (p90).
      </Note>
      <SegmentPills segments={PERIODS} value={days} onChange={setDays} className="pt-1" />
      <Waiting read={versions}>
        {(rows) =>
          rows.length === 0 ? (
            <p className="py-2 text-[0.8125rem] text-ink2">No visits in this time.</p>
          ) : (
            [...new Set(rows.map((r) => r.app))]
              .sort((a, b) => kinds.indexOf(a) - kinds.indexOf(b))
              .map((app) => (
                <VersionCard
                  key={app}
                  app={app}
                  rows={rows
                    .filter((r) => r.app === app)
                    .sort((a, b) => newest(b).localeCompare(newest(a), 'en', { numeric: true }))}
                />
              ))
          )
        }
      </Waiting>
    </div>
  );
}

function VersionCard({ app, rows }: { app: string; rows: VersionRow[] }) {
  const visits = rows.reduce((sum, r) => sum + r.visits, 0);
  return (
    <section className={`mt-3 ${CARD}`}>
      <h3 className="font-semibold text-[0.875rem] text-ink">{DEVICE_NAMES[app] ?? app}</h3>
      <p className="text-[0.75rem] text-ink2">{count(visits, 'visit')}</p>
      <div className="mt-1 overflow-x-auto">
        <table className="w-full text-[0.8125rem] text-ink">
          <thead className="text-grey">
            <tr>
              <th className="py-1.5 pr-1 text-left sm:px-2 font-semibold">Version</th>
              <th className={HEAD}>Visits</th>
              <th className={HEAD}>Opening</th>
              <th className={HEAD}>Moving between screens</th>
              <th className={HEAD}>Requests</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.version ?? ''}|${r.release ?? ''}`} className="border-line border-t">
                <td className="py-1.5 pr-1 text-left sm:px-2">
                  <span className="block font-bold">
                    {r.version ?? (r.release ? `Release ${releaseTime(r.release)}` : 'Not known')}
                  </span>
                  {r.version && r.release ? (
                    <span className="block text-[0.6875rem] text-grey">
                      release {releaseTime(r.release)}
                    </span>
                  ) : null}
                </td>
                <td className={CELL}>
                  {r.visits.toLocaleString('en-US')}
                  {r.errors > 0 ? <Wrong>{count(r.errors, 'error')}</Wrong> : null}
                </td>
                <td className={CELL}>{pair(r.opening_p50_ms, r.opening_p90_ms)}</td>
                <td className={CELL}>{pair(r.cards_p50_ms, r.cards_p90_ms)}</td>
                <td className={CELL}>{pair(r.request_p50_ms, r.request_p90_ms)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
