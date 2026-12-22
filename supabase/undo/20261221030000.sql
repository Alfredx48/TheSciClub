-- Undo 20261221030000_request_logs_copied_every_8_hours.sql:
-- Back to once an hour, sums of the last 3 hours, and server errors over the last 70 minutes
-- (20261214000000). Deploy the copy-request-logs function that reads 70 minutes with it.

do $$
declare
  job_id bigint;
begin
  select j.jobid into job_id from cron.job j
   where j.jobname = 'copy-request-logs' and j.schedule = '54 7,15,23 * * *';
  if job_id is not null then
    perform cron.alter_job(job_id, schedule := '14 * * * *');
  end if;
  select j.jobid into job_id from cron.job j
   where j.jobname = 'tidy-request-logs' and j.schedule = '17 0,8,16 * * *';
  if job_id is not null then
    perform cron.alter_job(job_id, schedule := '17 * * * *');
  end if;
end;
$$;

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
