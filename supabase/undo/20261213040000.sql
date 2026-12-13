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

drop index public.query_stats_by_statement;
