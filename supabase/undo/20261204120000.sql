-- Undo for 20261204120000_the_database_breathes_between_jobs.sql: the jobs
-- start together again and the snapshot goes back to rewriting its whole
-- table every five minutes. Safe under a live website.

do $$
declare
  job record;
begin
  for job in
    select j.jobid, s.schedule
      from (values
        ('push-event-reminders', '*/5 * * * *'),
        ('notification-emails',  '*/5 * * * *'),
        ('link-preview-retry',   '*/5 * * * *'),
        ('event-change-emails',  '*/5 * * * *'),
        ('event-notices-auto',   '*/5 * * * *'),
        ('snapshot-query-stats', '*/5 * * * *'),
        ('watch-the-app',        '*/5 * * * *'),
        ('copy-request-logs',    '*/30 * * * *')
      ) as s (jobname, schedule)
      join cron.job j on j.jobname = s.jobname
  loop
    perform cron.alter_job(job.jobid, schedule := job.schedule);
  end loop;
end;
$$;

create or replace function private.snapshot_query_stats()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  now_at timestamptz := date_trunc('minute', now());
begin
  create temporary table if not exists query_stats_now on commit drop as
    select s.queryid, min(s.query) as query, sum(s.calls)::bigint as calls,
           sum(s.total_exec_time) as total_ms
      from extensions.pg_stat_statements s
     where s.queryid is not null
     group by s.queryid;

  -- The first run only notes where things stand: its totals go back months.
  if exists (select 1 from private.query_stats_last) then
  insert into public.query_stats (at, queryid, query, calls, total_ms)
  select now_at, n.queryid, left(n.query, 400),
         n.calls - coalesce(l.calls, 0), n.total_ms - coalesce(l.total_ms, 0)
    from query_stats_now n
    left join private.query_stats_last l on l.queryid = n.queryid
   where n.calls - coalesce(l.calls, 0) > 0
     and n.total_ms - coalesce(l.total_ms, 0) > 0
   order by n.total_ms - coalesce(l.total_ms, 0) desc
   limit 50
  on conflict do nothing;
  end if;

  delete from private.query_stats_last;
  insert into private.query_stats_last (queryid, calls, total_ms)
  select n.queryid, n.calls, n.total_ms from query_stats_now n;
end;
$$;
