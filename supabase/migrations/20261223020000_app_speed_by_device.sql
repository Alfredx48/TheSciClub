-- ============================================================================
-- App speed for one kind of device
-- ============================================================================
-- The owner, 2026-12-22: "can we add a selector on the app speed page to
-- select by device and maybe app version."
--
-- admin_app_speed takes p_device: iphone (iPads too), android or computer, as
-- public.request_log has it, or nothing for all of them as before. The logs do
-- not say which version of the app asked, nor whether it was the store app or
-- a browser; Cloudflare stats › App speed, whose log does, offers both.
--
-- The kept days (public.app_speed_days) are of all devices together, so with a
-- device the 7 and 30 day views count the raw log, which goes back 7 days:
-- the days before it have no point, and `since` says where they begin.
--
-- Both functions get one more argument with a default, so they are dropped and
-- made again: beside the old one, a call without it would fit both. An admin
-- site from before this calls with p_span alone and is answered as before, and
-- so does private.keep_app_speed_days.
--
-- Undo: supabase/undo/20261223020000.sql.
-- ============================================================================

drop function public.admin_app_speed(text);
drop function private.app_speed_points(text, timestamptz, timestamptz, integer);

create function private.app_speed_points(
  p_unit text,
  p_from timestamptz,
  p_to timestamptz,
  p_slots integer,
  p_device text default null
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
         and (p_device is null or l.device = p_device)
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

revoke all on function private.app_speed_points(text, timestamptz, timestamptz, integer, text)
  from public, anon, authenticated;

create function public.admin_app_speed(p_span text default 'hour', p_device text default null)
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
  first_day date;
  last_day date := (now() at time zone zone)::date - 1;
  oldest timestamptz;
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

  if p_device is not null and p_device not in ('iphone', 'android', 'computer') then
    raise exception 'The device is iphone, android or computer.' using errcode = '22023';
  end if;

  select max(r.at), min(r.at) into through, oldest from public.request_log r;

  if span = 'hour' then
    unit := 'minute';
    slots := 60;
    t1 := date_trunc('minute', coalesce(through, now())) + interval '1 minute';
    t0 := t1 - interval '60 minutes';
    sections := private.app_speed_points(unit, t0, t1, slots, p_device);
  elsif span = '48h' then
    unit := 'hour';
    slots := 48;
    t1 := date_trunc('hour', now()) + interval '1 hour';
    t0 := t1 - interval '48 hours';
    sections := private.app_speed_points(unit, t0, t1, slots, p_device);
  else
    unit := 'day';
    slots := case when span = '7d' then 7 else 30 end;
    first_day := today - slots;
    t0 := first_day::timestamp at time zone zone;
    t1 := today::timestamp at time zone zone;

    -- The raw log for the days the keeper has not reached (yesterday, in the
    -- first minutes after midnight, or the days before it began keeping).
    -- One kind of device: every day from the raw log, as the kept days do not
    -- say which device.
    select greatest(first_day, least(today, coalesce(max(k.day) + 1, first_day)))
      into live_from
      from public.app_speed_days k
     where k.section = 'all' and k.day <= last_day and p_device is null;
    if live_from <= last_day then
      live := private.app_speed_points(
        'day', live_from::timestamp at time zone zone, t1, last_day - live_from + 1, p_device);
    end if;

    select jsonb_object_agg(x.section, x.points) into sections
      from (
        select k.section,
               jsonb_agg(
                 case when g.day >= live_from
                        then case when oldest is null
                                    or (g.day::timestamp at time zone zone) < oldest
                                  then 'null'::jsonb
                                  else coalesce(live -> k.section -> (g.day - live_from), 'null'::jsonb)
                             end
                      when d.actions > 0
                        then jsonb_build_array(d.actions, d.rpcs_each, d.median_ms, d.average_ms,
                                               d.p90_ms, d.worst_ms, d.visits)
                      else 'null'::jsonb end
                 order by g.day) as points
          from (values ('all'), ('home'), ('peers'), ('chats'), ('events'), ('me'),
                       ('notifications'), ('wheelies')) as k(section)
         cross join (select last_day - back as day from generate_series(0, slots - 1) as back) g
          left join public.app_speed_days d on d.section = k.section and d.day = g.day
         group by k.section
      ) x;

    -- Where whole days begin: the oldest kept day in the view, or the first
    -- day the raw log holds from its start.
    select least(
             (select min(k.day) from public.app_speed_days k
               where k.section = 'all' and k.day between first_day and last_day
                 and p_device is null),
             case when oldest is null then null
                  else greatest(live_from,
                                case when ((oldest at time zone zone)::date)::timestamp at time zone zone < oldest
                                     then (oldest at time zone zone)::date + 1
                                     else (oldest at time zone zone)::date end)
             end
           )::timestamp at time zone zone
      into since;
  end if;

  return jsonb_build_object(
    'span', span,
    'unit', unit,
    'from', t0,
    'through', through,
    'buckets', slots,
    'sections', sections)
    || case when unit = 'day' then jsonb_build_object('since', since) else '{}'::jsonb end;
end;
$$;

revoke all on function public.admin_app_speed(text, text) from public, anon;
grant execute on function public.admin_app_speed(text, text) to authenticated;
