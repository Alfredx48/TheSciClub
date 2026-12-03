-- ============================================================================
-- A number refused at sign-up proves the email its invite went to (20261202233000)
-- ============================================================================
-- start_number_invite_proof says whether to email a code; the right code given
-- to finish_number_invite_proof puts the number on the invite, and then the
-- sign-up hook lets the number in. Every answer is printed and read against
-- its expect line:
--
--   1. start: true for an address with a pending, unclaimed invite; false for
--      an uninvited, claimed or blocked address, a blocked or foreign number,
--      and a second send within the minute
--   2. finish: a wrong code is false and counts a try; the right code is true,
--      the invite carries the number, and the proof is gone; five wrong tries
--      end a proof even for the right code
--   3. the hook passes the proved number and still refuses an unproved one
--   4. grants: anon and authenticated cannot call either function
--
-- Run against a local stack or, rolled back, the test project. One
-- transaction, rolled back.
-- ============================================================================

\set ON_ERROR_STOP off
\set VERBOSITY terse
\pset pager off

begin;

update public.club_joining set open = false;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('aaaaaaaa-1202-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inviter@numproof.test', now()),
  ('aaaaaaaa-1202-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'claimer@numproof.test', now());

insert into public.members (id, type, status, display_name, username, phone, birth_date, level_range, state, is_admin) values
  ('aaaaaaaa-1202-0000-0000-000000000001', 'mentor', 'active', 'Inviter', 'probe.numproof', null, '1980-01-01', 'T1–T6', 'CA', false);

insert into public.invites (email, status, invited_by_member_id, claimed_by, claimed_at) values
  ('invited@numproof.test', 'pending', 'aaaaaaaa-1202-0000-0000-000000000001', null, null),
  ('other@numproof.test',   'pending', 'aaaaaaaa-1202-0000-0000-000000000001', null, null),
  ('claimed@numproof.test', 'pending', 'aaaaaaaa-1202-0000-0000-000000000001', 'aaaaaaaa-1202-0000-0000-000000000002', now());

-- Invited first: a blocked address cannot be invited, only blocked afterwards.
insert into public.invites (email, status, invited_by_member_id) values
  ('blocked@numproof.test', 'pending', 'aaaaaaaa-1202-0000-0000-000000000001');
insert into public.blocked_emails (email) values ('blocked@numproof.test') on conflict do nothing;
insert into public.blocked_numbers (phone_raw) values ('14155550666') on conflict do nothing;

create function pg_temp.ev(number text) returns jsonb language sql as $$ select jsonb_build_object('user', jsonb_build_object('email', '', 'phone', number, 'app_metadata', jsonb_build_object('provider', 'phone'), 'user_metadata', '{}'::jsonb)) $$;
create function pg_temp.answer(number text) returns text language sql as $$ select coalesce(public.signup_needs_an_invite(pg_temp.ev(number)) -> 'error' ->> 'message', '{}') $$;

\echo '== 1. start: expect true, then false on every other line =='
select 'invited address'            as case, public.start_number_invite_proof('14155550101', 'Invited@NumProof.test ', 'hash-right') as answer
union all select 'again within the minute', public.start_number_invite_proof('14155550101', 'invited@numproof.test', 'hash-again')
union all select 'uninvited address',       public.start_number_invite_proof('14155550102', 'nobody@numproof.test', 'h')
union all select 'claimed invite',          public.start_number_invite_proof('14155550103', 'claimed@numproof.test', 'h')
union all select 'blocked address',         public.start_number_invite_proof('14155550104', 'blocked@numproof.test', 'h')
union all select 'blocked number',          public.start_number_invite_proof('14155550666', 'other@numproof.test', 'h')
union all select 'foreign number',          public.start_number_invite_proof('442079460958', 'other@numproof.test', 'h');

\echo '== 2. finish: expect false, 1 try, true, the number on the invite, no proof left =='
-- One statement each: a statement does not see what its own calls changed.
select 'wrong code' as case, public.finish_number_invite_proof('14155550101', 'hash-wrong')::text as answer;
select 'tries' as case, (select tries::text from public.number_invite_proofs where number = '14155550101') as answer;
select 'hook before: expect not on the list' as case, pg_temp.answer('14155550101') as answer;
select 'right code' as case, public.finish_number_invite_proof('14155550101', 'hash-right')::text as answer;
select 'invite number' as case, (select phone from public.invites where email = 'invited@numproof.test') as answer
union all select 'proofs left', (select count(*)::text from public.number_invite_proofs where number = '14155550101');

\echo '== 2b. five wrong tries: expect false for the right code =='
select public.start_number_invite_proof('14155550105', 'other@numproof.test', 'hash-five');
select public.finish_number_invite_proof('14155550105', 'x1'), public.finish_number_invite_proof('14155550105', 'x2'),
       public.finish_number_invite_proof('14155550105', 'x3'), public.finish_number_invite_proof('14155550105', 'x4'),
       public.finish_number_invite_proof('14155550105', 'x5');
select 'right code after five' as case, public.finish_number_invite_proof('14155550105', 'hash-five')::text as answer;
select 'other invite number' as case, coalesce((select phone from public.invites where email = 'other@numproof.test'), '<none>') as answer;

\echo '== 3. hook: expect {} for the proved number, not on the list for another =='
select 'proved number' as case, pg_temp.answer('14155550101') as answer
union all select 'unproved number', pg_temp.answer('14155550105');

\echo '== 4. grants: expect false, false, false, false =='
select 'anon start'   as case, has_function_privilege('anon', 'public.start_number_invite_proof(text, text, text)', 'execute') as answer
union all select 'authenticated start', has_function_privilege('authenticated', 'public.start_number_invite_proof(text, text, text)', 'execute')
union all select 'anon finish', has_function_privilege('anon', 'public.finish_number_invite_proof(text, text)', 'execute')
union all select 'authenticated finish', has_function_privilege('authenticated', 'public.finish_number_invite_proof(text, text)', 'execute');

rollback;
