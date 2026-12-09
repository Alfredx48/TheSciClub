-- ============================================================================
-- Taps on pushed notifications, and what followed (20261209120000)
-- ============================================================================
-- The owner, 2026-12-09: in Admin › Sent, how many notifications were tapped
-- to come back to the club, and which taps led to activity; for the counts
-- and for each email in the list. Read every answer against its expect line:
--
--   1. a pressed push (notifications_mark_read_by_tag) is kept as a tap, once
--      a minute, and members cannot read the taps
--   2. a tap counts against the latest push of its tag to that member; a
--      member's devices pushed together are one notification
--   3. what followed within the hour: wrote (a message), any activity
--   4. an email in the list: its clicks and what followed, by name
--   5. a member who is not an administrator is refused both readings
--
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/push-taps.sql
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
-- 01 an administrator; 02 a member who taps; 03 a member who does not.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at) values
  ('dddddddd-1209-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'admin1209@probe.test', now()),
  ('dddddddd-1209-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'tapper1209@probe.test', now()),
  ('dddddddd-1209-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'other1209@probe.test', now());

-- Members for weeks, so a click is not taken for joining.
insert into public.members (id, type, status, display_name, username, birth_date, level_range, state, is_admin, created_at) values
  ('dddddddd-1209-0000-0000-000000000001', 'peer', 'active', 'Tap Admin', 'probe.tapadmin1209', '1980-01-01', 'T1–T6', 'CA', true, now() - interval '40 days'),
  ('dddddddd-1209-0000-0000-000000000002', 'peer', 'active', 'Tap Member', 'probe.tapper1209', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '40 days'),
  ('dddddddd-1209-0000-0000-000000000003', 'peer', 'active', 'Other Member', 'probe.other1209', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '40 days');

insert into public.chat_threads (id, kind, direct_key) values
  ('dddddddd-1209-0000-0000-0000000000c1', 'direct', 'tap-probe-1209');
insert into public.chat_thread_members (thread_id, member_id) values
  ('dddddddd-1209-0000-0000-0000000000c1', 'dddddddd-1209-0000-0000-000000000002'),
  ('dddddddd-1209-0000-0000-0000000000c1', 'dddddddd-1209-0000-0000-000000000003');

-- Pushes: to 02 three hours ago and half an hour ago (two devices), a reply
-- to 02 twenty minutes ago, and to 03 half an hour ago.
insert into public.delivery_log (at, channel, kind, outcome, member_id, tag) values
  (now() - interval '3 hours',    'push', 'direct', 'sent', 'dddddddd-1209-0000-0000-000000000002', 'thread:probe1209'),
  (now() - interval '30 minutes', 'push', 'direct', 'sent', 'dddddddd-1209-0000-0000-000000000002', 'thread:probe1209'),
  (now() - interval '30 minutes', 'push', 'direct', 'sent', 'dddddddd-1209-0000-0000-000000000002', 'thread:probe1209'),
  (now() - interval '20 minutes', 'push', 'reply',  'sent', 'dddddddd-1209-0000-0000-000000000002', 'topic:probe1209'),
  (now() - interval '30 minutes', 'push', 'direct', 'sent', 'dddddddd-1209-0000-0000-000000000003', 'thread:probe1209');

-- An email to 02, clicked two hours ago.
insert into public.email_sends (code, kind, subject, message_id) values
  ('dddddddd1209', 'notification', 'Message from a member', 'probe-msg-1209');
insert into public.delivery_log (id, channel, kind, outcome, message_id) overriding system value values
  (912091209, 'email', 'Message from a member', 'delivered', 'probe-msg-1209');
insert into public.email_clicks (code, member_id, at) values
  ('dddddddd1209', 'dddddddd-1209-0000-0000-000000000002', now() - interval '2 hours');

-- ========================================================== 1. a tap =======
select set_config('request.jwt.claims', '{"sub":"dddddddd-1209-0000-0000-000000000002","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
select public.notifications_mark_read_by_tag('thread:probe1209');
select public.notifications_mark_read_by_tag('thread:probe1209');

\echo expect: ERROR: permission denied for table push_taps
savepoint s;
select count(*) from public.push_taps;
rollback to savepoint s;
reset role;

\echo expect: 1
select count(*) as taps from public.push_taps where member_id = 'dddddddd-1209-0000-0000-000000000002';

-- One transaction has one now(): the tap as if 25 minutes ago, and a message
-- from 02 ten minutes after it.
update public.push_taps set at = now() - interval '25 minutes'
 where member_id = 'dddddddd-1209-0000-0000-000000000002';
insert into public.chat_messages (thread_id, author_id, body, created_at) values
  ('dddddddd-1209-0000-0000-0000000000c1', 'dddddddd-1209-0000-0000-000000000002', 'On my way', now() - interval '15 minutes');

-- ================================================== 2, 3. by kind ===========
select set_config('request.jwt.claims', '{"sub":"dddddddd-1209-0000-0000-000000000001","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
-- Pushes logged before 20261209120000 have no member and are not counted.
\echo expect: direct sent 3, tapped 1, wrote 1, active 1; reply sent 1, tapped 0
select k ->> 'kind' as kind, k ->> 'sent' as sent, k ->> 'tapped' as tapped,
       k ->> 'wrote' as wrote, k ->> 'active' as active
  from jsonb_array_elements(public.admin_push_taps(7)) k
 where k ->> 'kind' in ('direct', 'reply');

-- ================================================== 4. an email =============
\echo expect: 1 | 0 | ["wrote"]
select e ->> 'clicks' as clicks, e ->> 'guestClicks' as guest, e -> 'ledTo' as led_to
  from jsonb_array_elements(public.admin_sent_email_clicks(array[912091209]::bigint[])) e;
reset role;

-- ================================================== 5. a member ============
select set_config('request.jwt.claims', '{"sub":"dddddddd-1209-0000-0000-000000000003","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
\echo expect: ERROR: Only administrators read what was sent.
savepoint s;
select public.admin_push_taps(7);
rollback to savepoint s;
\echo expect: ERROR: Only administrators read what was sent.
savepoint s;
select public.admin_sent_email_clicks(array[1]::bigint[]);
rollback to savepoint s;
reset role;

rollback;
