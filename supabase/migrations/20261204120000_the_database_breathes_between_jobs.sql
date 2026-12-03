-- ============================================================================
-- The database's own jobs, lighter and spread out (2026-12-03)
-- ============================================================================
-- The database machine is short of memory, not processor (Wojtek's speed
-- audit, 2026-12-03). Two things here, neither changes what a member sees:
--
-- 1. The jobs that ran every five minutes all started in the same second,
--    each its own database process. They keep their pace but start a minute
--    apart:
--      :00 push-event-reminders
--      :01 notification-emails, link-preview-retry
--      :02 event-change-emails
--      :03 event-notices-auto, snapshot-query-stats (now every 15 minutes)
--      :04 watch-the-app, copy-request-logs (was :00 and :30, now :14 and :44)
--    (each minute + 5, 10, …). Each reads its window from now(), so a minute
--    later changes nothing. refresh-wheelies is left alone: it goes nightly
--    with 20261203210000. alter_job, not schedule, so a job a later or
--    earlier migration took away is not brought back.
--
-- 2. snapshot_query_stats deleted and rewrote its whole bookkeeping table
--    (about 4,900 rows) on every run: 16 million row writes on live since
--    22 November, every one of which Realtime has to read past in the write-
--    ahead log. Now it writes only the statements that ran since, reads the
--    text of the 50 it keeps instead of all of them, and runs every 15
--    minutes. The admin site sums query_stats by day, so the 15 minutes do
--    not show there. One statement, so the totals it remembers are exactly
--    the ones it counted from.
-- ============================================================================

do $$
declare
  job record;
begin
  for job in
    select j.jobid, s.schedule
      from (values
        ('push-event-reminders', '*/5 * * * *'),
        ('notification-emails',  '1-59/5 * * * *'),
        ('link-preview-retry',   '1-59/5 * * * *'),
        ('event-change-emails',  '2-59/5 * * * *'),
        ('event-notices-auto',   '3-59/5 * * * *'),
        ('snapshot-query-stats', '3-59/15 * * * *'),
        ('watch-the-app',        '4-59/5 * * * *'),
        ('copy-request-logs',    '14,44 * * * *')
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
  with now_totals as (
    -- Numbers only: the text of every statement is what made this slow.
    select s.queryid, sum(s.calls)::bigint as calls, sum(s.total_exec_time) as total_ms
      from extensions.pg_stat_statements(false) s
     where s.queryid is not null
     group by s.queryid
  ),
  ran as (
    select n.queryid, n.calls, n.total_ms,
           n.calls - coalesce(l.calls, 0) as calls_since,
           n.total_ms - coalesce(l.total_ms, 0) as ms_since
      from now_totals n
      left join private.query_stats_last l on l.queryid = n.queryid
     where l.queryid is null or n.calls <> l.calls or n.total_ms <> l.total_ms
  ),
  top as (
    select r.queryid, r.calls_since, r.ms_since
      from ran r
     where r.calls_since > 0 and r.ms_since > 0
       -- The first run only notes where things stand: its totals go back months.
       and exists (select 1 from private.query_stats_last)
     order by r.ms_since desc
     limit 50
  ),
  kept as (
    insert into public.query_stats (at, queryid, query, calls, total_ms)
    select now_at, t.queryid, left(min(s.query), 400), min(t.calls_since), min(t.ms_since)
      from top t
      join extensions.pg_stat_statements(true) s on s.queryid = t.queryid
     group by t.queryid
    on conflict do nothing
    returning 1
  )
  insert into private.query_stats_last (queryid, calls, total_ms)
  select r.queryid, r.calls, r.total_ms from ran r
  on conflict (queryid) do update
    set calls = excluded.calls, total_ms = excluded.total_ms;

  -- Statements Postgres has forgotten (a reset, or pushed out by newer ones).
  delete from private.query_stats_last l
   where not exists (
     select 1 from extensions.pg_stat_statements(false) s where s.queryid = l.queryid);
end;
$$;

revoke all on function private.snapshot_query_stats() from public, anon, authenticated;
