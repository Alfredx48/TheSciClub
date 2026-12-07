-- ============================================================================
-- Asking to join an event, taken out (20261206210000)
-- ============================================================================
-- An invite-only or group event is its guests' alone again: not in events,
-- visible_events, the map or the lists near you, and its tags and series stay
-- hidden. open_to_asks cannot be turned on, and saving who sees it ignores the
-- switch an older app sends. Ask to join refuses; an organizer's list of asks
-- is empty.
--
--   docker exec -i supabase_db_thesciclub psql -U postgres -d postgres \
--     < supabase/tests/asking-to-join-taken-out.sql
--
-- Rolls back. Do not point it at the hosted project.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

insert into public.members (id, type, status, display_name, phone, birth_date, level_range, city, state, is_admin) values
  ('aaaaaaaa-1206-0000-0000-0000000000a1', 'peer', 'active', 'Oz (org admin)', '19991206200', '1980-01-01', 'C5–C8', 'Redwood City', 'CA', false),
  ('bbbbbbbb-1206-0000-0000-0000000000b1', 'peer', 'active', 'Mia (outside)',  '19991206201', '1981-01-01', 'C5–C8', 'Redwood City', 'CA', false),
  ('bbbbbbbb-1206-0000-0000-0000000000b2', 'peer', 'active', 'Ned (invited)',  '19991206202', '1982-01-01', 'C5–C8', 'Redwood City', 'CA', false);

insert into public.organizations (id, short_code, name, city) values
  ('dddddddd-1206-0000-0000-0000000000d1', 'PRTO', 'Probe Taken Out', 'Redwood City');
insert into public.organization_representatives (organization_id, member_id) values
  ('dddddddd-1206-0000-0000-0000000000d1', 'aaaaaaaa-1206-0000-0000-0000000000a1');

insert into public.chat_threads (id, kind, name) values
  ('ffffffff-1206-0000-0000-0000000000f1', 'group', 'Probe paddlers');
insert into public.chat_thread_members (thread_id, member_id) values
  ('ffffffff-1206-0000-0000-0000000000f1', 'aaaaaaaa-1206-0000-0000-0000000000a1');

insert into public.event_series (id, series_key, title, repeat_unit, repeat_every, template, first_start) values
  ('eeeeeeee-1206-0000-0000-0000000000e0', 'probe-taken-out', 'Probe class', 'week', 1, '{}', now() + interval '3 days');

insert into public.events (id, title, organization_id, start_time, end_time, event_format, location, city, state, timezone, audience, series_id, added_by, meeting_url) values
  ('eeeeeeee-1206-0000-0000-000000000001', 'Probe class', 'dddddddd-1206-0000-0000-0000000000d1',
   now() + interval '3 days', now() + interval '3 days 1 hour', 'in_person', 'Dock', 'Redwood City', 'CA', 'America/Los_Angeles', 'people',
   'eeeeeeee-1206-0000-0000-0000000000e0', 'aaaaaaaa-1206-0000-0000-0000000000a1', null),
  ('eeeeeeee-1206-0000-0000-000000000002', 'Probe paddle', 'dddddddd-1206-0000-0000-0000000000d1',
   now() + interval '4 days', null, 'online', '', null, null, 'America/Los_Angeles', 'groups',
   null, 'aaaaaaaa-1206-0000-0000-0000000000a1', 'https://example.org/meet');
insert into public.event_invitees (event_id, member_id, invited_by) values
  ('eeeeeeee-1206-0000-0000-000000000001', 'bbbbbbbb-1206-0000-0000-0000000000b2', 'aaaaaaaa-1206-0000-0000-0000000000a1');
insert into public.event_audience_groups (event_id, thread_id) values
  ('eeeeeeee-1206-0000-0000-000000000002', 'ffffffff-1206-0000-0000-0000000000f1');
insert into public.event_tags (event_id, tag_id, source)
select 'eeeeeeee-1206-0000-0000-000000000001', t.id, 'human' from public.tags t order by t.slug limit 1;

\echo ''
\echo '== 0. open_to_asks cannot be turned on, even by hand (expect ERROR: violates check constraint "events_never_open_to_asks") =='
savepoint s0;
update public.events set open_to_asks = true where id = 'eeeeeeee-1206-0000-0000-000000000001';
rollback to savepoint s0;

set local role authenticated;

\echo ''
\echo '== 1. Mia, outside both: nothing in events, visible_events, tags or series (expect 0 | 0 | 0 | 0) =='
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-1206-0000-0000-0000000000b1","role":"authenticated"}', true) is not null as ok;
select (select count(*) from public.events where id::text like 'eeeeeeee-1206-%') as events,
       (select count(*) from public.visible_events() where id::text like 'eeeeeeee-1206-%') as visible,
       (select count(*) from public.event_tags where event_id::text like 'eeeeeeee-1206-%') as tags,
       (select count(*) from public.event_series where id = 'eeeeeeee-1206-0000-0000-0000000000e0') as series;

\echo ''
\echo '== 2. ...nor on the map or in the lists near her (expect f | f) =='
select 'eeeeeeee-1206-0000-0000-000000000001'::uuid = any (public.events_within_miles_of(100, 37.48, -122.23, 'CA')) as near_her,
       'eeeeeeee-1206-0000-0000-000000000002'::uuid = any (public.events_within_miles_of(100, 37.48, -122.23, 'CA')) as online;

\echo ''
\echo '== 3. Ask to join refuses; her ask reads as none (expect ERROR: Asking to join an event is no longer offered, then null) =='
savepoint s3;
select public.ask_to_join_event('eeeeeeee-1206-0000-0000-000000000001');
rollback to savepoint s3;
select public.my_event_join_request('eeeeeeee-1206-0000-0000-000000000001') is null as none;

\echo ''
\echo '== 4. Ned, invited, sees the class, its tags and series; not the group paddle (expect 1 | 1 | 1 | 1 | 0) =='
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-1206-0000-0000-0000000000b2","role":"authenticated"}', true) is not null as ok;
select (select count(*) from public.events where id = 'eeeeeeee-1206-0000-0000-000000000001') as events,
       (select count(*) from public.visible_events() where id = 'eeeeeeee-1206-0000-0000-000000000001') as visible,
       (select count(*) from public.event_tags where event_id = 'eeeeeeee-1206-0000-0000-000000000001') as tags,
       (select count(*) from public.event_series where id = 'eeeeeeee-1206-0000-0000-0000000000e0') as series,
       (select count(*) from public.events where id = 'eeeeeeee-1206-0000-0000-000000000002') as paddle;

\echo ''
\echo '== 5. Oz saves Invite only with nobody, as an older app with the switch on (expect ERROR: Choose at least one person) =='
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1206-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;
savepoint s5;
select public.set_event_visibility('eeeeeeee-1206-0000-0000-000000000001', 'people', '{}', '{}', '{}', true);
rollback to savepoint s5;

\echo ''
\echo '== 6. ...and with Ned and the switch on: saved, the switch still off; the asks list is empty (expect 0, f, 0) =='
select public.set_event_visibility('eeeeeeee-1206-0000-0000-000000000001', 'people', '{}', '{}',
  '{bbbbbbbb-1206-0000-0000-0000000000b2}', true);
select bool_or(open_to_asks) as any_open from public.events where series_id = 'eeeeeeee-1206-0000-0000-0000000000e0';
select count(*) as asks from public.event_join_requests_for('eeeeeeee-1206-0000-0000-000000000001');

rollback;
