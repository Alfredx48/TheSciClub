-- Collect query counters once per snapshot. Preserve the existing report,
-- grants and retention. A label for the same normalized statement may keep
-- its earlier spelling within one UTC day.
create index query_stats_by_statement on public.query_stats(queryid,at desc);

create or replace function private.snapshot_query_stats()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  now_at timestamptz := date_trunc('minute', now());
begin
  with now_totals as materialized (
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
  top as materialized (
    select r.queryid, r.calls_since, r.ms_since
      from ran r
     where r.calls_since > 0 and r.ms_since > 0
       -- The first run only notes where things stand: its totals go back months.
       and exists (select 1 from private.query_stats_last)
     order by r.ms_since desc
     limit 50
  ),
  named as materialized (
    -- Reuse the last label only while that query is still tracked. Labels
    -- are refreshed each UTC day. Counters always come from pgss.
    select t.*, previous.query
      from top t
      left join lateral (
        select h.query from public.query_stats h
         where h.queryid = t.queryid
           and h.at >= (date_trunc('day', now() at time zone 'UTC') at time zone 'UTC')
           and exists (select from private.query_stats_last l where l.queryid=t.queryid)
         order by h.at desc limit 1
      ) previous on true
  ),
  fresh as materialized (
    -- The one-time filter avoids materializing every SQL text when all
    -- fifty labels are already known, or there is nothing to report.
    select s.queryid, left(min(s.query),400) as query
      from extensions.pg_stat_statements(true) s
      join named n on n.queryid=s.queryid and n.query is null
     where exists (select from named where query is null)
     group by s.queryid
  ),
  kept as (
    insert into public.query_stats (at, queryid, query, calls, total_ms)
    select now_at, n.queryid, coalesce(n.query,f.query), n.calls_since, n.ms_since
      from named n left join fresh f using (queryid)
     where coalesce(n.query,f.query) is not null
    on conflict do nothing
  ),
  forgotten as (
    -- Reuse the first scan. Removed IDs cannot overlap with the upsert.
    delete from private.query_stats_last l
     where not exists (select from now_totals t where t.queryid = l.queryid)
  )
  insert into private.query_stats_last (queryid, calls, total_ms)
  select r.queryid, r.calls, r.total_ms from ran r
  on conflict (queryid) do update
    set calls = excluded.calls, total_ms = excluded.total_ms;
end;
$$;

revoke all on function private.snapshot_query_stats() from public, anon, authenticated;
