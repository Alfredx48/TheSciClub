-- ============================================================================
-- App speed keeps 30 days, a day at a time
-- ============================================================================
-- The owner, 2026-12-10: "Can we add a 30 day view to the stats dash on app
-- speed." Admin › Stats › App speed is worked out from public.request_log,
-- which is kept 7 days (20261122040000), so there is nothing older to chart.
--
-- Keeping the raw log for 30 days would hold four times as many rows about
-- what each sign-in session asked for, on a database machine that is short of
-- memory, and a 30 day read would scan all of them. Instead:
--
--   1. public.app_speed_days keeps each finished day's seven numbers for the
--      whole app and for each section: the same numbers the 7 day view
--      charts, and nothing about any session. 8 rows a day, kept 90 days.
--   2. private.keep_app_speed_days() fills it from the raw log: the finished
--      days of the last six that are not settled yet (normally only
--      yesterday, once, soon after midnight Pacific). A day is settled once
--      it was kept 40 minutes or more after it ended: the log is copied every
--      30 minutes. Scheduled hourly at :47, which is no five-minute mark, and
--      it does nothing but one small lookup in the other 23 hours.
--   3. public.admin_app_speed('30d') reads 30 days: kept days from the table,
--      and today (with any day not kept yet) from the raw log as before.
--      Its answer adds `since`, where what is kept begins, so the page draws
--      no zero for a day from before anything was kept.
--   4. The grouping of requests into actions moves, unchanged, into
--      private.app_speed_points(unit, from, to, slots), so the reader and the
--      keeper count the same way. hour, 48h and 7d answer as they did.
--
-- History: applying this keeps the six finished days the raw log still holds.
-- The 30 day view starts with those and today, and grows by a day each day.
--
-- Undo: supabase/undo/20261210210000.sql.
-- ============================================================================

create table public.app_speed_days (
  day        date not null,
  section    text not null,
  actions    integer not null,
  rpcs_each  numeric,
  median_ms  numeric,
  average_ms numeric,
  p90_ms     numeric,
  worst_ms   numeric,
  visits     integer not null default 0,
  kept_at    timestamptz not null default now(),
  primary key (day, section)
);

alter table public.app_speed_days enable row level security;
revoke all on public.app_speed_days from public, anon, authenticated;

comment on table public.app_speed_days is
  'Each finished day (Pacific) of App speed: page loads, requests each, delays and sign-in sessions, for the whole app (section all) and each section. Numbers only. Written by private.keep_app_speed_days, read by admin_app_speed(''30d''), kept 90 days. A day with nothing has one row, section all, actions 0. See 20261210210000.';

-- ----------------------------------------------------------- counting --

-- The grouping from 20261207180000, as it was: only its window is handed in.
create or replace function private.app_speed_points(
  p_unit text,
  p_from timestamptz,
  p_to timestamptz,
  p_slots integer
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  unit text := p_unit;
  t0 timestamptz := p_from;
  t1 timestamptz := p_to;
  slots integer := p_slots;
  zone constant text := 'America/Los_Angeles';
begin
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
    select jsonb_object_agg(series.section, series.points) from series
  );
end;
$$;

revoke all on function private.app_speed_points(text, timestamptz, timestamptz, integer)
  from public, anon, authenticated;

-- ------------------------------------------------------------ keeping --

create or replace function private.keep_app_speed_days()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  zone constant text := 'America/Los_Angeles';
  today date := (now() at time zone zone)::date;
  first_day date;
  kept jsonb;
begin
  -- The raw log still holds the last six finished days whole. The earliest of
  -- them not settled yet, if any: from there through yesterday is counted again.
  select min(d.day) into first_day
    from (select today - back as day from generate_series(1, 6) as back) d
   where not exists (
     select 1 from public.app_speed_days k
      where k.day = d.day and k.section = 'all'
        and k.kept_at >= ((d.day + 1)::timestamp at time zone zone) + interval '40 minutes'
   );
  if first_day is null then
    return;
  end if;

  kept := private.app_speed_points(
    'day',
    first_day::timestamp at time zone zone,
    today::timestamp at time zone zone,
    today - first_day
  );

  delete from public.app_speed_days where day >= first_day and day < today;
  insert into public.app_speed_days
    (day, section, actions, rpcs_each, median_ms, average_ms, p90_ms, worst_ms, visits)
  select first_day + (p.slot - 1)::integer,
         s.key,
         coalesce((p.v ->> 0)::integer, 0),
         (p.v ->> 1)::numeric,
         (p.v ->> 2)::numeric,
         (p.v ->> 3)::numeric,
         (p.v ->> 4)::numeric,
         (p.v ->> 5)::numeric,
         coalesce((p.v ->> 6)::integer, 0)
    from jsonb_each(kept) s
   cross join lateral jsonb_array_elements(s.value) with ordinality as p(v, slot)
   -- A day with nothing still gets its whole-app row, so it reads as settled.
   where p.v <> 'null'::jsonb or s.key = 'all';

  delete from public.app_speed_days where day < today - 90;
end;
$$;

revoke all on function private.keep_app_speed_days() from public, anon, authenticated;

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
  today date := (now() at time zone zone)::date;
  live_from date;
  live jsonb;
  sections jsonb;
  since timestamptz;
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read the request logs.' using errcode = '42501';
  end if;
  if span not in ('hour', '48h', '7d', '30d') then
    raise exception 'The span is hour, 48h, 7d or 30d.' using errcode = '22023';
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
  elsif span = '7d' then
    unit := 'day';
    slots := 7;
    t1 := (date_trunc('day', now() at time zone zone) + interval '1 day') at time zone zone;
    t0 := (date_trunc('day', now() at time zone zone) - interval '6 days') at time zone zone;
  else
    unit := 'day';
    slots := 30;
    t1 := (today + 1)::timestamp at time zone zone;
    t0 := (today - 29)::timestamp at time zone zone;
  end if;

  if span <> '30d' then
    sections := private.app_speed_points(unit, t0, t1, slots);
  else
    -- Today from the raw log, with any day the keeper has not reached yet
    -- (yesterday, in the first minutes after midnight); the rest as kept.
    select greatest(today - 6, least(today, coalesce(max(k.day) + 1, today - 6)))
      into live_from
      from public.app_speed_days k
     where k.section = 'all';
    live := private.app_speed_points(
      'day', live_from::timestamp at time zone zone, t1, today - live_from + 1);

    select jsonb_object_agg(x.section, x.points) into sections
      from (
        select k.section,
               jsonb_agg(
                 case when g.day >= live_from
                        then coalesce(live -> k.section -> (g.day - live_from), 'null'::jsonb)
                      when d.actions > 0
                        then jsonb_build_array(d.actions, d.rpcs_each, d.median_ms, d.average_ms,
                                               d.p90_ms, d.worst_ms, d.visits)
                      else 'null'::jsonb end
                 order by g.day) as points
          from (values ('all'), ('home'), ('peers'), ('chats'), ('events'), ('me'),
                       ('notifications'), ('wheelies')) as k(section)
         cross join (select today - back as day from generate_series(0, 29) as back) g
          left join public.app_speed_days d on d.section = k.section and d.day = g.day
         group by k.section
      ) x;

    select least(live_from, min(k.day))::timestamp at time zone zone into since
      from public.app_speed_days k
     where k.day >= today - 29;
  end if;

  return jsonb_build_object(
    'span', span,
    'unit', unit,
    'from', t0,
    'through', through,
    'buckets', slots,
    'sections', sections)
    || case when span = '30d' then jsonb_build_object('since', since) else '{}'::jsonb end;
end;
$$;

revoke all on function public.admin_app_speed(text) from public, anon;
grant execute on function public.admin_app_speed(text) to authenticated;

-- ---------------------------------------------------------- scheduling --

do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'keep-app-speed-days';
  perform cron.schedule('keep-app-speed-days', '47 * * * *', 'select private.keep_app_speed_days()');
end;
$$;

-- The days the raw log still holds.
select private.keep_app_speed_days();
