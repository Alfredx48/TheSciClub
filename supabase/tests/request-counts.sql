-- ============================================================================
-- Request counts (20261203160000) and kept load figures (20261203170000)
-- ============================================================================
-- Only administrators read them. Reads only, so it can be run against the
-- test project:
--
--   psql "<database url>" -f supabase/tests/request-counts.sql
--
-- Rolls back.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

insert into public.request_log_5min (bucket, endpoint, requests, errors)
values (date_trunc('hour', now()) - interval '1 day', 'rpc:probe_counts', 7, 0);

select id as member from public.members
 where not is_admin and status = 'active' and type <> 'organization' limit 1 \gset
select id as admin from public.members where is_admin and status = 'active' limit 1 \gset

\echo ''
\echo '== 1. a member reads nothing (expect: Only administrators) =='
set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', :'member', 'role', 'authenticated')::text, true) is not null;
savepoint s;
select public.admin_request_counts(7);
rollback to savepoint s;

\echo ''
\echo '== 2. an administrator reads them (expect: 29, 7, t) =='
select set_config('request.jwt.claims',
  json_build_object('sub', :'admin', 'role', 'authenticated')::text, true) is not null;
select jsonb_array_length(c -> 'total') as slots,
       (select sum(x::bigint) from jsonb_array_elements_text(c -> 'endpoints' -> 'rpc:probe_counts') x) as probe,
       jsonb_array_length(c -> 'endpoints' -> 'rpc:probe_counts') = jsonb_array_length(c -> 'total') as aligned
  from (select public.admin_request_counts(7) as c) q;

rollback;

-- ============================================================================
-- Kept load figures (20261203170000)
-- ============================================================================

begin;

select id as member from public.members
 where not is_admin and status = 'active' and type <> 'organization' limit 1 \gset
select id as admin from public.members where is_admin and status = 'active' limit 1 \gset

\echo ''
\echo '== 3. a member keeps and reads nothing (expect: permission denied, Only administrators x2) =='
set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', :'member', 'role', 'authenticated')::text, true) is not null;
savepoint s;
select count(*) from public.change_loads;
rollback to savepoint s;
select public.admin_keep_change_load('abcdefabcdef', 'abcdef12', now(), 5, 0.01, 7, '[]'::jsonb);
rollback to savepoint s;
select count(*) from public.admin_change_loads();
rollback to savepoint s;

\echo ''
\echo '== 4. an administrator keeps one; the first figure stays (expect: 5) =='
select set_config('request.jwt.claims',
  json_build_object('sub', :'admin', 'role', 'authenticated')::text, true) is not null;
select public.admin_keep_change_load('abcdefabcdef', 'abcdef12', now(), 5, 0.01, 7, '[]'::jsonb);
select public.admin_keep_change_load('abcdefabcdef', 'abcdef12', now(), 99, 0.5, 8, '[]'::jsonb);
select per_day as kept from public.admin_change_loads() where change_key = 'abcdefabcdef';

rollback;

-- 20261213151000. Exercise a repeated summary, an endpoint move and removal.
begin;
\set ON_ERROR_STOP on
insert into public.request_log_5min (bucket, endpoint, requests, errors)
select date_trunc('day', now()) + i * interval '5 min', 'rpc:cache_probe', 7, 0
  from generate_series(0, 1) i;
update public.request_log_5min set requests = 9 where endpoint = 'rpc:cache_probe';
update public.request_log_5min set endpoint = 'rpc:cache_moved'
 where endpoint = 'rpc:cache_probe' and bucket = date_trunc('day', now());
delete from public.request_log_5min where endpoint = 'rpc:cache_probe';
do $$
begin
  if exists (select from private.request_counts_6h where endpoint = 'rpc:cache_probe')
    or not exists (select from private.request_counts_6h
                    where endpoint = 'rpc:cache_moved' and requests = 9 and samples = 1)
    or has_table_privilege('authenticated', 'private.request_counts_6h', 'select')
  then raise exception 'Request counts or grants changed unexpectedly';
  end if;
end;
$$;
rollback;
