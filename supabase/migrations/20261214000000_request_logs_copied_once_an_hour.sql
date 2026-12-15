-- ============================================================================
-- Request logs are copied once an hour
-- ============================================================================
-- The owner, 2026-12-14: "We are overr our logs quota" ... "Log query is
-- also over quota" ... "Both fixes".
--
-- Supabase counts every read of its logs against the Log Query allowance, and
-- each read scans much more than the minutes it asks for, so the number of
-- reads matters as much as their length. copy-request-logs already starts
-- five minutes before the newest copied request (20261213150000); now it runs
-- once an hour (minute 14) instead of every 30 minutes, and the function
-- reads at most the last 70 minutes (was 40).
--
-- Server errors in private.watch_the_app look at the last 70 minutes (was
-- 40), so a request copied up to an hour late is still looked at. The rest of
-- the function is as 20261210020000 left it.
--
-- The test project does not copy its logs at all: its job is paused there by
-- hand (cron.alter_job active false), not here.
--
-- Apply with the copy-request-logs function that reads 70 minutes.
-- Undo: supabase/undo/20261214000000.sql
-- ============================================================================

do $$
declare
  job_id bigint;
begin
  select j.jobid into job_id from cron.job j where j.jobname = 'copy-request-logs';
  if job_id is not null then
    perform cron.alter_job(job_id, schedule := '14 * * * *');
  end if;
end;
$$;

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

  -- Server errors piling up, as the copied request logs show (copied once an
  -- hour, so the last 70). At most one alert in two hours.
  select count(*) filter (where r.status >= 500), count(*) into failed, total
    from public.request_log r where r.at > now() - interval '70 minutes';
  if failed >= 10 and failed * 20 > total and not exists (
    select 1 from private.admin_alerts a
     where a.kind = 'server_errors' and a.opened_at > now() - interval '2 hours'
  ) then
    insert into private.admin_alerts (kind, detail, closed_at)
      values ('server_errors', failed || ' of ' || total || ' requests', now());
    perform private.alert_admins('server_errors',
      failed || ' requests failed on the server in the last hour or so (of ' || total || ').');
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
