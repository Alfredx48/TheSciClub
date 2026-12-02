-- ============================================================================
-- Guests outside the club hear by email when an event changes
-- ============================================================================
-- 20261202120000: a guest who said Going hears of the date, time, place, in
-- person / online, the video link and a cancellation or deletion; Interested
-- of the date, time, place and in person / online only. Not a member's
-- answer, nor a guest whose address is a member's who answered in the app.
-- One email for a series, changes merged, sent after ten quiet minutes, and
-- a change to a date since cancelled is dropped.
--
--   psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/guests-hear-of-event-changes.sql
--
-- Rolls back.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

insert into auth.users (id, email, aud, role) values
  ('aaaaaaaa-1202-0000-0000-00000000000a', 'ana.member@example.test', 'authenticated', 'authenticated');
insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, is_admin) values
  ('aaaaaaaa-1202-0000-0000-00000000000a', 'peer', 'active', 'Ana (member)', '19991202100', '1980-01-01', 'C5–C8', 'CA', false)
on conflict (id) do nothing;

-- A repeating event's series hangs off a feed; any will do.
insert into public.event_series (id, feed_id, series_key, title)
select '12021202-0000-0000-0000-0000000000ff', f.id, 'probe weekly 1202', 'Probe weekly'
  from public.data_feeds f limit 1;

insert into public.events (id, title, host_name, start_time, end_time, event_format, location, city, timezone, series_id, audience) values
  ('12021202-0000-0000-0000-000000000001', 'Probe meetup', 'Probe host',
   date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles' + interval '7 days 18 hours',
   date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles' + interval '7 days 20 hours',
   'in_person', '1 Main St', 'Oakland', 'America/Los_Angeles', null, 'public'),
  ('12021202-0000-0000-0000-000000000002', 'Probe weekly', 'Probe host',
   now() + interval '3 days', now() + interval '3 days 2 hours', 'in_person', '2 Main St', 'Oakland', 'America/Los_Angeles',
   '12021202-0000-0000-0000-0000000000ff', 'public'),
  ('12021202-0000-0000-0000-000000000003', 'Probe weekly', 'Probe host',
   now() + interval '10 days', now() + interval '10 days 2 hours', 'in_person', '2 Main St', 'Oakland', 'America/Los_Angeles',
   '12021202-0000-0000-0000-0000000000ff', 'public'),
  ('12021202-0000-0000-0000-000000000004', 'Probe invite only', 'Probe host',
   now() + interval '5 days', null, 'in_person', '3 Main St', 'Oakland', 'America/Los_Angeles', null, 'people'),
  ('12021202-0000-0000-0000-000000000005', 'Probe to delete', 'Probe host',
   now() + interval '6 days', null, 'in_person', '4 Main St', 'Oakland', 'America/Los_Angeles', null, 'public');

insert into public.event_rsvps (event_id, member_id, status) values
  ('12021202-0000-0000-0000-000000000001', 'aaaaaaaa-1202-0000-0000-00000000000a', 'going');

insert into public.event_registrations (event_id, name, email, status, member_id) values
  ('12021202-0000-0000-0000-000000000001', 'Gina Going',      'gina@example.test',        'going',      null),
  ('12021202-0000-0000-0000-000000000001', 'Ian Interested',  'ian@example.test',         'interested', null),
  -- A member's own answer, and a guest at a member's address who answered in the app.
  ('12021202-0000-0000-0000-000000000001', 'Ana (member)',    'ana.other@example.test',   'going',      'aaaaaaaa-1202-0000-0000-00000000000a'),
  ('12021202-0000-0000-0000-000000000001', 'Ana as a guest',  'ANA.member@example.test',  'going',      null),
  ('12021202-0000-0000-0000-000000000002', 'Gina Going',      'gina@example.test',        'going',      null),
  ('12021202-0000-0000-0000-000000000003', 'Gina Going',      'gina@example.test',        'going',      null),
  ('12021202-0000-0000-0000-000000000004', 'Gina Going',      'gina@example.test',        'going',      null),
  ('12021202-0000-0000-0000-000000000005', 'Gina Going',      'gina@example.test',        'going',      null),
  ('12021202-0000-0000-0000-000000000005', 'Ian Interested',  'ian@example.test',         'interested', null);
-- Made yesterday: one made in the same transaction as a deletion is taken as
-- the answer moved, not cancelled.
update public.event_registrations set created_at = now() - interval '1 day'
 where event_id::text like '12021202-%';

create temp view queued as
  select q.email::text, q.title, q.detail, q.cancelled, q.dates, q.place, q.url is not null as has_url,
         q.sent_at is not null as sent
    from private.event_change_emails q
   where q.event_id::text like '12021202-%'
   order by q.title, q.email;

\echo ''
\echo '== 1. its words changed: nobody (expect 0 rows) =='
update public.events set description = 'New words' where id = '12021202-0000-0000-0000-000000000001';
select * from queued;

\echo ''
\echo '== 2. an hour later: Gina and Ian, time; not the member nor the guest at her address (expect gina time, ian time) =='
update public.events set start_time = start_time + interval '1 hour', end_time = end_time + interval '1 hour'
 where id = '12021202-0000-0000-0000-000000000001';
select * from queued;

\echo ''
\echo '== 3. a video link and a new place: merged into the same email; Ian has no link (expect gina time,place,link; ian time,place; place 5 Oak Ave) =='
update public.events set meeting_url = 'https://meet.example/x', location = '5 Oak Ave' where id = '12021202-0000-0000-0000-000000000001';
select * from queued;

\echo ''
\echo '== 4. both dates of a series moved a day: one email, 2 dates (expect gina Probe weekly date, 2) =='
update public.events set start_time = start_time + interval '1 day', end_time = end_time + interval '1 day'
 where series_id = '12021202-0000-0000-0000-0000000000ff';
select * from queued where title = 'Probe weekly';

\echo ''
\echo '== 5. an invite-only event moved: told without a link (expect gina place, has_url false) =='
update public.events set location = '6 Elm St' where id = '12021202-0000-0000-0000-000000000004';
select * from queued where title = 'Probe invite only';

\echo ''
\echo '== 6. deleted before it happened: Gina, cancelled; not Ian (expect gina cancelled true) =='
delete from public.events where id = '12021202-0000-0000-0000-000000000005';
select * from queued where title = 'Probe to delete';

\echo ''
\echo '== 7. none is due yet (expect 0 rows) =='
select * from public.event_change_emails(
  (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'), '{}');

\echo ''
\echo '== 8. the meetup cancelled: Gina''s email turns into a cancellation; Ian''s change is kept (expect gina cancelled true) =='
update public.events set cancelled_at = now() where id = '12021202-0000-0000-0000-000000000001';
select * from queued where title = 'Probe meetup';

\echo ''
\echo '== 9. ten minutes on: sent once, Ian''s change to a cancelled date dropped (expect gina meetup cancelled, gina weekly, gina invite only, gina deleted; then 0 rows; then all sent) =='
update private.event_change_emails set created_at = now() - interval '11 minutes' where event_id::text like '12021202-%';
select email, title, starts is not null as has_when, place, url, detail, cancelled, dates
  from public.event_change_emails(
  (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'), '{}')
 where title like 'Probe%' order by title;
select count(*) from public.event_change_emails(
  (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'), '{}');
select * from queued;

\echo ''
\echo '== 10. the wrong secret is refused (expect ERROR Not the notification trigger) =='
select * from public.event_change_emails('wrong', '{}');

rollback;
