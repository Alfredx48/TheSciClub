-- Undo for 20261210210000_app_speed_keeps_30_days.sql: stops the hourly
-- keeper, restores admin_app_speed as 20261207180000 left it (hour, 48h, 7d,
-- counting inline), and drops the keeper, the counting function and
-- public.app_speed_days. Safe under a live admin site: its 30 days pill then
-- answers "The span is hour, 48h or 7d." until the page is undone too.

do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'keep-app-speed-days';
end;
$$;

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

drop function if exists private.keep_app_speed_days();
drop function if exists private.app_speed_points(text, timestamptz, timestamptz, integer);
drop table if exists public.app_speed_days;
