-- ============================================================================
-- What somebody wrote when they asked for an invite, on the admin pages
-- (20261208150000)
-- ============================================================================
-- The owner, 2026-12-08: show the note sent with an invite request in admin,
-- "so we know how they came to the club". Read every answer against its
-- expect line:
--
--   1. a request answered the app's way (invite emailed first, then the
--      request marked invited) copies its note onto that invite
--   2. one answered by invite_from_request's way (invite_id) copies it too
--   3. the note outlives the request, deleted 90 days after it is answered
--   4. an administrator reads each note with its invite and member
--   5. a member who is not an administrator is refused
--
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/invite-request-notes.sql
--
-- One transaction, rolled back; the expected refusal in its own savepoint.
-- Never against the hosted project.
-- ============================================================================

\set ON_ERROR_STOP off
\set VERBOSITY terse
\pset pager off
\pset null '<null>'

begin;

-- ------------------------------------------------------------------ set-up --
-- 01 an administrator, 02 a member; 03 asked by email and joined.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('aaaaaaaa-1208-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin1208@probe.test', now()),
  ('aaaaaaaa-1208-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'member1208@probe.test', now()),
  ('aaaaaaaa-1208-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'asked1208@probe.test', now());

insert into public.members (id, type, status, display_name, username, birth_date, level_range, state, is_admin) values
  ('aaaaaaaa-1208-0000-0000-000000000001', 'peer', 'active', 'Note Admin', 'probe.noteadmin1208', '1980-01-01', 'T1–T6', 'CA', true),
  ('aaaaaaaa-1208-0000-0000-000000000002', 'peer', 'active', 'Note Member', 'probe.notemember1208', '1980-01-01', 'T1–T6', 'CA', false);

insert into public.organizations (id, name, short_code) values
  ('aaaaaaaa-1208-0000-0000-0000000000f1', 'Note Probe Org', 'NPQZ');

insert into public.invite_requests (id, organization_id, admin_id, name, email, phone, note, created_at) values
  ('aaaaaaaa-1208-0000-0000-0000000000a1', 'aaaaaaaa-1208-0000-0000-0000000000f1',
   'aaaaaaaa-1208-0000-0000-000000000001', 'Asked By Email', 'asked1208@probe.test', null,
   'A friend at physical therapy told me', now() - interval '1 hour'),
  ('aaaaaaaa-1208-0000-0000-0000000000a2', 'aaaaaaaa-1208-0000-0000-0000000000f1',
   'aaaaaaaa-1208-0000-0000-000000000001', 'Asked By Number', null, '15550001208',
   'Saw the club at an expo', now() - interval '1 hour');

-- The app's email way: the invite first, then the request marked invited.
insert into public.invites (id, email, phone_raw, status, invited_by_member_id, note, created_at) values
  ('aaaaaaaa-1208-0000-0000-0000000000e1', 'asked1208@probe.test', '', 'pending',
   'aaaaaaaa-1208-0000-0000-000000000001', 'Asked By Email (asked for an invite)', now());
update public.invite_requests set status = 'invited', answered_at = now(),
       answered_by = 'aaaaaaaa-1208-0000-0000-000000000001'
 where id = 'aaaaaaaa-1208-0000-0000-0000000000a1';

-- invite_from_request's way: the request names its invite.
insert into public.invites (id, email, phone_raw, status, invited_by_member_id, note, created_at) values
  ('aaaaaaaa-1208-0000-0000-0000000000e2', null, '15550001208', 'pending',
   'aaaaaaaa-1208-0000-0000-000000000001', 'Asked By Number (asked for an invite)', now());
update public.invite_requests set status = 'invited', answered_at = now(),
       answered_by = 'aaaaaaaa-1208-0000-0000-000000000001',
       invite_id = 'aaaaaaaa-1208-0000-0000-0000000000e2'
 where id = 'aaaaaaaa-1208-0000-0000-0000000000a2';

-- 03 joins from the emailed invite.
insert into public.members (id, type, status, display_name, username, birth_date, level_range, state, invite_id) values
  ('aaaaaaaa-1208-0000-0000-000000000003', 'peer', 'active', 'Asked Joiner', 'probe.asked1208', '1990-01-01', 'T7–T12', 'CA', 'aaaaaaaa-1208-0000-0000-0000000000e1');

-- ====================================================== 1, 2. copied =======
\echo expect: e1 | A friend at physical therapy told me, e2 | Saw the club at an expo
select right(id::text, 2) as invite, request_note
  from public.invites where id::text like 'aaaaaaaa-1208-%' order by id;

-- ======================================================= 3. outlives =======
delete from public.invite_requests where id::text like 'aaaaaaaa-1208-%';
\echo expect: 2
select count(*) as kept from public.invites
 where id::text like 'aaaaaaaa-1208-%' and request_note is not null;

-- ================================================== 4. an administrator ====
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-1208-0000-0000-000000000001","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
\echo expect: e1 | 03 | A friend at physical therapy told me
select right(n.invite_id::text, 2) as invite, right(n.member_id::text, 2) as member, n.note
  from public.admin_invite_request_notes('aaaaaaaa-1208-0000-0000-000000000003') n;
reset role;

-- ===================================================== 5. a member =========
select set_config('request.jwt.claims',
  '{"sub":"aaaaaaaa-1208-0000-0000-000000000002","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
savepoint refused;
\echo expect: ERROR: Not an administrator
select count(*) from public.admin_invite_request_notes();
rollback to savepoint refused;
reset role;

rollback;
