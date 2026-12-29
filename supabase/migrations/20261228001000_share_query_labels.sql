-- Store identical SQL labels once. Preserve the report columns, privileges,
-- daily label refresh, 15-minute cadence and 30-day retention.
-- Apply atomically. Undo with supabase/undo/20261228001000.sql.
-- Keep the lock and the conversion in one transaction on a fresh CLI install.
do $convert_labels$
begin
  set local lock_timeout = '2s';
  lock table public.query_stats in access exclusive mode;

create table private.query_labels (
  id integer generated always as identity primary key,
  label text collate "C" not null unique
);
alter table private.query_labels enable row level security;
revoke all on private.query_labels from public, anon, authenticated, service_role;
insert into private.query_labels(label) select distinct query collate "C" from public.query_stats;

create function private.label_number(value text) returns integer
language sql stable strict set search_path='' as $$
  select id from private.query_labels where label = value;
$$;
revoke all on function private.label_number(text) from public, anon, authenticated;

alter table public.query_stats set schema private;
alter table private.query_stats rename to query_samples;
alter table private.query_samples alter column query type integer using private.label_number(query);
alter table private.query_samples rename column query to label_id;
alter table private.query_samples add foreign key(label_id) references private.query_labels(id);
create index query_samples_label on private.query_samples(label_id);
drop function private.label_number(text);

create view public.query_stats with (security_invoker=true) as
  select s.at,s.queryid,l.label as query,s.calls,s.total_ms
  from private.query_samples s join private.query_labels l on l.id=s.label_id;
revoke all on public.query_stats from public, anon, authenticated, service_role;

-- Serialize label retirement with the snapshot writer. Readers use MVCC.
create or replace function private.snapshot_query_stats()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  now_at timestamptz := date_trunc('minute', now());
begin
  perform pg_advisory_xact_lock(634123, 2810);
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
  picked as materialized (
    select n.queryid, coalesce(n.query,f.query) collate "C" as label, n.calls_since, n.ms_since
      from named n left join fresh f using (queryid)
     where coalesce(n.query,f.query) is not null
  ),
  created as (
    insert into private.query_labels(label)
    select distinct p.label from picked p
     where not exists (select from private.query_labels l where l.label=p.label)
    returning id,label
  ),
  kept as (
    insert into private.query_samples(at,queryid,label_id,calls,total_ms)
    select now_at,p.queryid,coalesce(l.id,c.id),p.calls_since,p.ms_since
      from picked p left join private.query_labels l on l.label=p.label
      left join created c on c.label=p.label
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

  perform pg_advisory_xact_lock(634123, 2810);
  delete from private.query_samples where at < now() - interval '30 days';
  delete from private.query_labels l
   where not exists (select from private.query_samples s where s.label_id=l.id);
  delete from private.request_log_keys
   where day < (now() at time zone 'America/Los_Angeles')::date;
end;
$$;

revoke all on function private.tidy_request_logs() from public, anon, authenticated;
end;
$convert_labels$;
