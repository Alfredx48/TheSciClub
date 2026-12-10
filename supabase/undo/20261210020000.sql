-- Undo 20261210020000_watch_realtime_partitions.sql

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
  update private.uptime_checks c
     set status = r.status_code,
         ms = greatest(0, (extract(epoch from (r.created - c.asked_at)) * 1000)::integer),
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

drop function if exists private.check_realtime_partitions(timestamptz);
drop function if exists private.missing_realtime_message_partitions(timestamptz);

delete from private.admin_alerts where kind = 'realtime_partitions';

alter table private.admin_alerts
  drop constraint admin_alerts_kind_check,
  add constraint admin_alerts_kind_check
    check (kind in ('app_down', 'server_errors'));

notify pgrst, 'reload schema';
