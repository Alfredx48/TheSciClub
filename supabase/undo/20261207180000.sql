-- Undo for 20261207180000_app_speed_splits_at_screen_opens.sql: restores
-- admin_app_speed (1-second gap only), log_page_speed (load/request only),
-- and tidy_request_logs, and drops public.screen_opens. Safe under a live
-- website: clients sending kind='screen' are skipped silently by the restored
-- log_page_speed.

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
    marked as (
      select r.*,
             case when r.at > coalesce(
                    max(r.done) over (partition by r.visit order by r.at, r.id
                                      rows between unbounded preceding and 1 preceding),
                    '-infinity'::timestamptz) + interval '1 second'
                  then 1 else 0 end as starts
        from r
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

create or replace function public.log_page_speed(samples jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if jsonb_typeof(samples) <> 'array' or jsonb_array_length(samples) = 0 then
    return;
  end if;
  if (select count(*) from public.page_speed_samples
       where created_at > now() - interval '10 minutes') > 20000 then
    return;
  end if;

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
end;
$$;

revoke all on function public.log_page_speed(jsonb) from public;
grant execute on function public.log_page_speed(jsonb) to anon, authenticated;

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
  delete from public.request_log_5min where bucket < now() - interval '90 days';
  delete from public.query_stats where at < now() - interval '30 days';
  delete from private.request_log_keys
   where day < (now() at time zone 'America/Los_Angeles')::date;
end;
$$;

revoke all on function private.tidy_request_logs() from public, anon, authenticated;

drop table if exists public.screen_opens;
