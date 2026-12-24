-- ============================================================================
-- Server errors are watched in the club's own log, and Supabase's are not copied
-- ============================================================================
-- Copying Supabase's logs every 8 hours still used about 4 GB a day of the
-- monthly log query limit, so the job was paused by hand on live on
-- 2026-12-22. The server error alert read what it copied, and stopped with it.
--
-- 1. copy-request-logs is paused here too, so that the code says what live
--    does. The job, its function and its tables stay. To copy again:
--    select cron.alter_job(jobid, active := true) from cron.job
--     where jobname = 'copy-request-logs';
-- 2. private.watch_the_app asks the club's log at Cloudflare (log-worker/,
--    /server-errors) every 5 minutes whether an hour was bad: at least 10
--    requests answered 500 or more, and over 5% of that hour's, as before.
--    At most one alert in 2 hours, and never two about the same hour.
--
-- Phones send when the app is put away, so an alert can come some minutes
-- late. Not seen: requests from iPhone App Store builds older than the log,
-- and those that got no answer at all.
--
-- Deploy log-worker first or together: until it answers, nothing is alerted.
-- Undo: supabase/undo/20261224210000.sql
-- ============================================================================

do $$
declare
  job_id bigint;
begin
  select j.jobid into job_id from cron.job j where j.jobname = 'copy-request-logs';
  if job_id is not null then
    perform cron.alter_job(job_id, active := false);
  end if;
end;
$$;

-- log_origin: the log this database's app sends to (src/lib/visit-log.ts).
alter table private.watch_settings
  add column log_origin text not null default 'https://sciclub-speed.sciclub.workers.dev',
  add column log_request_id bigint,
  add column alerted_hour timestamptz;
update private.watch_settings
   set log_origin = 'https://sciclub-speed-tests.sciclub.workers.dev'
 where app_origin = 'https://tests.thesciclub.com';

/** Reads the log's last answer, tells the administrators about a bad hour, and asks again. */
create function private.watch_server_errors()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  settings private.watch_settings;
  bad jsonb;
  bad_hour timestamptz;
  failed integer;
  total integer;
begin
  select * into settings from private.watch_settings;

  -- An answer that is not what it should be must not stop the uptime check.
  begin
    select r.content::jsonb -> 'bad' into bad from net._http_response r
     where r.id = settings.log_request_id and r.status_code = 200;
    bad_hour := to_timestamp((bad ->> 'hour')::double precision / 1000);
    failed := (bad ->> 'failed')::integer;
    total := (bad ->> 'total')::integer;
    if bad_hour > coalesce(settings.alerted_hour, '-infinity') and not exists (
      select 1 from private.admin_alerts a
       where a.kind = 'server_errors' and a.opened_at > now() - interval '2 hours'
    ) then
      insert into private.admin_alerts (kind, detail, closed_at)
        values ('server_errors', failed || ' of ' || total || ' requests', now());
      perform private.alert_admins('server_errors',
        failed || ' requests failed on the server in the hour from ' ||
        to_char(bad_hour at time zone 'America/Los_Angeles', 'FMHH12 AM') ||
        ' Pacific (of ' || total || ').');
      update private.watch_settings set alerted_hour = bad_hour;
    end if;
  exception when others then
    raise warning 'watch_server_errors: %', sqlerrm;
  end;

  update private.watch_settings
     set log_request_id = net.http_get(
       url := settings.log_origin || '/server-errors',
       timeout_milliseconds := 10000);
end;
$$;

revoke all on function private.watch_server_errors() from public, anon, authenticated;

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

  -- Server errors piling up, as the phones report them to the club's log at Cloudflare.
  perform private.watch_server_errors();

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
