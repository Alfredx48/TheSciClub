-- ============================================================================
-- Watch realtime.messages daily partitions in watch-the-app
-- ============================================================================
-- Per-member Broadcast (20261210010000) writes into realtime.messages, which
-- Supabase Realtime partitions daily in UTC (realtime.messages_YYYY_MM_DD).
-- If a partition is missing, inserts warn and drop live-update frames without
-- failing user writes.
--
-- Add a read-only catalog check (pg_inherits + pg_class + pg_namespace) for
-- today's and tomorrow's (UTC) partitions to private.watch_the_app(), keeping
-- its existing schedule untouched. When either is missing, open one
-- 'realtime_partitions' alert in private.admin_alerts (pushing admins and
-- surfacing in admin_uptime / admin_attention), and close it once both
-- partitions are present again.
--
-- Probe: supabase/tests/watch-realtime-partitions.sql
-- Undo:  supabase/undo/20261210020000.sql
-- ============================================================================

alter table private.admin_alerts
  drop constraint admin_alerts_kind_check,
  add constraint admin_alerts_kind_check
    check (kind in ('app_down', 'server_errors', 'realtime_partitions'));

create or replace function private.missing_realtime_message_partitions(
  p_now timestamptz default now()
)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  with expected as (
    select d::date as day,
           'messages_' || to_char(d, 'YYYY_MM_DD') as part_name
      from generate_series(
        (p_now at time zone 'UTC')::date,
        (p_now at time zone 'UTC')::date + 1,
        interval '1 day'
      ) d
  )
  select array_agg(e.part_name order by e.day)
    from expected e
   where not exists (
     select 1
       from pg_catalog.pg_inherits i
       join pg_catalog.pg_class c on c.oid = i.inhrelid
       join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where i.inhparent = 'realtime.messages'::regclass
        and n.nspname = 'realtime'
        and c.relname = e.part_name
   );
$$;

revoke all on function private.missing_realtime_message_partitions(timestamptz) from public, anon, authenticated;

create or replace function private.check_realtime_partitions(
  p_now timestamptz default now()
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  missing text[] := private.missing_realtime_message_partitions(p_now);
  open_alert private.admin_alerts;
  missing_detail text;
begin
  select * into open_alert from private.admin_alerts a
   where a.kind = 'realtime_partitions' and a.closed_at is null
   order by a.opened_at desc limit 1;

  if missing is not null and open_alert.id is null then
    missing_detail := 'missing realtime.' || array_to_string(missing, ', realtime.');
    insert into private.admin_alerts (kind, detail)
      values ('realtime_partitions', missing_detail);
    perform private.alert_admins(
      'realtime_partitions',
      'Live-update storage partition missing (' || missing_detail || ').'
    );
  elsif missing is null and open_alert.id is not null then
    update private.admin_alerts set closed_at = now() where id = open_alert.id;
    perform private.alert_admins(
      'realtime_partitions',
      'Live-update storage partitions are back in place.'
    );
  end if;
end;
$$;

revoke all on function private.check_realtime_partitions(timestamptz) from public, anon, authenticated;

create or replace function private.watch_the_app()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  origin text := (select s.app_origin from private.watch_settings s);
  last_two boolean[];
  down private.admin_alerts;
  failed integer;
  total integer;
begin
  -- The answers to earlier checks. pg_net keeps a response for a while; one
  -- not there after two minutes never came.
  update private.uptime_checks c
     set status = r.status_code,
         ms = greatest(0, (extract(epoch from (r.created - c.asked_at)) * 1000)::integer),
         -- No answer code at all (a name that does not resolve, a refused
         -- connection) is a failure too, not unknown.
         ok = coalesce(r.status_code = 200, false) and not coalesce(r.timed_out, false),
         error = case
                   when r.timed_out then 'took over 10 seconds'
                   when r.error_msg is not null then left(r.error_msg, 200)
                   when r.status_code <> 200 then 'answered ' || r.status_code
                 end
    from net._http_response r
   where r.id = c.request_id and c.ok is null;
  update private.uptime_checks c
     set ok = false, error = 'no answer'
   where c.ok is null and c.asked_at < now() - interval '2 minutes';

  -- Down: the last two answered checks failed. One alert until it is back.
  select array_agg(c.ok order by c.asked_at desc) into last_two
    from (select c.ok, c.asked_at from private.uptime_checks c
           where c.ok is not null order by c.asked_at desc limit 2) c;
  select * into down from private.admin_alerts a
   where a.kind = 'app_down' and a.closed_at is null order by a.opened_at desc limit 1;
  if down.id is null and coalesce(array_length(last_two, 1), 0) = 2
     and not last_two[1] and not last_two[2] then
    insert into private.admin_alerts (kind, detail)
      values ('app_down', (select c.error from private.uptime_checks c
                            where c.ok is not null order by c.asked_at desc limit 1));
    perform private.alert_admins('app_down',
      'The app is not answering (' || coalesce((select c.error from private.uptime_checks c
        where c.ok is not null order by c.asked_at desc limit 1), 'no answer') || ').');
  elsif down.id is not null and last_two[1] then
    update private.admin_alerts set closed_at = now() where id = down.id;
    perform private.alert_admins('app_down',
      'The app is answering again, after ' ||
      greatest(1, round(extract(epoch from (now() - down.opened_at)) / 60))::text || ' minutes.');
  end if;

  -- Server errors piling up, as the copied request logs show (copied every
  -- 30 minutes, so the last 40). At most one alert in two hours.
  select count(*) filter (where r.status >= 500), count(*) into failed, total
    from public.request_log r where r.at > now() - interval '40 minutes';
  if failed >= 10 and failed * 20 > total and not exists (
    select 1 from private.admin_alerts a
     where a.kind = 'server_errors' and a.opened_at > now() - interval '2 hours'
  ) then
    insert into private.admin_alerts (kind, detail, closed_at)
      values ('server_errors', failed || ' of ' || total || ' requests', now());
    perform private.alert_admins('server_errors',
      failed || ' requests failed on the server in the last 40 minutes (of ' || total || ').');
  end if;

  -- Read-only catalog check: today's and tomorrow's (UTC) realtime.messages partitions.
  perform private.check_realtime_partitions();

  -- And the next check. The time in the address keeps any cache out of it.
  insert into private.uptime_checks (request_id)
    values (net.http_get(
      url := origin || '/version.json?check=' || floor(extract(epoch from now()))::bigint,
      timeout_milliseconds := 10000));

  delete from private.uptime_checks where asked_at < now() - interval '90 days';
  delete from private.admin_alerts where opened_at < now() - interval '365 days';
end;
$$;

revoke all on function private.watch_the_app() from public, anon, authenticated;

create or replace function private.current_admin_incidents()
returns table (incident text, kind text, opened_at timestamptz, detail text, build text, failed_step integer)
language sql stable set search_path = '' as $$
  with latest as (
    select r.* from private.member_journey_runs r order by r.id desc limit 1
  )
  select 'alert:' || a.id, a.kind, a.opened_at, a.detail, null::text, null::integer
    from private.admin_alerts a
   where (a.kind = 'app_down' and a.closed_at is null)
      or (a.kind = 'realtime_partitions' and a.closed_at is null)
      or (a.kind = 'server_errors' and a.opened_at > now() - interval '2 hours')
  union all
  select 'journey:' || started.id, 'journey_failed', started.checked_at, null, latest.build, latest.failed_step
    from latest
    cross join lateral (
      select r.id, r.checked_at from private.member_journey_runs r
      where r.id > coalesce((
        select max(prior.id) from private.member_journey_runs prior
        where prior.failed_step is distinct from latest.failed_step
      ), 0)
      order by r.id limit 1
    ) started
    where latest.failed_step is not null
$$;

revoke all on function private.current_admin_incidents() from public, anon, authenticated;

notify pgrst, 'reload schema';
