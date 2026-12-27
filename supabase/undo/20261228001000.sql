-- Restore inline labels and both writers in the same transaction.
set local lock_timeout='2s';
lock table private.query_samples in access exclusive mode;
drop view public.query_stats;
create function private.label_text(k integer) returns text
language sql stable strict set search_path='' as $$
  select label from private.query_labels where id=k;
$$;
revoke all on function private.label_text(integer) from public, anon, authenticated;
drop index private.query_samples_label;
alter table private.query_samples drop constraint query_samples_label_id_fkey;
alter table private.query_samples alter column label_id type text using private.label_text(label_id);
alter table private.query_samples rename column label_id to query;
alter table private.query_samples rename to query_stats;
alter table private.query_stats set schema public;
drop function private.label_text(integer);
drop table private.query_labels;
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
  ran as materialized (
    select coalesce(n.queryid,l.queryid) as queryid, l.queryid is not null as tracked,
           n.queryid is null as evicted, n.calls, n.total_ms,
           n.calls - coalesce(l.calls, 0) as calls_since,
           n.total_ms - coalesce(l.total_ms, 0) as ms_since
      from now_totals n
      full join private.query_stats_last l on l.queryid = n.queryid
     where n.queryid is null or l.queryid is null or n.calls <> l.calls or n.total_ms <> l.total_ms
  ),
  top as materialized (
    select r.queryid, r.tracked, r.calls_since, r.ms_since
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
           and t.tracked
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
     using ran r where r.evicted and r.queryid = l.queryid
  )
  insert into private.query_stats_last (queryid, calls, total_ms)
  select r.queryid, r.calls, r.total_ms from ran r where not r.evicted
  on conflict (queryid) do update
    set calls = excluded.calls, total_ms = excluded.total_ms;
end;
$$;

revoke all on function private.snapshot_query_stats() from public, anon, authenticated;

create or replace function private.tidy_request_logs()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.request_log_5min as s (bucket, endpoint, requests, p50_ms, p90_ms, max_ms, errors)
  select to_timestamp(floor(extract(epoch from r.at) / 300) * 300),
         r.endpoint,
         count(*),
         (percentile_cont(0.5) within group (order by r.ms))::integer,
         (percentile_cont(0.9) within group (order by r.ms))::integer,
         max(r.ms),
         count(*) filter (where r.status >= 500 or r.status = 0)
    from public.request_log r
   where r.at < to_timestamp(floor(extract(epoch from now()) / 300) * 300)
     and r.at > now() - interval '18 hours'
   group by 1, 2
  on conflict (bucket, endpoint) do update
    set requests = excluded.requests, p50_ms = excluded.p50_ms, p90_ms = excluded.p90_ms,
        max_ms = excluded.max_ms, errors = excluded.errors
  where (s.requests, s.p50_ms, s.p90_ms, s.max_ms, s.errors) is distinct from
        (excluded.requests, excluded.p50_ms, excluded.p90_ms, excluded.max_ms, excluded.errors);

  delete from public.request_log where at < now() - interval '7 days';
  delete from public.screen_opens where at < now() - interval '7 days';
  delete from public.request_log_5min where bucket < now() - interval '90 days';
  delete from public.query_stats where at < now() - interval '30 days';
  delete from private.request_log_keys
   where day < (now() at time zone 'America/Los_Angeles')::date;
end;
$$;

revoke all on function private.tidy_request_logs() from public, anon, authenticated;
