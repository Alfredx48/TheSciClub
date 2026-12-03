-- ============================================================================
-- Clicks on the links in the club's emails (20261203110000)
-- ============================================================================
-- Read every answer against its expect line:
--
--   1. nobody reads the tables; only an administrator reads the clicks
--   2. a member's click is kept once in ten minutes, and answered 'opened'
--   3. a click signed out is kept without a member, answered 'held', and
--      becomes the member's once they are one (settled)
--   4. what a click led to in 24 hours: activity, notifications, the nudge
--   5. a share link still answers as before
--
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/email-clicks.sql
--
-- One transaction, rolled back; each expected refusal in its own savepoint.
-- Never against the hosted project.
-- ============================================================================

\set ON_ERROR_STOP off
\set VERBOSITY terse
\pset pager off
\pset null '<null>'

begin;

-- ------------------------------------------------------------------ set-up --
-- 01 an administrator; 02 a member emailed; 03 a guest who joins later.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at) values
  ('cccccccc-1204-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'admin1204@probe.test', now(), now() - interval '90 days'),
  ('cccccccc-1204-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'member1204@probe.test', now(), now() - interval '40 days'),
  ('cccccccc-1204-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'guest1204@probe.test', now(), now());

insert into public.members (id, type, status, display_name, username, birth_date, level_range, state, is_admin, created_at) values
  ('cccccccc-1204-0000-0000-000000000001', 'peer', 'active', 'Admin A', 'probe.admina1204', '1980-01-01', 'T1–T6', 'CA', true, now() - interval '90 days'),
  ('cccccccc-1204-0000-0000-000000000002', 'peer', 'active', 'Member Probe', 'probe.member1204', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '40 days');

-- Two emails sent: one to the member, one to the guest; and their delivery rows.
insert into public.email_sends (code, kind, subject, address_hash, message_id) values
  ('aaaaaaaa1204', 'notification', 'Message from Sam',
   encode(sha256(convert_to('member1204@probe.test', 'UTF8')), 'hex'), 'probe-msg-1204-a'),
  ('bbbbbbbb1204', 'invite', 'Ada invited you to The SCI Club',
   encode(sha256(convert_to('guest1204@probe.test', 'UTF8')), 'hex'), 'probe-msg-1204-b');
insert into public.delivery_log (channel, kind, outcome, address_hash, message_id) values
  ('email', 'Message from Sam', 'delivered',
   encode(sha256(convert_to('member1204@probe.test', 'UTF8')), 'hex'), 'probe-msg-1204-a');

-- ========================================================== 1. who reads ====
select set_config('request.jwt.claims', '{"sub":"cccccccc-1204-0000-0000-000000000002","role":"authenticated"}', true) is not null as ok;
set local role authenticated;

\echo '== 1a. a member reads the sends (expect: permission denied) =='
savepoint s;
select count(*) from public.email_sends;
rollback to savepoint s;

\echo '== 1b. a member reads the clicks by kind (expect: Only administrators read what was sent.) =='
savepoint s;
select public.admin_email_clicks(30);
rollback to savepoint s;

-- ========================================================== 2. a click ======
\echo '== 2a. the member clicks twice, as the app and the site (expect opened, opened) =='
select public.share_link_opened('aaaaaaaa1204', true) as first;
select public.share_link_opened('aaaaaaaa1204', true) as again;

-- ========================================================== 4. led to =======
\echo '== 4a. then turns notifications on and taps the nudge (expect no error) =='
reset role;
insert into public.push_subscriptions (endpoint, member_id, p256dh, auth, created_at)
values ('apns:sandbox:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 'cccccccc-1204-0000-0000-000000000002', null, null, now() + interval '5 minutes');
set local role authenticated;
select public.note_install_nudge('app_store');
select public.note_install_nudge('nonsense');
reset role;

-- One transaction has one now(): the tap, as if ten minutes after the click.
update public.install_nudge_taps set at = now() + interval '10 minutes'
 where member_id = 'cccccccc-1204-0000-0000-000000000002';

\echo '== 4b. nudge taps kept (expect 1) =='
select count(*) from public.install_nudge_taps where member_id = 'cccccccc-1204-0000-0000-000000000002';

-- ========================================================== 3. a guest ======
select set_config('request.jwt.claims', '{"role":"anon"}', true) is not null as ok;
set local role anon;
\echo '== 3a. the guest clicks the invite, signed out (expect held) =='
select public.share_link_opened('bbbbbbbb1204', true) as came;
reset role;

\echo '== 3b. the guest joins; the app settles the held code (expect opened, then the click is theirs: 1) =='
insert into public.members (id, type, status, display_name, username, birth_date, level_range, state, created_at) values
  ('cccccccc-1204-0000-0000-000000000003', 'peer', 'active', 'Guest Probe', 'probe.guest1204', '1980-01-01', 'T1–T6', 'CA', now());
select set_config('request.jwt.claims', '{"sub":"cccccccc-1204-0000-0000-000000000003","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select public.share_link_opened('bbbbbbbb1204', false) as came;
reset role;
select count(*) as theirs from public.email_clicks where code = 'bbbbbbbb1204' and member_id = 'cccccccc-1204-0000-0000-000000000003';

-- ========================================================== reading ==========
select set_config('request.jwt.claims', '{"sub":"cccccccc-1204-0000-0000-000000000001","role":"authenticated"}', true) is not null as ok;
set local role authenticated;

\echo '== 2b/4c. the member''s page (expect one email: notification, clicks 1, ledTo notifications and install) =='
select e ->> 'subject' as subject, e ->> 'kind' as kind, e ->> 'clicks' as clicks, e -> 'ledTo' as led_to
  from jsonb_array_elements(public.admin_member_email_log('cccccccc-1204-0000-0000-000000000002')) e;

\echo '== 3c/4d. by kind (expect invite: sent 1, clicked 1, joined 1; notification: sent 1, clicked 1, notifications 1, install 1) =='
select k ->> 'kind' as kind, k ->> 'sent' as sent, k ->> 'clicked' as clicked, k ->> 'joined' as joined,
       k ->> 'notifications' as notifications, k ->> 'install' as install
  from jsonb_array_elements(public.admin_email_clicks(30)) k
 where k ->> 'kind' in ('invite', 'notification');

-- ========================================================== 5. share links ==
\echo '== 5. an unknown code still answers as a share link does (expect <null>) =='
select public.share_link_opened('cccccccc1204', true) as came;
reset role;

rollback;
