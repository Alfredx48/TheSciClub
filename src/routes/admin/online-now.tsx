import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getSupabase } from '@/lib/supabase';
import { SmallButton } from '@/routes/admin/controls';

/**
 * Who has the club open right now (the owner, 2026-12-03: "see how many people
 * are live actively on the app and who they are"). Each open copy notes itself
 * about once a minute while on screen (src/lib/here.ts); this lists who did in
 * the last two minutes (admin_online_now, 20261204170000), read again every
 * 30 seconds while Admin is on screen.
 */

interface Online {
  member_id: string;
  display_name: string;
  started_at: string;
  seen_at: string;
  surface: 'browser' | 'home_screen' | 'app';
  os: string | null;
}

const READ_EVERY_MS = 30_000;
const FIRST = 8;

export function howWords(surface: Online['surface'], os: string | null): string {
  if (surface === 'app')
    return os === 'Android' ? 'Android app' : os === 'iPadOS' ? 'iPad app' : 'iPhone app';
  if (surface === 'home_screen') return 'Home Screen app';
  return os ? `Website on ${os}` : 'Website';
}

function forWords(startedAt: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - new Date(startedAt).getTime()) / 60_000));
  if (minutes < 1) return 'just opened';
  if (minutes < 60) return `for ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `for ${hours} h ${rest} min` : `for ${hours} h`;
}

export function OnlineNow() {
  const [online, setOnline] = useState<Online[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    let live = true;
    function read() {
      if (document.visibilityState !== 'visible') return;
      void Promise.resolve(getSupabase().rpc('admin_online_now')).then(
        (result: { data: Online[] | null; error: unknown }) => {
          if (!live) return;
          setNow(Date.now());
          if (result.error || !result.data) setFailed(true);
          else {
            setFailed(false);
            setOnline(result.data);
          }
        },
      );
    }
    read();
    const timer = window.setInterval(read, READ_EVERY_MS);
    document.addEventListener('visibilitychange', read);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', read);
    };
  }, []);

  const shown = online && !all ? online.slice(0, FIRST) : online;
  const count = online?.length ?? null;

  return (
    <section
      aria-labelledby="admin-online-now"
      className="mb-3 rounded-[14px] border border-line bg-paper p-3.5"
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className={`size-2.5 rounded-full ${count ? 'bg-[#22a06b]' : 'bg-line'}`}
        />
        <h2 id="admin-online-now" className="font-bold font-head text-[0.875rem] text-ink">
          Online now{count === null ? '' : ` · ${count}`}
        </h2>
      </div>
      <p className="mt-1 text-[0.75rem] text-grey leading-[1.45]">
        Members with the club open on screen in the last 2 minutes. Updates every 30 seconds.
      </p>
      {failed && !online ? (
        <p className="mt-2 text-[0.8125rem] text-grey">
          Could not read who is online. Trying again.
        </p>
      ) : online === null ? (
        <p className="mt-2 text-[0.8125rem] text-grey">Looking…</p>
      ) : online.length === 0 ? (
        <p className="mt-2 text-[0.8125rem] text-grey">Nobody has the club open right now.</p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {shown?.map((o) => (
            <li
              key={o.member_id}
              className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-2"
            >
              <Link
                to={`/peers/${o.member_id}`}
                className="min-w-0 truncate font-semibold text-[0.875rem] text-ink underline-offset-2 hover:underline"
              >
                {o.display_name}
              </Link>
              <span className="text-[0.8125rem] text-grey">
                {howWords(o.surface, o.os)} · {forWords(o.started_at, now)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {online && online.length > FIRST ? (
        <div className="mt-2">
          <SmallButton
            onClick={() => {
              setAll(!all);
            }}
          >
            {all ? 'Show fewer' : `Show all ${online.length}`}
          </SmallButton>
        </div>
      ) : null}
    </section>
  );
}
