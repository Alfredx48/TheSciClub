-- ============================================================================
-- App speed (20261205210000)
-- ============================================================================
-- Only whoever reads the admin site reads it, and a session's requests are
-- grouped into actions: one while each arrives within a second of the last
-- answer, the next once one starts later. Reads only, so it can be run
-- against the test project:
--
--   psql "<database url>" -f supabase/tests/app-speed.sql
--
-- Rolls back.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

select id as member from public.members
 where not is_admin and status = 'active' and type <> 'organization' limit 1 \gset
select id as admin from public.members where is_admin and status = 'active' limit 1 \gset

create temp table before_probe as
select (select sum((p ->> 0)::int) from jsonb_array_elements(c -> 'sections' -> 'all') p
         where p <> 'null'::jsonb) as all_actions,
       (select sum((p ->> 0)::int) from jsonb_array_elements(c -> 'sections' -> 'home') p
         where p <> 'null'::jsonb) as home_actions
  from (select set_config('request.jwt.claims',
          json_build_object('sub', :'admin', 'role', 'authenticated')::text, true)) _,
       lateral (select public.admin_app_speed('48h') as c) q;
grant select on before_probe to authenticated;

-- One session: three requests that overlap (one action on Home), then one
-- five seconds after the last answer (a second action, no section), and the
-- heartbeat, which is no action at all.
insert into public.request_log (id, at, method, endpoint, status, ms, visit, device) values
  ('probe-1', now() - interval '20 minutes', 'POST', 'rpc:home_feed', 200, 300, 'probe-visit', 'iphone'),
  ('probe-2', now() - interval '20 minutes' + interval '200 ms', 'GET', 'table:events', 200, 400, 'probe-visit', 'iphone'),
  ('probe-3', now() - interval '20 minutes' + interval '1500 ms', 'GET', 'table:members', 200, 100, 'probe-visit', 'iphone'),
  ('probe-4', now() - interval '20 minutes' + interval '7 seconds', 'GET', 'table:members', 200, 50, 'probe-visit', 'iphone'),
  ('probe-5', now() - interval '20 minutes' + interval '30 seconds', 'POST', 'rpc:note_here', 200, 20, 'probe-visit', 'iphone');

\echo ''
\echo '== 1. a member reads nothing (expect: Only administrators) =='
set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', :'member', 'role', 'authenticated')::text, true) is not null;
savepoint s;
select public.admin_app_speed('hour');
rollback to savepoint s;

\echo ''
\echo '== 2. two actions, one of them Home (expect: 2, 1, 48, 48, t) =='
select set_config('request.jwt.claims',
  json_build_object('sub', :'admin', 'role', 'authenticated')::text, true) is not null;
select (select sum((p ->> 0)::int) from jsonb_array_elements(c -> 'sections' -> 'all') p
         where p <> 'null'::jsonb) - b.all_actions as new_actions,
       (select sum((p ->> 0)::int) from jsonb_array_elements(c -> 'sections' -> 'home') p
         where p <> 'null'::jsonb) - coalesce(b.home_actions, 0) as new_home,
       jsonb_array_length(c -> 'sections' -> 'all') as slots,
       jsonb_array_length(c -> 'sections' -> 'wheelies') as wheelie_slots,
       c ->> 'unit' = 'hour' as hourly
  from (select public.admin_app_speed('48h') as c) q, before_probe b;

\echo ''
\echo '== 3. the Home action: 3 requests, 1.6 s from first to last answer (expect: 3, 1600) =='
select p -> 1 as rpcs, p -> 2 as median_ms
  from (select public.admin_app_speed('hour') as c) q,
       jsonb_array_elements(c -> 'sections' -> 'home') p
 where p <> 'null'::jsonb;

rollback;
