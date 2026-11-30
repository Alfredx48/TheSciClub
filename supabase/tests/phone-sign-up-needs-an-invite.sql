-- ============================================================================
-- A phone sign-up needs an invite too (20261130100000)
-- ============================================================================
-- "Text me a code" (src/lib/phone-sign-in.ts): the sign-up hook, i_am_invited
-- and claim_invite treat a number Auth has confirmed as they treat a confirmed
-- email. Every answer is printed and read against its expect line:
--
--   1. hook passes ({}): a number with a pending invite, typed any way; any
--      US number with a live token; any US number while joining is open
--   2. hook refuses (403, "This number is not on the invite list."): an
--      uninvited number; a blocked number with a pending invite or a token, or
--      while open; a foreign number of ten digits (normalize_phone would take
--      it for a US one) with a token; no number; email-shaped payloads keep
--      the email sentence
--   3. i_am_invited: a confirmed number with a pending invite, or while open,
--      is invited; an unconfirmed invited number is not; a blocked one is not
--   4. claim_invite refuses a confirmed blocked number
--
-- End to end against GoTrue (signInWithOtp with test numbers, phone change,
-- sabotage with the 20261116200000 hook) was run on a fresh stack, 2026-11-30.
--
-- Run it against a local stack (never the hosted project):
--
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/phone-sign-up-needs-an-invite.sql
--
-- One transaction, rolled back.
-- ============================================================================

\set ON_ERROR_STOP off
\set VERBOSITY terse
\pset pager off
\pset null '<null>'

begin;

update public.club_joining set open = false;

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, phone, phone_confirmed_at) values
  ('aaaaaaaa-1130-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'inviter@probe.test', now(), null, null),
  ('aaaaaaaa-1130-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, null, '14155559101', now()),
  ('aaaaaaaa-1130-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, null, '14155559103', null),
  ('aaaaaaaa-1130-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, null, '14155559104', now()),
  ('aaaaaaaa-1130-0000-0000-000000000005', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', null, null, '14155559105', now());

insert into public.members (id, type, status, display_name, username, phone, birth_date, level_range, state, is_admin) values
  ('aaaaaaaa-1130-0000-0000-000000000001', 'mentor', 'active', 'Inviter', 'probe.inviter1130', null, '1980-01-01', 'T1–T6', 'CA', false);

insert into public.invites (phone_raw, email, status, invited_by_member_id, token_hash) values
  ('(415) 555-9101', null, 'pending', 'aaaaaaaa-1130-0000-0000-000000000001', null),
  ('4155559103',     null, 'pending', 'aaaaaaaa-1130-0000-0000-000000000001', null),
  ('415-555-9104',   null, 'pending', 'aaaaaaaa-1130-0000-0000-000000000001', null),
  (null, 'token@probe.test', 'pending', 'aaaaaaaa-1130-0000-0000-000000000001', encode(extensions.digest('probe-phone-token', 'sha256'), 'hex'));
insert into public.blocked_numbers (phone_raw, reason) values ('4155559104', 'probe');

-- The payload GoTrue sends, cut down to what is read.
create function pg_temp.ev(provider text, number text, token text default null)
returns jsonb language sql as $$
  select jsonb_build_object('user', jsonb_build_object(
    'email', '',
    'phone', coalesce(number, ''),
    'app_metadata', jsonb_build_object('provider', provider),
    'user_metadata', case when token is null then '{}'::jsonb else jsonb_build_object('invite_token', token) end
  ));
$$;
create function pg_temp.answer(event jsonb) returns text language sql as $$
  select coalesce(public.signup_needs_an_invite(event) -> 'error' ->> 'message', '{}');
$$;

\echo '== 1. passes: expect {} on every line =='
select 'number with a pending invite'        as case, pg_temp.answer(pg_temp.ev('phone', '14155559101')) as answer
union all select 'another number + live token', pg_temp.answer(pg_temp.ev('phone', '14155559199', 'probe-phone-token'));

\echo '== 2. refused: expect "This number is not on the invite list." on every line =='
select 'uninvited number'                         as case, pg_temp.answer(pg_temp.ev('phone', '14155559199')) as answer
union all select 'blocked number, pending invite', pg_temp.answer(pg_temp.ev('phone', '14155559104'))
union all select 'blocked number + live token',    pg_temp.answer(pg_temp.ev('phone', '14155559104', 'probe-phone-token'))
union all select 'foreign 10 digits + live token', pg_temp.answer(pg_temp.ev('phone', '4475559101', 'probe-phone-token'))
union all select 'UK number + live token',         pg_temp.answer(pg_temp.ev('phone', '447700900123', 'probe-phone-token'))
union all select 'no number + live token',         pg_temp.answer(pg_temp.ev('phone', null, 'probe-phone-token'));

update public.club_joining set open = true;
\echo '== 1b/2b. while open: expect {} | This number is not on the invite list. | This number is not on the invite list. =='
select pg_temp.answer(pg_temp.ev('phone', '14155559199')) as any_us_number,
       pg_temp.answer(pg_temp.ev('phone', '14155559104')) as blocked_number,
       pg_temp.answer(pg_temp.ev('phone', '4475559101'))  as foreign_ten_digits;
update public.club_joining set open = false;

\echo '== 3. i_am_invited: expect t | f | f | f, then with joining open t | f | f =='
create function pg_temp.invited_as(account uuid) returns boolean language plpgsql as $$
declare answer boolean;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', account, 'role', 'authenticated')::text, true);
  select public.i_am_invited() into answer;
  return answer;
end;
$$;
select pg_temp.invited_as('aaaaaaaa-1130-0000-0000-000000000002') as confirmed_invited,
       pg_temp.invited_as('aaaaaaaa-1130-0000-0000-000000000003') as unconfirmed_invited,
       pg_temp.invited_as('aaaaaaaa-1130-0000-0000-000000000004') as blocked_invited,
       pg_temp.invited_as('aaaaaaaa-1130-0000-0000-000000000005') as confirmed_uninvited;
update public.club_joining set open = true;
select pg_temp.invited_as('aaaaaaaa-1130-0000-0000-000000000005') as open_confirmed,
       pg_temp.invited_as('aaaaaaaa-1130-0000-0000-000000000003') as open_unconfirmed,
       pg_temp.invited_as('aaaaaaaa-1130-0000-0000-000000000004') as open_blocked;
update public.club_joining set open = false;

\echo '== 4. claim_invite with a live token: expect f (blocked number) | t (confirmed number) =='
select (select set_config('request.jwt.claims', json_build_object('sub', 'aaaaaaaa-1130-0000-0000-000000000004', 'role', 'authenticated')::text, true) is not null
          and public.claim_invite('probe-phone-token')) as blocked,
       (select set_config('request.jwt.claims', json_build_object('sub', 'aaaaaaaa-1130-0000-0000-000000000005', 'role', 'authenticated')::text, true) is not null
          and public.claim_invite('probe-phone-token')) as confirmed;

rollback;
