import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { setHeatmapMode, useHeatmapMode } from '@/lib/heatmap-mode';
import { usePauseTrialReplay } from '@/lib/posthog';
import { findActiveScroller, hasSensitiveOverlay } from '@/lib/posthog/replay';
import { classifyTrialScreen, isHeatmapScreen } from '@/lib/posthog/screens';
import { getSupabase } from '@/lib/supabase';

import { groupTaps, type Point } from './trial-analytics-spots';

interface Result {
  points: Point[];
  partial: boolean;
}

const pages = {
  '/events': 'Events',
  '/home': 'Home',
  '/peers': 'Peers header',
  '/wheelie-points': 'Points guide',
  '/about': 'About',
  '/terms': 'Terms',
  '/privacy': 'Privacy',
};

function Spots({ points, header }: { points: Point[]; header: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let frame = 0;
    let width = 0;
    let spots: Point[] = [];
    let peak = 1;
    function paint() {
      frame = 0;
      if (!canvas || !ctx) return;
      if (width !== innerWidth) {
        width = innerWidth;
        spots = groupTaps(points, width);
        peak = spots.at(-1)?.count ?? 1;
      }
      canvas.width = innerWidth;
      canvas.height = innerHeight;
      const region = header
        ? document.querySelector('header[data-trial-map="/peers/header"]')?.getBoundingClientRect()
        : null;
      if ((header && !region?.height) || hasSensitiveOverlay()) return;
      const holder = findActiveScroller();
      const box = holder?.getBoundingClientRect();
      if (region) {
        ctx.beginPath();
        ctx.rect(region.left, region.top, region.width, region.height);
        ctx.clip();
      }
      for (const point of spots) {
        const x = point.x * innerWidth;
        const y = point.y - (point.fixed ? 0 : scrollY + (holder?.scrollTop ?? 0));
        if (y < 0 || y > innerHeight || (!point.fixed && box && (y < box.top || y > box.bottom)))
          continue;
        const ratio = peak === 1 ? 0 : (point.count - 1) / (peak - 1);
        const color =
          ratio === 1
            ? '#ef233c'
            : ratio >= 0.65
              ? '#fa681e'
              : ratio >= 0.35
                ? '#ffbf19'
                : ratio > 0
                  ? '#08b7ad'
                  : '#2477f3';
        const radius = 18 + ratio * 13;
        const glow = ctx.createRadialGradient(x, y, 0, x, y, radius);
        glow.addColorStop(0, color);
        glow.addColorStop(0.42, color + 'cd');
        glow.addColorStop(1, color + '00');
        ctx.fillStyle = glow;
        ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
        ctx.font = 'bold 12px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#0c1938';
        ctx.fillStyle = 'white';
        const label = String(point.count);
        ctx.strokeText(label, x, y, 24);
        ctx.fillText(label, x, y, 24);
      }
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(paint);
    }
    const observer = new MutationObserver((records) => {
      if (records.some((r) => r.target !== canvas)) schedule();
    });
    observer.observe(document.body, { subtree: true, attributes: true, childList: true });
    document.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      document.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, [points, header]);
  return (
    <canvas
      ref={ref}
      style={{ position: 'fixed', inset: 0, zIndex: 1000, pointerEvents: 'none' }}
    />
  );
}

function Layer({ query, visible, header }: { query: string; visible: boolean; header: boolean }) {
  const [result, setResult] = useState<Result>();
  const [message, setMessage] = useState('Loading heatmap…');
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const { data } = await getSupabase().auth.getSession();
      if (controller.signal.aborted) return;
      if (!data.session) throw Error();
      const response = await fetch('/analytics/map?' + query, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        headers: { Authorization: 'Bearer ' + data.session.access_token },
        signal: controller.signal,
      });
      if (!response.ok) {
        setMessage(
          response.status === 503
            ? 'PostHog read access needs setup.'
            : response.status === 403
              ? 'Admin access required.'
              : response.status === 429
                ? 'Too many requests. Try again shortly.'
                : 'Could not load heatmap.',
        );
        return;
      }
      const next = (await response.json()) as Result;
      if (!Array.isArray(next.points)) throw Error();
      setResult(next);
    }
    void load().catch(() => {
      if (!controller.signal.aborted) setMessage('Could not load heatmap.');
    });
    return () => {
      controller.abort();
    };
  }, [query]);
  const count = result?.points.reduce((n, p) => n + p.count, 0);
  return (
    <>
      {visible &&
        result &&
        createPortal(<Spots points={result.points} header={header} />, document.body)}
      <span role="status" className="min-w-0 text-center text-xs">
        {result
          ? count
            ? count.toLocaleString() + (result.partial ? '+' : '') + ' taps'
            : 'No taps here'
          : message}
      </span>
    </>
  );
}

export default function Viewer() {
  usePauseTrialReplay(true);
  const enabled = useHeatmapMode();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  // Consume old viewer links once, so Back cannot override Settings. A link
  // alone should not change the saved preference on a shared browser.
  useEffect(() => {
    const params = new URLSearchParams(search);
    if (params.get('heatmap') !== '1') return;
    if (!enabled) setHeatmapMode(true, 'tab');
    params.delete('heatmap');
    void navigate({ pathname, search: params.toString() }, { replace: true });
  }, [enabled, navigate, pathname, search]);
  const [bottom, setBottom] = useState(true);
  const [open, setOpen] = useState(false);
  const [visible, setVisible] = useState(true);
  const [type, setType] = useState('click');
  const [days, setDays] = useState('7');
  const [width, setWidth] = useState(innerWidth < 704 ? 'phone' : '');
  const [actual, setActual] = useState(innerWidth);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let timer: number;
    function resize() {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        setActual(innerWidth);
      }, 250);
    }
    window.addEventListener('resize', resize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', resize);
    };
  }, []);
  const route = classifyTrialScreen(pathname);
  const header = route === '/peers';
  if (!isHeatmapScreen(route) && !header) return null;
  const screen = header ? '/peers/header' : route;
  const query = new URLSearchParams({
    screen,
    type,
    days,
    width: width || String(actual),
  }).toString();
  const control =
    'min-h-10 rounded-xl border border-slate-300 bg-white px-2 text-sm font-semibold text-slate-900';
  return (
    <aside
      aria-label="Test heatmap"
      data-trial-no-capture=""
      style={{
        position: 'fixed',
        zIndex: 1001,
        right: open || !bottom ? 10 : undefined,
        left: !open && bottom ? 10 : undefined,
        top: bottom ? undefined : 'calc(env(safe-area-inset-top) + 10px)',
        bottom: bottom ? 'calc(env(safe-area-inset-bottom) + 76px)' : undefined,
        maxWidth: 'calc(100vw - 20px)',
        maxHeight: '85dvh',
        overflowY: 'auto',
        background: '#132641',
        color: 'white',
        borderRadius: 18,
        padding: 10,
        boxShadow: '0 4px 22px #00142f33',
        fontSize: 14,
      }}
    >
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          className="min-h-9 px-2 font-bold"
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
          }}
        >
          {open ? 'Collapse' : 'Heatmap'}
        </button>
        <button
          type="button"
          className="min-h-9 px-1"
          aria-label={bottom ? 'Move to top' : 'Move to bottom'}
          onClick={() => {
            setBottom(!bottom);
          }}
        >
          {bottom ? '↑' : '↓'}
        </button>
        <Layer key={query + ':' + String(retry)} query={query} visible={visible} header={header} />
      </div>
      {open && (
        <div className="mt-1 grid gap-2" style={{ width: 'min(336px, calc(100vw - 40px))' }}>
          <div className="grid grid-cols-2 gap-2">
            <select
              className={control}
              aria-label="Screen"
              value={route}
              onChange={(e) => void navigate(e.target.value)}
            >
              {Object.entries(pages).map(([path, label]) => (
                <option key={path} value={path}>
                  {label}
                </option>
              ))}
              {route === '/events/:id' && <option value={route}>All event pages</option>}
              {route === '/organizations' && <option value={route}>All organizations</option>}
            </select>
            <select
              className={control}
              aria-label="Tap type"
              value={type}
              onChange={(e) => {
                setType(e.target.value);
              }}
            >
              <option value="click">All clicks</option>
              <option value="rageclick">Rage clicks</option>
              <option value="deadclick">Dead clicks</option>
            </select>
            <select
              className={control}
              aria-label="Date range"
              value={days}
              onChange={(e) => {
                setDays(e.target.value);
              }}
            >
              <option value="1">Last day</option>
              <option value="7">Last 7 days</option>
              <option value="30">Last 30 days</option>
            </select>
            <select
              className={control}
              aria-label="Recorded width"
              value={width}
              onChange={(e) => {
                setWidth(e.target.value);
              }}
            >
              <option value="">Here · {actual}px</option>
              <option value="phone">All phones</option>
              {[360, 390, 393, 425, 768, 1024, 1440].map((w) => (
                <option value={w} key={w}>
                  Near {w}px
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2 px-1 text-xs font-semibold">
            Fewer taps
            <span
              className="h-2 flex-1 rounded-full"
              style={{
                background: 'linear-gradient(90deg,#2477f3,#08b7ad,#ffbf19,#fa681e,#ef233c)',
              }}
            />
            More taps
          </div>
          <p className="px-1 text-xs leading-5">
            {type === 'rageclick'
              ? 'A rage click is a burst of 3 or more taps near the same spot in one second. '
              : type === 'deadclick'
                ? 'A dead click is a tap with no detected page response within one second. '
                : 'Numbers show taps grouped by location. '}
            {width ? 'Positions may shift across layouts. ' : 'Positions are approximate. '}
            {header
              ? 'Only the unfiltered list header is mapped.'
              : route === '/events'
                ? 'Open a card to see all event pages combined.'
                : ''}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              className={control}
              onClick={() => {
                setVisible(!visible);
              }}
            >
              {visible ? 'Hide spots' : 'Show spots'}
            </button>
            <button
              type="button"
              className={control}
              onClick={() => {
                setRetry(retry + 1);
              }}
            >
              Reload
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
