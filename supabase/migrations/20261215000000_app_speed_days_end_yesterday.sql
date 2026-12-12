-- ============================================================================
-- App speed's 7 and 30 days end with yesterday
-- ============================================================================
-- The owner, 2026-12-12: "On admin app speed if the user is looking at seven
-- day or 30 day, ignore the current day, which is not complete and can skew
-- the stats."
--
-- Both views ended with today, a day still filling: few page loads in the
-- morning, its users and averages read as a drop. Now they are the 7 or 30
-- whole days before today (Pacific time), and Last hour and 48 hours show
-- today as before.
--
-- Each day comes from the numbers kept as it ends (public.app_speed_days,
-- 20261210210000) or, for a day the keeper has not reached, from the raw
-- request log. The log is kept 7 days, so its oldest day is cut short; a day
-- that began before the log's first entry and was never kept has no point
-- rather than a short count. `since` says where whole days begin, for both
-- views now.
--
-- Only Admin › Stats › App speed reads this. Undo: 20261210210000's
-- admin_app_speed.
-- ============================================================================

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

  select max(r.at), min(r.at) into through, oldest from public.request_log r;

  if span = 'hour' then
    unit := 'minute';
    slots := 60;
    t1 := date_trunc('minute', coalesce(through, now())) + interval '1 minute';
    t0 := t1 - interval '60 minutes';
    sections := private.app_speed_points(unit, t0, t1, slots);
  elsif span = '48h' then
    unit := 'hour';
    slots := 48;
    t1 := date_trunc('hour', now()) + interval '1 hour';
    t0 := t1 - interval '48 hours';
    sections := private.app_speed_points(unit, t0, t1, slots);
  else
    unit := 'day';
    slots := case when span = '7d' then 7 else 30 end;
    first_day := today - slots;
    t0 := first_day::timestamp at time zone zone;
    t1 := today::timestamp at time zone zone;

    -- The raw log for the days the keeper has not reached (yesterday, in the
    -- first minutes after midnight, or the days before it began keeping).
    select greatest(first_day, least(today, coalesce(max(k.day) + 1, first_day)))
      into live_from
      from public.app_speed_days k
     where k.section = 'all' and k.day <= last_day;
    if live_from <= last_day then
      live := private.app_speed_points(
        'day', live_from::timestamp at time zone zone, t1, last_day - live_from + 1);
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
               where k.section = 'all' and k.day between first_day and last_day),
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

revoke all on function public.admin_app_speed(text) from public, anon;
grant execute on function public.admin_app_speed(text) to authenticated;
