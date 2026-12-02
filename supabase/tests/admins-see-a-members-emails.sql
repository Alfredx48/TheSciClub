-- ============================================================================
-- An administrator sees the emails sent to a member; nobody else does
-- ============================================================================
-- 20261202170000: admin_member_emails lists what was sent to the member's
-- sign-in address only, each email once as it last stood, newest first, and
-- refuses anybody but an administrator.
--
--   psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/admins-see-a-members-emails.sql
--
-- Rolls back.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

insert into auth.users (id, instance_id, aud, role, email) values
  ('12021701-0000-4000-8000-00000000000a', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin@probe.example'),
  ('12021701-0000-4000-8000-00000000000b', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'Bo@Probe.example');
insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, city, is_admin) values
  ('12021701-0000-4000-8000-00000000000a', 'peer', 'active', 'Admin Probe', '19990121701', '1980-01-01', 'T1–T6', 'CA', 'Sacramento', true),
  ('12021701-0000-4000-8000-00000000000b', 'peer', 'active', 'Bo Probe',    '19990121702', '1980-01-01', 'T1–T6', 'CA', 'Sacramento', false);

-- Bo's address: one email sent then delivered, one bounced. Somebody else's: one.
insert into public.delivery_log (at, channel, kind, outcome, reason, address_hash, message_id) values
  (now() - interval '2 days',              'email', 'Your event is tomorrow', 'sent',      null, encode(sha256(convert_to('bo@probe.example', 'UTF8')), 'hex'), 'probe-1'),
  (now() - interval '2 days' + interval '5 seconds', 'email', 'Your event is tomorrow', 'delivered', null, encode(sha256(convert_to('bo@probe.example', 'UTF8')), 'hex'), 'probe-1'),
  (now() - interval '1 hour',              'email', 'Ana sent you a message', 'bounced', 'Mailbox full', encode(sha256(convert_to('bo@probe.example', 'UTF8')), 'hex'), 'probe-2'),
  (now() - interval '1 hour',              'email', 'Not for Bo', 'delivered', null, encode(sha256(convert_to('someone@probe.example', 'UTF8')), 'hex'), 'probe-3');

\echo ''
\echo '== 1. an administrator: Bo''s two emails, newest first, each as it last stood (expect bounced, delivered) =='
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"12021701-0000-4000-8000-00000000000a","role":"authenticated"}', true);
select subject, outcome, reason from public.admin_member_emails('12021701-0000-4000-8000-00000000000b');

\echo ''
\echo '== 2. Bo himself is refused (expect permission error) =='
select set_config('request.jwt.claims', '{"sub":"12021701-0000-4000-8000-00000000000b","role":"authenticated"}', true);
select count(*) from public.admin_member_emails('12021701-0000-4000-8000-00000000000b');

rollback;
