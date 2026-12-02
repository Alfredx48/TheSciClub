-- ============================================================================
-- A guest's email can be stopped with one tap, and only by its link
-- ============================================================================
-- 20261202140000: each address a guest email goes to has one random id; the
-- stop page shows the address half-written; anybody with the id may stop or
-- restart it, nobody without it; send-invite's lookup is the service role's
-- alone; and an event's change is not emailed to an address that said stop.
--
--   psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/emails-can-be-switched-off.sql
--
-- Rolls back.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

create temp table ids as
  select private.email_stop_id('Gina@Example.test') as first_id,
         private.email_stop_id('gina@example.test ') as second_id;
grant select on ids to anon, authenticated;

\echo ''
\echo '== 1. one id for one address, whatever its case (expect same true) =='
select first_id = second_id as same from ids;

\echo ''
\echo '== 2. the page as anybody with the link: half the address, not stopped (expect g•••@example.test, false) =='
set local role anon;
select s.address, s.stopped from ids, public.email_stop_status(ids.first_id) s;

\echo ''
\echo '== 3. stop it, then ask again (expect true; true) =='
select public.email_stop_set(ids.first_id, true) as stopped from ids;
select s.stopped from ids, public.email_stop_status(ids.first_id) s;

\echo ''
\echo '== 4. an id that is not one: nothing (expect 0 rows; null) =='
select * from public.email_stop_status('00000000-0000-4000-8000-000000000000');
select public.email_stop_set('00000000-0000-4000-8000-000000000000', true) as stopped;

reset role;

\echo ''
\echo '== 5. an event''s change is not emailed to a stopped address; another is, with its link (expect ian only, has_stop true) =='
insert into private.event_change_emails (grouping, event_id, email, name, detail, title, starts, created_at) values
  ('12021402-0000-4000-8000-000000000001', '12021402-0000-4000-8000-000000000001', 'gina@example.test', 'Gina', 'time', 'Probe', 'Monday', now() - interval '11 minutes'),
  ('12021402-0000-4000-8000-000000000001', '12021402-0000-4000-8000-000000000001', 'ian@example.test',  'Ian',  'time', 'Probe', 'Monday', now() - interval '11 minutes');
insert into public.events (id, title, host_name, start_time, event_format, location, timezone)
  values ('12021402-0000-4000-8000-000000000001', 'Probe', 'Probe host', now() + interval '5 days', 'in_person', '1 Main St', 'America/Los_Angeles');
select e.email, e.stop_id is not null as has_stop
  from public.event_change_emails(
    (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'), '{}') e
 where e.title = 'Probe';

\echo ''
\echo '== 6. started again: the next one is sent (expect false) =='
set local role anon;
select public.email_stop_set(ids.first_id, false) as stopped from ids;
reset role;

\echo ''
\echo '== 7. the lookup by address is not anon''s (expect ERROR permission denied) =='
set local role anon;
select * from public.email_stop_for('gina@example.test');
reset role;


rollback;
