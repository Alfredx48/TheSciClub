-- ============================================================================
-- Texts only to members who said yes (20261129100000).
-- ============================================================================
-- Run as signed-in roles. Expected refusals each sit in their own savepoint.
--
-- What matters most: the number and the yes are seen by their member only,
-- never by another member or an administrator (4–6); a paused member cannot
-- say yes but can always stop (7–8).
--
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/texts-only-to-members-who-said-yes.sql
--
-- Rolls back. Do not point it at the hosted project.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, is_admin)
values
  ('aaaaaaaa-5a5a-0000-0000-00000000000a', 'peer', 'active',    'Texter', '19990005a01', '1980-01-01', 'T1–T6', 'CA', false),
  ('aaaaaaaa-5a5a-0000-0000-00000000000b', 'peer', 'active',    'Other',  '19990005a02', '1980-01-01', 'T1–T6', 'CA', false),
  ('aaaaaaaa-5a5a-0000-0000-00000000000c', 'peer', 'active',    'Admin',  '19990005a03', '1980-01-01', 'T1–T6', 'CA', true),
  ('aaaaaaaa-5a5a-0000-0000-00000000000d', 'peer', 'suspended', 'Paused', '19990005a04', '1980-01-01', 'T1–T6', 'CA', false);

\echo '1. no yes yet: expect 0 rows'
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-5a5a-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select current_user, * from public.my_sms_consent();

\echo '2. a number that is not US E.164: expect ERROR (check)'
savepoint s2;
select public.sms_opt_in('4085550112', 'Yes, text me at this number from The SCI Club, test words.');
rollback to savepoint s2;

\echo '3. saying yes: expect +14085550112'
select public.sms_opt_in('+14085550112', 'Yes, text me at this number from The SCI Club, test words.');
select phone from public.my_sms_consent();
reset role;

\echo '4. another member: expect 0 rows from my_sms_consent and ERROR on the table'
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-5a5a-0000-0000-00000000000b","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select current_user, count(*) as seen from public.my_sms_consent();
savepoint s4;
select count(*) from public.sms_consents;
rollback to savepoint s4;
reset role;

\echo '5. an administrator: expect ERROR on the table'
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-5a5a-0000-0000-00000000000c","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
savepoint s5;
select count(*) from public.sms_consents;
rollback to savepoint s5;
reset role;

\echo '6. signed out: expect ERROR (no execute)'
set local role anon;
savepoint s6;
select * from public.my_sms_consent();
rollback to savepoint s6;
reset role;

\echo '7. a paused member says yes: expect ERROR Only a member can ask for texts.'
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-5a5a-0000-0000-00000000000d","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
savepoint s7;
select public.sms_opt_in('+14085550113', 'Yes, text me at this number from The SCI Club, test words.');
rollback to savepoint s7;
reset role;

\echo '8. a member paused after saying yes can still stop: expect 0 rows, then member'
update public.members set status = 'suspended' where id = 'aaaaaaaa-5a5a-0000-0000-00000000000a';
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-5a5a-0000-0000-00000000000a","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select public.sms_opt_out();
select count(*) as still_on from public.my_sms_consent();
reset role;
select opted_out_by from public.sms_consents where member_id = 'aaaaaaaa-5a5a-0000-0000-00000000000a';

rollback;
