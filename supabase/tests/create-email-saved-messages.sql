-- ============================================================================
-- Create email: saved messages and Send in the app (20261203100000)
-- ============================================================================
-- Read every answer against its expect line:
--
--   1. only an administrator saves, lists or deletes a message; nobody reads
--      the table
--   2. saving under a name already there, in any case, replaces it
--   3. Send in the app counts as sent, marked 'app', once for two presses,
--      and only an administrator's
--
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/create-email-saved-messages.sql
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
-- 01 an administrator; 02 a member asked back; 03 a member.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at) values
  ('cccccccc-1203-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'admin1203@probe.test', now(), now() - interval '90 days'),
  ('cccccccc-1203-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'asked1203@probe.test', now(), now() - interval '40 days'),
  ('cccccccc-1203-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'member1203@probe.test', now(), now() - interval '40 days');

insert into public.members (id, type, status, display_name, username, birth_date, level_range, state, is_admin, created_at) values
  ('cccccccc-1203-0000-0000-000000000001', 'peer', 'active', 'Admin A', 'probe.admina1203', '1980-01-01', 'T1–T6', 'CA', true, now() - interval '90 days'),
  ('cccccccc-1203-0000-0000-000000000002', 'peer', 'active', 'Asked Probe', 'probe.asked1203', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '40 days'),
  ('cccccccc-1203-0000-0000-000000000003', 'peer', 'active', 'Member Probe', 'probe.member1203', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '40 days');

-- ========================================================== 1. who may ======
select set_config('request.jwt.claims', '{"sub":"cccccccc-1203-0000-0000-000000000003","role":"authenticated"}', true) is not null as ok;
set local role authenticated;

\echo '== 1a. a member saves a message (expect: Not an administrator) =='
savepoint s;
select public.admin_email_message_save('Mine', 'Hi', 'Hey {first name}');
rollback to savepoint s;

\echo '== 1b. a member lists them (expect: Not an administrator) =='
savepoint s;
select public.admin_email_messages();
rollback to savepoint s;

\echo '== 1c. a member reads the table (expect: permission denied) =='
savepoint s;
select count(*) from public.admin_email_messages;
rollback to savepoint s;

\echo '== 1d. a member counts a message as sent in the app (expect: Not an administrator) =='
savepoint s;
select public.admin_member_ask_sent_in_app('cccccccc-1203-0000-0000-000000000002');
rollback to savepoint s;
reset role;

-- ========================================================== 2. saving =======
select set_config('request.jwt.claims', '{"sub":"cccccccc-1203-0000-0000-000000000001","role":"authenticated"}', true) is not null as ok;
set local role authenticated;

\echo '== 2a. a message with no name (expect: Give the message a name.) =='
savepoint s;
select public.admin_email_message_save('  ', 'Hi', 'Hey {first name}');
rollback to savepoint s;

\echo '== 2b. the administrator saves "Short ask", then "short ask " again (expect no error) =='
select public.admin_email_message_save('Short ask', 'Hi', 'Hey {first name}') is not null as saved;
select public.admin_email_message_save('short ask ', 'Hello', 'Hello {first name}, {profile link}') is not null as saved;

\echo '== 2c. listed (expect one: short ask, Hello, by Admin A) =='
select m ->> 'name' as name, m ->> 'subject' as subject, m -> 'by' ->> 'name' as by
  from jsonb_array_elements(public.admin_email_messages()) m;

\echo '== 2d. deleted (expect 0 listed) =='
select public.admin_email_message_delete((public.admin_email_messages() -> 0 ->> 'id')::uuid);
select jsonb_array_length(public.admin_email_messages()) as listed;

-- ========================================================== 3. in the app ===
\echo '== 3a. before the card asked for its link (expect: Open the member''s page again, then send.) =='
savepoint s;
select public.admin_member_ask_sent_in_app('cccccccc-1203-0000-0000-000000000002');
rollback to savepoint s;

\echo '== 3b. the card asks for its link, then Send in the app twice at once (expect no error) =='
select public.share_link('ask', 'cccccccc-1203-0000-0000-000000000002', '/me', 'Asked Probe', 'email') is not null as linked;
select public.admin_member_ask_sent_in_app('cccccccc-1203-0000-0000-000000000002');
select public.admin_member_ask_sent_in_app('cccccccc-1203-0000-0000-000000000002');

\echo '== 3c. the card reads it (expect Admin A, sent: true, sends 1, sentHow app) =='
select a -> 'by' ->> 'name' as sender, (a ->> 'sentAt') is not null as sent,
       a ->> 'sends' as sends, a ->> 'sentHow' as how
  from jsonb_array_elements(public.admin_member_asks('cccccccc-1203-0000-0000-000000000002')) a;
reset role;

rollback;
