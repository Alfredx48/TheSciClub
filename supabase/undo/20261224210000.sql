-- Undo 20261224210000_server_errors_from_the_clubs_own_log.sql:
-- The alert reads public.request_log again, as 20261221030000 left it. The copy stays paused;
-- without it there is no alert: select cron.alter_job(jobid, active := true) from cron.job
-- where jobname = 'copy-request-logs';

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
  bad_hour timestamptz;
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

  -- Server errors piling up, as the copied request logs show. They come every 8 hours, so this
  -- looks just after a copy, at each hour it brought: a bad hour is not lost among seven good
  -- ones. At most one alert a copy, about the worst hour.
  if exists (select 1 from public.request_log r where r.at > now() - interval '35 minutes')
     and not exists (
       select 1 from private.admin_alerts a
        where a.kind = 'server_errors' and a.opened_at > now() - interval '7 hours'
     ) then
    select h.failed, h.total, h.hour into failed, total, bad_hour
      from (select date_trunc('hour', r.at) as hour,
                   count(*) filter (where r.status >= 500) as failed, count(*) as total
              from public.request_log r where r.at > now() - interval '490 minutes'
             group by 1) h
     where h.failed >= 10 and h.failed * 20 > h.total
     order by h.failed desc limit 1;
    if found then
      insert into private.admin_alerts (kind, detail, closed_at)
        values ('server_errors', failed || ' of ' || total || ' requests', now());
      perform private.alert_admins('server_errors',
        failed || ' requests failed on the server in the hour from ' ||
        to_char(bad_hour at time zone 'America/Los_Angeles', 'FMHH12 AM') ||
        ' Pacific (of ' || total || ').');
    end if;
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

drop function private.watch_server_errors();
alter table private.watch_settings
  drop column log_origin, drop column log_request_id, drop column alerted_hour;
