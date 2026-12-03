-- ============================================================================
-- Request counts (20261203160000)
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
