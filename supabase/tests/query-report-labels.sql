-- Local only. Freeze the statistics counters so that the old and new
-- versions see precisely the same activity. Run from the repository root.
\set ON_ERROR_STOP on
begin;
set local lock_timeout='2s';
create temp table counters(queryid bigint, calls bigint, total_exec_time double precision, query text);
create temp table scans(with_text boolean);
create function pg_temp.sample_stats(include_text boolean)
returns setof pg_temp.counters language plpgsql as $$
begin
  insert into pg_temp.scans values(include_text);
  return query select queryid,calls,total_exec_time,case when include_text then query end
    from pg_temp.counters;
end;
$$;
-- Use the actual function, with its source of statistics redirected only
-- inside this transaction. No production views or extensions are changed.
do $$
begin
  execute replace(pg_get_functiondef('private.snapshot_query_stats()'::regprocedure),
                  'extensions.pg_stat_statements(', 'pg_temp.sample_stats(');
end;
$$;
truncate private.query_stats_last, private.query_samples, private.query_labels;
insert into counters select i,1,i,'label '||i from generate_series(1,60) i;
select private.snapshot_query_stats();
do $$
begin
  if exists(table public.query_stats) or (select count(*) from private.query_stats_last)<>60
     or (select count(*) from scans)<>1 then raise exception 'initial baseline'; end if;
end;
$$;
truncate scans;
update counters set calls=2, total_exec_time=2*queryid;
delete from counters where queryid=1;
select private.snapshot_query_stats();
do $$
begin
  if (select count(*) from public.query_stats)<>50
     or exists(select from public.query_stats where queryid<=10 or calls<>1 or total_ms<>queryid or query<>'label '||queryid)
     or exists(select from private.query_stats_last where queryid=1)
     or (select count(*) from scans where with_text)<>1
  then raise exception 'new labels or evictions'; end if;
end;
$$;
truncate scans;
update private.query_samples set at=at+interval '1 second';
update counters set calls=3,total_exec_time=3*queryid;
select private.snapshot_query_stats();
do $$
begin
  if (select count(*) from public.query_stats)<>100
     or exists(select from public.query_stats where calls<>1 or total_ms<>queryid or query<>'label '||queryid)
     or (select count(*) from scans)<>1 or exists(select from scans where with_text)
  then raise exception 'known labels should need one numeric scan only'; end if;
end;
$$;
truncate scans;
delete from private.query_samples where at=date_trunc('minute',now());
update private.query_samples set at=at-interval '1 day';
update counters set calls=4,total_exec_time=4*queryid,query='fresh '||queryid;
select private.snapshot_query_stats();
do $$
begin
  if (select count(*) from public.query_stats where query='fresh '||queryid)<>50
     or (select count(*) from scans where with_text)<>1
  then raise exception 'stale labels carried forward'; end if;
end;
$$;
delete from private.query_samples;
select private.tidy_request_logs();
do $$
begin
  if exists (table private.query_labels) then raise exception 'orphaned query labels'; end if;
end;
$$;
rollback;
