-- ============================================================================
-- Others can ask to join an invite-only or group event (20261128200000)
-- ============================================================================
-- With the switch on, a member outside sees the event but cannot answer it or
-- see who is going; a blocked one does not see it; signed out, nobody does.
-- A group event can be asked; Approve invites to the event, not the chat, and
-- saving who sees it keeps them. Off, it is private again. An older app's
-- save leaves the switch; a new date in the series takes it.
--
--   psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/others-can-ask-to-join.sql
--
-- Rolls back.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, is_admin) values
  ('aaaaaaaa-1128-0000-0000-0000000000a1', 'peer', 'active', 'Oz (org admin)',      '19991128200', '1980-01-01', 'C5–C8', 'CA', false),
  ('bbbbbbbb-1128-0000-0000-0000000000b1', 'peer', 'active', 'Mia (asks)',          '19991128201', '1981-01-01', 'C5–C8', 'CA', false),
  ('bbbbbbbb-1128-0000-0000-0000000000b2', 'peer', 'active', 'Ned (invited)',       '19991128202', '1982-01-01', 'C5–C8', 'CA', false),
  ('cccccccc-1128-0000-0000-0000000000c1', 'peer', 'active', 'Ed (Oz blocked him)', '19991128203', '1983-01-01', 'C5–C8', 'CA', false);

insert into public.organizations (id, short_code, name, city) values
  ('dddddddd-1128-0000-0000-0000000000d1', 'PRAS', 'Probe Rowing', 'Redwood City');
insert into public.organization_representatives (organization_id, member_id) values
  ('dddddddd-1128-0000-0000-0000000000d1', 'aaaaaaaa-1128-0000-0000-0000000000a1');
insert into public.member_blocks (blocker_id, blocked_id) values
  ('aaaaaaaa-1128-0000-0000-0000000000a1', 'cccccccc-1128-0000-0000-0000000000c1');

insert into public.chat_threads (id, kind, name) values
  ('ffffffff-1128-0000-0000-0000000000f1', 'group', 'Probe rowers');
insert into public.chat_thread_members (thread_id, member_id) values
  ('ffffffff-1128-0000-0000-0000000000f1', 'aaaaaaaa-1128-0000-0000-0000000000a1');

insert into public.event_series (id, series_key, title, repeat_unit, repeat_every, template, first_start) values
  ('eeeeeeee-1128-0000-0000-0000000000e0', 'probe-open-asks', 'Probe rowing class', 'week', 1, '{}', now() + interval '3 days'),
  ('eeeeeeee-1128-0000-0000-0000000000e9', 'probe-open-asks-g', 'Probe group paddle', 'week', 1, '{}', now() + interval '4 days');

insert into public.events (id, title, organization_id, start_time, end_time, event_format, location, city, timezone, audience, series_id, added_by) values
  ('eeeeeeee-1128-0000-0000-000000000001', 'Probe rowing class', 'dddddddd-1128-0000-0000-0000000000d1',
   now() + interval '3 days', now() + interval '3 days 1 hour', 'in_person', 'Dock', 'Redwood City', 'America/Los_Angeles', 'club',
   'eeeeeeee-1128-0000-0000-0000000000e0', 'aaaaaaaa-1128-0000-0000-0000000000a1'),
  ('eeeeeeee-1128-0000-0000-000000000002', 'Probe rowing class', 'dddddddd-1128-0000-0000-0000000000d1',
   now() + interval '10 days', now() + interval '10 days 1 hour', 'in_person', 'Dock', 'Redwood City', 'America/Los_Angeles', 'club',
   'eeeeeeee-1128-0000-0000-0000000000e0', 'aaaaaaaa-1128-0000-0000-0000000000a1'),
  ('eeeeeeee-1128-0000-0000-000000000003', 'Probe group paddle', 'dddddddd-1128-0000-0000-0000000000d1',
   now() + interval '4 days', null, 'in_person', 'Lake', 'Redwood City', 'America/Los_Angeles', 'club',
   'eeeeeeee-1128-0000-0000-0000000000e9', 'aaaaaaaa-1128-0000-0000-0000000000a1'),
  ('eeeeeeee-1128-0000-0000-000000000004', 'Probe group paddle', 'dddddddd-1128-0000-0000-0000000000d1',
   now() + interval '11 days', null, 'in_person', 'Lake', 'Redwood City', 'America/Los_Angeles', 'club',
   'eeeeeeee-1128-0000-0000-0000000000e9', 'aaaaaaaa-1128-0000-0000-0000000000a1');

create temp view seen as
  select e.id::text as event, e.audience, e.open_to_asks from public.events e
   where e.id::text like 'eeeeeeee-1128-%' order by e.start_time;
grant select on seen to authenticated, anon;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1128-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;

\echo ''
\echo '== 1. Invite only with nobody invited: refused while closed, saved open (expect ERROR: Choose at least one person, then 0) =='
savepoint s1;
select public.set_event_visibility('eeeeeeee-1128-0000-0000-000000000001', 'people', '{}', '{}', '{}');
rollback to savepoint s1;
select public.set_event_visibility('eeeeeeee-1128-0000-0000-000000000001', 'people', '{}', '{}', '{}', true);

\echo ''
\echo '== 2. Mia sees both dates of the class, only to ask: no answer, no guest (expect 2 rows people t; t | f) =='
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-1128-0000-0000-0000000000b1","role":"authenticated"}', true) is not null as ok;
select * from seen where event like '%00000000000_' and event <= 'eeeeeeee-1128-0000-0000-000000000002';
select e.open_to_asks as open, public.can_see_event(e.id) as guest
  from public.events e where e.id = 'eeeeeeee-1128-0000-0000-000000000001';

\echo ''
\echo '== 3. ...and cannot say Going (expect ERROR: new row violates row-level security) =='
savepoint s3;
insert into public.event_rsvps (event_id, member_id, status)
values ('eeeeeeee-1128-0000-0000-000000000001', 'bbbbbbbb-1128-0000-0000-0000000000b1', 'going');
rollback to savepoint s3;

\echo ''
\echo '== 4. Ed, whom its organizer blocked, does not see it (expect 0) =='
select set_config('request.jwt.claims', '{"sub":"cccccccc-1128-0000-0000-0000000000c1","role":"authenticated"}', true) is not null as ok;
select count(*) from public.events where id = 'eeeeeeee-1128-0000-0000-000000000001';

\echo ''
\echo '== 5. signed out, nobody sees it (expect 0) =='
reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true) is not null as ok;
select count(*) from public.events where id = 'eeeeeeee-1128-0000-0000-000000000001';
reset role;
set local role authenticated;

\echo ''
\echo '== 6. a group event, closed: Mia does not see it and cannot ask (expect 0, then ERROR: You can ask to join only) =='
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1128-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;
select public.set_event_visibility('eeeeeeee-1128-0000-0000-000000000003', 'groups', '{ffffffff-1128-0000-0000-0000000000f1}', '{}', '{}', false);
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-1128-0000-0000-0000000000b1","role":"authenticated"}', true) is not null as ok;
select count(*) from public.events where id = 'eeeeeeee-1128-0000-0000-000000000003';
savepoint s6;
select public.ask_to_join_event('eeeeeeee-1128-0000-0000-000000000003');
rollback to savepoint s6;

\echo ''
\echo '== 7. opened: Mia sees it, asks, Oz approves; she is a guest of both dates, not in the chat (expect 1, asked, t | t, 0) =='
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1128-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;
select public.set_event_visibility('eeeeeeee-1128-0000-0000-000000000003', 'groups', '{ffffffff-1128-0000-0000-0000000000f1}', '{}', '{}', true);
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-1128-0000-0000-0000000000b1","role":"authenticated"}', true) is not null as ok;
select count(*) from public.events where id = 'eeeeeeee-1128-0000-0000-000000000003';
select public.ask_to_join_event('eeeeeeee-1128-0000-0000-000000000003');
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1128-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;
select public.answer_event_join_request('eeeeeeee-1128-0000-0000-000000000003', 'bbbbbbbb-1128-0000-0000-0000000000b1', true);
reset role;
select private.member_sees_event('bbbbbbbb-1128-0000-0000-0000000000b1', 'eeeeeeee-1128-0000-0000-000000000003') as this_date,
       private.member_sees_event('bbbbbbbb-1128-0000-0000-0000000000b1', 'eeeeeeee-1128-0000-0000-000000000004') as next_date;
select count(*) as in_chat from public.chat_thread_members
 where thread_id = 'ffffffff-1128-0000-0000-0000000000f1' and member_id = 'bbbbbbbb-1128-0000-0000-0000000000b1';

\echo ''
\echo '== 8. saving the group event again, as an older app does: Mia stays in, the switch stays on (expect t | t) =='
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1128-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;
select public.set_event_visibility(p_event => 'eeeeeeee-1128-0000-0000-000000000003', p_audience => 'groups',
       p_groups => '{ffffffff-1128-0000-0000-0000000000f1}', p_organizations => '{}', p_people => '{}');
reset role;
select private.member_sees_event('bbbbbbbb-1128-0000-0000-0000000000b1', 'eeeeeeee-1128-0000-0000-000000000003') as sees,
       (select open_to_asks from public.events where id = 'eeeeeeee-1128-0000-0000-000000000003') as open;

\echo ''
\echo '== 9. a new date of the class takes the switch (expect people | t) =='
insert into public.events (id, title, organization_id, start_time, event_format, location, city, timezone, series_id, added_by)
values ('eeeeeeee-1128-0000-0000-000000000005', 'Probe rowing class', 'dddddddd-1128-0000-0000-0000000000d1',
        now() + interval '17 days', 'in_person', 'Dock', 'Redwood City', 'America/Los_Angeles',
        'eeeeeeee-1128-0000-0000-0000000000e0', 'aaaaaaaa-1128-0000-0000-0000000000a1');
select audience, open_to_asks from public.events where id = 'eeeeeeee-1128-0000-0000-000000000005';

\echo ''
\echo '== 10. switched off, with Ned invited: Mia no longer sees the class; Ned does (expect 0, then 1) =='
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1128-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;
select public.set_event_visibility('eeeeeeee-1128-0000-0000-000000000001', 'people', '{}', '{}',
       '{bbbbbbbb-1128-0000-0000-0000000000b2}', false);
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-1128-0000-0000-0000000000b1","role":"authenticated"}', true) is not null as ok;
select count(*) from public.events where id = 'eeeeeeee-1128-0000-0000-000000000001';
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-1128-0000-0000-0000000000b2","role":"authenticated"}', true) is not null as ok;
select count(*) from public.events where id = 'eeeeeeee-1128-0000-0000-000000000001';

\echo ''
\echo '== 11. the switch is only for Invite only and groups: saved for the club, it is off (expect club | f) =='
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1128-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;
select public.set_event_visibility('eeeeeeee-1128-0000-0000-000000000001', 'club', '{}', '{}', '{}', true);
reset role;
select audience, open_to_asks from public.events where id = 'eeeeeeee-1128-0000-0000-000000000001';

rollback;
