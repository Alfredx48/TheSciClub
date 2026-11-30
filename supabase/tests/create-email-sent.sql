-- ============================================================================
-- Create email: Confirm sent (20261130150000)
-- ============================================================================
-- The owner, 2026-11-30: "let the admin confirm an e-mail was sent. Then grey
-- out the button for 72 hours". Read every answer against its expect line:
--
--   1. only an administrator confirms, and only after their own Create email
--   2. two presses in a breath are one
--   3. another administrator reads who sent it and when; nobody reads the table
--   4. Undo takes back only one's own Confirm sent
--
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/create-email-sent.sql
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
-- 01 and 02 administrators; 03 a member asked back; 04 a member.
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, created_at) values
  ('cccccccc-1130-0000-0000-000000000001', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'admin1130a@probe.test', now(), now() - interval '90 days'),
  ('cccccccc-1130-0000-0000-000000000002', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'admin1130b@probe.test', now(), now() - interval '90 days'),
  ('cccccccc-1130-0000-0000-000000000003', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'asked1130@probe.test', now(), now() - interval '40 days'),
  ('cccccccc-1130-0000-0000-000000000004', '00000000-0000-0000-0000-000000000000',
   'authenticated', 'authenticated', 'member1130@probe.test', now(), now() - interval '40 days');

insert into public.members (id, type, status, display_name, username, birth_date, level_range, state, is_admin, created_at) values
  ('cccccccc-1130-0000-0000-000000000001', 'peer', 'active', 'Admin A', 'probe.admina1130', '1980-01-01', 'T1–T6', 'CA', true, now() - interval '90 days'),
  ('cccccccc-1130-0000-0000-000000000002', 'peer', 'active', 'Admin B', 'probe.adminb1130', '1980-01-01', 'T1–T6', 'CA', true, now() - interval '90 days'),
  ('cccccccc-1130-0000-0000-000000000003', 'peer', 'active', 'Asked Probe', 'probe.asked1130', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '40 days'),
  ('cccccccc-1130-0000-0000-000000000004', 'peer', 'active', 'Member Probe', 'probe.member1130', '1980-01-01', 'T1–T6', 'CA', false, now() - interval '40 days');

-- ========================================================== 1. confirming ===
select set_config('request.jwt.claims',
  '{"sub":"cccccccc-1130-0000-0000-000000000001","role":"authenticated"}', true) is not null as ok;
set local role authenticated;

\echo '== 1a. Admin A confirms before pressing Create email (expect: Press Create email first.) =='
savepoint s;
select public.admin_member_ask_sent('cccccccc-1130-0000-0000-000000000003');
rollback to savepoint s;

\echo '== 1b. Admin A presses Create email, then Confirm sent twice at once (expect no error) =='
select public.share_link_tapped(
  public.share_link('ask', 'cccccccc-1130-0000-0000-000000000003', '/me', 'Asked Probe', 'email'));
select public.admin_member_ask_sent('cccccccc-1130-0000-0000-000000000003');
select public.admin_member_ask_sent('cccccccc-1130-0000-0000-000000000003');
reset role;

select set_config('request.jwt.claims',
  '{"sub":"cccccccc-1130-0000-0000-000000000004","role":"authenticated"}', true) is not null as ok;
set local role authenticated;

\echo '== 1c. a member who is not an administrator confirms (expect: Not an administrator) =='
savepoint s;
select public.admin_member_ask_sent('cccccccc-1130-0000-0000-000000000003');
rollback to savepoint s;

\echo '== 3a. the member reads the table (expect: permission denied) =='
savepoint s;
select count(*) from public.share_link_sends;
rollback to savepoint s;
reset role;

-- ========================================================== 2. one press ====
\echo '== 2. confirms kept (expect 1) =='
select count(*) as sends from public.share_link_sends s
  join public.share_links l on l.id = s.link_id
 where l.target = 'cccccccc-1130-0000-0000-000000000003';

-- ========================================================== 3. reading ======
select set_config('request.jwt.claims',
  '{"sub":"cccccccc-1130-0000-0000-000000000002","role":"authenticated"}', true) is not null as ok;
set local role authenticated;

\echo '== 3b. Admin B reads who sent it (expect Admin A, sent: true, sends 1, times 1) =='
select a -> 'by' ->> 'name' as sender, (a ->> 'sentAt') is not null as sent,
       a ->> 'sends' as sends, a ->> 'times' as times
  from jsonb_array_elements(public.admin_member_asks('cccccccc-1130-0000-0000-000000000003')) a;

-- ========================================================== 4. undo =========
\echo '== 4a. Admin B presses Undo on Admin A''s Confirm sent (expect no error, and 1 kept) =='
select public.admin_member_ask_unsent('cccccccc-1130-0000-0000-000000000003');
reset role;
select count(*) as sends from public.share_link_sends s
  join public.share_links l on l.id = s.link_id
 where l.target = 'cccccccc-1130-0000-0000-000000000003';

select set_config('request.jwt.claims',
  '{"sub":"cccccccc-1130-0000-0000-000000000004","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
\echo '== 4b. a member presses Undo (expect: Not an administrator) =='
savepoint s;
select public.admin_member_ask_unsent('cccccccc-1130-0000-0000-000000000003');
rollback to savepoint s;
reset role;

select set_config('request.jwt.claims',
  '{"sub":"cccccccc-1130-0000-0000-000000000001","role":"authenticated"}', true) is not null as ok;
set local role authenticated;
\echo '== 4c. Admin A presses Undo (expect no error, then 0 kept) =='
select public.admin_member_ask_unsent('cccccccc-1130-0000-0000-000000000003');
reset role;
select count(*) as sends from public.share_link_sends s
  join public.share_links l on l.id = s.link_id
 where l.target = 'cccccccc-1130-0000-0000-000000000003';

rollback;
