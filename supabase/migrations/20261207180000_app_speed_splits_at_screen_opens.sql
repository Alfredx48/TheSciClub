-- ============================================================================
-- App speed splits an action when a new screen opens
-- ============================================================================
-- The owner, 2026-12-07: Admin › Stats › App speed showed Home rows with
-- 28–32 RPCs each when a member moved Home → Events within a second, because
-- public.admin_app_speed (20261205210000) started a new action only after a
-- 1-second gap after all earlier requests finished.
--
-- Why public.page_speed_samples cannot supply those boundaries directly:
--   1. Its `visit` is a random per-page-load id from the browser, not the
--      scrambled auth sign-in session (`request_log.visit`).
--   2. It samples only one page load in three (ONE_VISIT_IN = 3).
--   3. It stores load/request durations flushed on hide, not a screen-opened
--      timestamp for each navigation.
--
-- What changes:
--   1. public.screen_opens keeps (visit, at, screen) for 7 days (same window
--      and daily HMAC key as public.request_log, cleaned by tidy_request_logs).
--   2. public.log_page_speed also accepts `kind = 'screen'` items (already
--      flushed with keepalive on hide, already excluded from admin_app_speed
--      and timedFetch, and silently skipped by older databases). It computes
--      `visit` on the server from auth.jwt() ->> 'session_id' using
--      private.request_log_keys and computes `at = now() - ms` (the elapsed ms
--      since the screen opened), cancelling out device clock skew and one-way
--      network latency.
--   3. public.admin_app_speed starts a new action on either the existing 1 s
--      gap OR a screen_opens row whose effective boundary (o.at - 300 ms)
--      falls in (prev_at, r.at] — written index-friendly as
--      o.at > prev_at + 300 ms and o.at <= r.at + 300 ms. The 300 ms early
--      tolerance absorbs one-way latency jitter when the hide-time flush
--      arrives slower than the new screen's first reads (so o.at lands just
--      after them, e.g. 50–250 ms on mobile networks) while staying below
--      normal tap time after a previous screen's reads. Because consecutive
--      (prev_at + 300 ms, r.at + 300 ms] intervals are disjoint, a single
--      screen_opens row can start at most one action (the first request at or
--      after o.at - 300 ms). Output shape is unchanged, so admin/app-speed.tsx
--      needs no change.
--
-- How history shifts: once applied and clients send screen opens, fast
-- screen-to-screen moves (within 1 s) that previously merged into one action
-- split into separate actions — page-load counts rise slightly while RPCs per
-- page load and delay drop for screens (like Home) that used to absorb the
-- next screen's reads. Earlier history without screen_opens rows keeps the
-- 1-second gap rule unchanged.
--
-- Undo: supabase/undo/20261207180000.sql.
-- ============================================================================

create table public.screen_opens (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  visit      text not null,
  at         timestamptz not null,
  screen     text not null check (char_length(screen) between 1 and 80)
);

create index screen_opens_visit_at_idx on public.screen_opens (visit, at);
create index screen_opens_at_idx on public.screen_opens (at);
create index screen_opens_created_idx on public.screen_opens (created_at);

alter table public.screen_opens enable row level security;
revoke all on public.screen_opens from public, anon, authenticated;

comment on table public.screen_opens is
  'When each screen opened per scrambled sign-in visit, written by log_page_speed and read by admin_app_speed to split actions across screens. Kept 7 days. See 20261207180000.';

-- ------------------------------------------------------------ writing --

create or replace function public.log_page_speed(samples jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_session text;
  today     date;
  day_key   bytea;
  v_visit   text;
begin
  if jsonb_typeof(samples) <> 'array' or jsonb_array_length(samples) = 0 then
    return;
  end if;

  if exists (
    select 1
      from (select value as s from jsonb_array_elements(samples) limit 50) x
     where s->>'kind' in ('load', 'request')
  ) and (select count(*) from public.page_speed_samples
          where created_at > now() - interval '10 minutes') <= 20000 then
    insert into public.page_speed_samples
      (visit, kind, screen, metric, ms, ok, signed_in, installed, mobile, connection, release, failure, platform)
    select left(s->>'visit', 40),
           s->>'kind',
           left(s->>'screen', 80),
           left(s->>'metric', 80),
           least(greatest(round((s->>'ms')::numeric), 0), 600000)::integer,
           coalesce((s->>'ok')::boolean, true),
           (select auth.uid()) is not null,
           coalesce((s->>'installed')::boolean, false),
           coalesce((s->>'mobile')::boolean, false),
           nullif(left(s->>'connection', 12), ''),
           nullif(left(s->>'release', 20), ''),
           nullif(left(s->>'failure', 16), ''),
           case when s->>'platform' in ('ios-app', 'android-app', 'home-screen', 'browser')
                then s->>'platform' end
      from (select value as s from jsonb_array_elements(samples) limit 50) x
     where s->>'kind' in ('load', 'request')
       and char_length(coalesce(s->>'visit', '')) between 8 and 40
       and char_length(coalesce(s->>'screen', '')) >= 1
       and char_length(coalesce(s->>'metric', '')) >= 1
       and jsonb_typeof(s->'ms') = 'number';
  end if;

  if exists (
    select 1
      from (select value as s from jsonb_array_elements(samples) limit 50) x
     where s->>'kind' = 'screen'
  ) then
    v_session := nullif((select auth.jwt() ->> 'session_id'), '');
    if v_session is not null and (
      select count(*) from public.screen_opens
       where created_at > now() - interval '10 minutes'
    ) <= 20000 then
      today := (now() at time zone 'America/Los_Angeles')::date;
      insert into private.request_log_keys (day, key)
      values (today, extensions.gen_random_bytes(32))
      on conflict (day) do nothing;
      select k.key into day_key from private.request_log_keys k where k.day = today;
      v_visit := left(
        encode(extensions.hmac(v_session, encode(day_key, 'hex'), 'sha256'), 'hex'),
        16
      );

      insert into public.screen_opens (visit, at, screen)
      select v_visit,
             now() - make_interval(
               secs => least(greatest(round((s->>'ms')::numeric), 0), 86400000) / 1000.0
             ),
             left(s->>'screen', 80)
        from (select value as s from jsonb_array_elements(samples) limit 50) x
       where s->>'kind' = 'screen'
         and char_length(coalesce(s->>'screen', '')) >= 1
         and jsonb_typeof(s->'ms') = 'number';
    end if;
  end if;
end;
$$;

revoke all on function public.log_page_speed(jsonb) from public;
grant execute on function public.log_page_speed(jsonb) to anon, authenticated;

-- ------------------------------------------------------------ tidying --

create or replace function private.tidy_request_logs()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.request_log_5min (bucket, endpoint, requests, p50_ms, p90_ms, max_ms, errors)
  select to_timestamp(floor(extract(epoch from r.at) / 300) * 300),
         r.endpoint,
         count(*),
         (percentile_cont(0.5) within group (order by r.ms))::integer,
         (percentile_cont(0.9) within group (order by r.ms))::integer,
         max(r.ms),
         count(*) filter (where r.status >= 500 or r.status = 0)
    from public.request_log r
   where r.at < to_timestamp(floor(extract(epoch from now()) / 300) * 300)
     and r.at > now() - interval '3 hours'
   group by 1, 2
  on conflict (bucket, endpoint) do update
    set requests = excluded.requests, p50_ms = excluded.p50_ms, p90_ms = excluded.p90_ms,
        max_ms = excluded.max_ms, errors = excluded.errors;

  delete from public.request_log where at < now() - interval '7 days';
  delete from public.screen_opens where at < now() - interval '7 days';
  delete from public.request_log_5min where bucket < now() - interval '90 days';
  delete from public.query_stats where at < now() - interval '30 days';
  delete from private.request_log_keys
   where day < (now() at time zone 'America/Los_Angeles')::date;
end;
$$;

revoke all on function private.tidy_request_logs() from public, anon, authenticated;

-- ------------------------------------------------------------ reading --

create or replace function public.admin_app_speed(p_span text default 'hour')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  span text := coalesce(p_span, 'hour');
  unit text;
  through timestamptz;
  t0 timestamptz;
  t1 timestamptz;
  slots integer;
  zone constant text := 'America/Los_Angeles';
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the request logs.' using errcode = '42501';
  end if;
  if span not in ('hour', '48h', '7d') then
    raise exception 'The span is hour, 48h or 7d.' using errcode = '22023';
  end if;

  select max(r.at) into through from public.request_log r;
  if span = 'hour' then
    unit := 'minute';
    slots := 60;
    t1 := date_trunc('minute', coalesce(through, now())) + interval '1 minute';
    t0 := t1 - interval '60 minutes';
  elsif span = '48h' then
    unit := 'hour';
    slots := 48;
    t1 := date_trunc('hour', now()) + interval '1 hour';
    t0 := t1 - interval '48 hours';
  else
    unit := 'day';
    slots := 7;
    t1 := (date_trunc('day', now() at time zone zone) + interval '1 day') at time zone zone;
    t0 := (date_trunc('day', now() at time zone zone) - interval '6 days') at time zone zone;
  end if;

  return (
    with r as (
      -- A minute before the window too, so an action that began just
      -- before it is not cut in two.
      select l.id, l.visit, l.at, l.at + make_interval(secs => coalesce(l.ms, 0) / 1000.0) as done,
             l.endpoint
        from public.request_log l
       where l.at >= t0 - interval '1 minute' and l.at < t1
         and l.visit is not null
         and l.device is distinct from 'server'
         and l.endpoint not in (
           'rpc:note_here', 'rpc:note_active_day', 'rpc:note_in_the_app', 'rpc:note_device',
           'rpc:note_my_push_device', 'rpc:log_page_speed', 'rpc:log_push_deliveries',
           'rpc:push_owed', 'rpc:store_request_logs', 'rpc:admin_app_speed',
           'auth:token', 'realtime')
    ),
    with_prev as (
      select r.*,
             lag(r.at) over (partition by r.visit order by r.at, r.id) as prev_at,
             max(r.done) over (partition by r.visit order by r.at, r.id
                               rows between unbounded preceding and 1 preceding) as prev_done
        from r
    ),
    marked as (
      select w.*,
             case when w.prev_at is null
                    or w.at > w.prev_done + interval '1 second'
                    or exists (
                         -- Effective boundary is (o.at - 300 ms), written with
                         -- the offset on the request side so screen_opens_visit_at_idx
                         -- stays an index range scan. Disjoint half-open intervals
                         -- guarantee one screen_opens row starts at most one action.
                         select 1
                           from public.screen_opens o
                          where o.visit = w.visit
                            and o.at > w.prev_at + interval '300 milliseconds'
                            and o.at <= w.at + interval '300 milliseconds'
                       )
                  then 1 else 0 end as starts
        from with_prev w
    ),
    numbered as (
      select m.*, sum(m.starts) over (partition by m.visit order by m.at, m.id) as action
        from marked m
    ),
    actions as (
      select n.visit,
             min(n.at) as started,
             count(*) as rpcs,
             extract(epoch from max(n.done) - min(n.at)) * 1000 as ms,
             mode() within group (order by s.section) as section
        from numbered n
        left join private.app_speed_sections s on s.endpoint = n.endpoint
       group by n.visit, n.action
    ),
    placed as (
      select a.*,
             case when unit = 'day'
                  then (a.started at time zone zone)::date - (t0 at time zone zone)::date
                  else floor(extract(epoch from a.started - t0)
                             / (case unit when 'minute' then 60 else 3600 end))::integer
             end as slot
        from actions a
       where a.started >= t0 and a.started < t1
    ),
    sums as (
      select coalesce(p.section, 'all') as section, p.slot,
             jsonb_build_array(
               count(*),
               round(avg(p.rpcs), 1),
               round(percentile_cont(0.5) within group (order by p.ms)),
               round(avg(p.ms)),
               round(percentile_cont(0.9) within group (order by p.ms)),
               round(max(p.ms)),
               count(distinct p.visit)) as v
        from placed p
       group by grouping sets ((p.section, p.slot), (p.slot))
      having grouping(p.section) = 1 or p.section is not null
    ),
    series as (
      select k.section,
             jsonb_agg(coalesce(s.v, 'null'::jsonb) order by g.slot) as points
        from (values ('all'), ('home'), ('peers'), ('chats'), ('events'), ('me'),
                     ('notifications'), ('wheelies')) as k(section)
       cross join generate_series(0, slots - 1) as g(slot)
        left join sums s on s.section = k.section and s.slot = g.slot
       group by k.section
    )
    select jsonb_build_object(
      'span', span,
      'unit', unit,
      'from', t0,
      'through', through,
      'buckets', slots,
      'sections', (select jsonb_object_agg(series.section, series.points) from series))
  );
end;
$$;

revoke all on function public.admin_app_speed(text) from public, anon;
grant execute on function public.admin_app_speed(text) to authenticated;
