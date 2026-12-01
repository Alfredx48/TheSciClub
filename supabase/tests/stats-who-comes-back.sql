-- ============================================================================
-- Admin → Stats: the joining funnel and retention (20261130120000)
-- ============================================================================
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/stats-who-comes-back.sql
--
-- Counted from when each member was made; a step or week counts only members
-- old enough to have had it. Rolls back. Do not point it at the hosted project.
-- ============================================================================

\set ON_ERROR_STOP off
\set QUIET on
\pset pager off

begin;

-- A, B and E joined 40 days ago, D made an account 45 days ago and never
-- reached Home, C joined 3 days ago. Z is the administrator asking.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at) values
  ('aaaaaaaa-cb00-0000-0000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'a@back.test', now(), now() - interval '40 days'),
  ('bbbbbbbb-cb00-0000-0000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'b@back.test', now(), now() - interval '40 days'),
  ('cccccccc-cb00-0000-0000-00000000000c', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c@back.test', now(), now() - interval '3 days'),
  ('dddddddd-cb00-0000-0000-00000000000d', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'd@back.test', now(), now() - interval '45 days'),
  ('eeeeeeee-cb00-0000-0000-00000000000e', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'e@back.test', now(), now() - interval '40 days'),
  ('ffffffff-cb00-0000-0000-00000000000f', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'z@back.test', now(), now() - interval '400 days');

insert into public.members
  (id, type, status, display_name, phone, birth_date, level_range, state, is_admin, created_at)
values
  ('aaaaaaaa-cb00-0000-0000-00000000000a', 'peer', 'active',  'Back A', '19990cb0001', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '40 days'),
  ('bbbbbbbb-cb00-0000-0000-00000000000b', 'peer', 'removed', 'Back B', '19990cb0002', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '40 days'),
  ('cccccccc-cb00-0000-0000-00000000000c', 'peer', 'active',  'Back C', '19990cb0003', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '3 days'),
  ('eeeeeeee-cb00-0000-0000-00000000000e', 'peer', 'active',  'Back E', '19990cb0005', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '40 days'),
  ('ffffffff-cb00-0000-0000-00000000000f', 'peer', 'active',  'Back Z', '19990cb0006', '1980-01-01', 'T1–T6', 'CA', true,  now() - interval '400 days');

insert into public.organizations (id, name, short_code, can_invite)
values ('0cb00000-0000-0000-0000-00000000000a', 'Back Org', 'BKO', false);
insert into public.events (id, title, start_time, end_time, organization_id) values
  ('0cb00000-0000-0000-0000-0000000000e1', 'Back', now() - interval '30 days', now() - interval '30 days', '0cb00000-0000-0000-0000-00000000000a');

-- A: signs in on day 2, RSVPs on day 10, opens the event on day 30.
-- B: only on their first day. C: day 2. E: a sign-in the day before joining
-- (not counted), checks in on day 3, opens the event on day 9.
insert into public.sign_ins (session_id, user_id, method, at) values
  (gen_random_uuid(), 'aaaaaaaa-cb00-0000-0000-00000000000a', 'email', now() - interval '38 days'),
  (gen_random_uuid(), 'bbbbbbbb-cb00-0000-0000-00000000000b', 'email', now() - interval '40 days' + interval '2 hours'),
  (gen_random_uuid(), 'cccccccc-cb00-0000-0000-00000000000c', 'email', now() - interval '1 day'),
  (gen_random_uuid(), 'eeeeeeee-cb00-0000-0000-00000000000e', 'email', now() - interval '41 days');
insert into public.event_rsvps (event_id, member_id, status, created_at) values
  ('0cb00000-0000-0000-0000-0000000000e1', 'aaaaaaaa-cb00-0000-0000-00000000000a', 'going', now() - interval '30 days');
insert into public.event_check_ins (event_id, member_id, checked_in_at) values
  ('0cb00000-0000-0000-0000-0000000000e1', 'eeeeeeee-cb00-0000-0000-00000000000e', now() - interval '37 days');
insert into public.event_member_views (event_id, member_id, first_at, last_at) values
  ('0cb00000-0000-0000-0000-0000000000e1', 'aaaaaaaa-cb00-0000-0000-00000000000a', now() - interval '10 days', now() - interval '10 days'),
  ('0cb00000-0000-0000-0000-0000000000e1', 'eeeeeeee-cb00-0000-0000-00000000000e', now() - interval '31 days', now() - interval '31 days');

\set QUIET off

\echo ''
\echo '== 1. not an administrator =='
\echo '   expect: ERROR Not an administrator'
savepoint not_admin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"aaaaaaaa-cb00-0000-0000-00000000000a","role":"authenticated"}';
select public.admin_club_comeback('all');
rollback to savepoint not_admin;

\echo ''
\echo '== 2. accounts made 30 to 60 days ago =='
\echo '   expect: {"stayed": 2, "weekOld": 3, "accounts": 4, "cameBack": 2, "joinedIn": 1, "monthOld": 2, "reachedHome": 3}'
set local role postgres;
set local request.jwt.claims = '{"sub":"ffffffff-cb00-0000-0000-00000000000f","role":"authenticated"}';
set local role authenticated;
select public.admin_club_comeback('prev30d') -> 'funnel';

\echo ''
\echo '== 3. the last 7 days: C joined 3 days ago, too new to count as back or not =='
\echo '   expect: accounts 1, reachedHome 1, weekOld 0, cameBack 0, monthOld 0'
select public.admin_club_comeback('7d') -> 'funnel';

\echo ''
\echo '== 4. retention, the month A, B and E joined =='
\echo '   expect: joined 3 or more; week 1 active 2, week 2 active 0, week 4 active 1 (of 3 each,'
\echo '           more if that month has other members); week 8 and 12 of 0'
select m -> 'joined' as joined, m -> 'weeks' as weeks
  from jsonb_array_elements(public.admin_club_comeback('all') -> 'retention') m
 where (m ->> 'month')::date = date_trunc('month', (now() - interval '40 days') at time zone 'America/Los_Angeles')::date;

\echo ''
\echo '== 5. six months, newest first =='
\echo '   expect: 6, and the first is this month'
select jsonb_array_length(r) as months,
       (r -> 0 ->> 'month')::date = date_trunc('month', now() at time zone 'America/Los_Angeles')::date as newest_first
  from (select public.admin_club_comeback('all') -> 'retention' as r) x;

\echo ''
\echo '== 6. an unknown period =='
\echo '   expect: ERROR Unknown period: 90d'
savepoint unknown;
select public.admin_club_comeback('90d');
rollback to savepoint unknown;

rollback;
