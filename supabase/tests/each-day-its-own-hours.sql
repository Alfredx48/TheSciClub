-- ============================================================================
-- Each day of a multi-day event its own hours (20261128220000)
-- ============================================================================
-- Only an organizer sets them; whoever sees the event reads them, signed out
-- nobody; bad hours are refused; the event runs first start to last end; a
-- series gives every date the same days, those made later too.
--
--   psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/each-day-its-own-hours.sql
--
-- Rolls back.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, is_admin) values
  ('aaaaaaaa-1130-0000-0000-0000000000a1', 'peer', 'active', 'Oz (org admin)', '19991130200', '1980-01-01', 'C5–C8', 'CA', false),
  ('bbbbbbbb-1130-0000-0000-0000000000b1', 'peer', 'active', 'Mia (member)',   '19991130201', '1981-01-01', 'C5–C8', 'CA', false),
  ('cccccccc-1130-0000-0000-0000000000c1', 'peer', 'active', 'Ed (not an organizer)', '19991130202', '1983-01-01', 'C5–C8', 'CA', false);
insert into public.organizations (id, short_code, name, city) values
  ('dddddddd-1130-0000-0000-0000000000d1', 'PRDH', 'Probe Weekends', 'Redwood City');
insert into public.organization_representatives (organization_id, member_id) values
  ('dddddddd-1130-0000-0000-0000000000d1', 'aaaaaaaa-1130-0000-0000-0000000000a1');

insert into public.events (id, title, organization_id, start_time, end_time, event_format, location, city, timezone, audience, added_by) values
  ('eeeeeeee-1130-0000-0000-000000000001', 'Probe camp', 'dddddddd-1130-0000-0000-0000000000d1',
   '2026-12-04 09:00 America/Los_Angeles', '2026-12-06 14:00 America/Los_Angeles',
   'in_person', 'Camp', 'Redwood City', 'America/Los_Angeles', 'club', 'aaaaaaaa-1130-0000-0000-0000000000a1');

create temp view camp_days as
  select d.day, d.starts, d.ends from public.event_days d
   where d.event_id = 'eeeeeeee-1130-0000-0000-000000000001' order by d.day;
grant select on camp_days to authenticated, anon;

set local role authenticated;

\echo ''
\echo '== 1. Ed, not an organizer, cannot set them (expect ERROR: You cannot change this event.) =='
select set_config('request.jwt.claims', '{"sub":"cccccccc-1130-0000-0000-0000000000c1","role":"authenticated"}', true) is not null as ok;
savepoint s1;
select public.set_event_days('eeeeeeee-1130-0000-0000-000000000001',
  '[{"day":"2026-12-04","starts":"09:00","ends":"17:00"},{"day":"2026-12-05","starts":"09:00","ends":"17:00"}]');
rollback to savepoint s1;

\echo ''
\echo '== 2. a day that ends before it starts is refused (expect ERROR: Each day needs its date and its hours) =='
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1130-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;
savepoint s2;
select public.set_event_days('eeeeeeee-1130-0000-0000-000000000001',
  '[{"day":"2026-12-04","starts":"09:00","ends":"17:00"},{"day":"2026-12-05","starts":"15:00","ends":"10:00"}]');
rollback to savepoint s2;

\echo ''
\echo '== 3. Oz sets Fri and Sat 9 to 5, Sun 10 to 2 (expect three days; the event runs Fri 9:00 to Sun 14:00) =='
select public.set_event_days('eeeeeeee-1130-0000-0000-000000000001',
  '[{"day":"2026-12-04","starts":"09:00","ends":"17:00"},{"day":"2026-12-05","starts":"09:00","ends":"17:00"},{"day":"2026-12-06","starts":"10:00","ends":"14:00"}]');
reset role;
select * from camp_days;
select start_time at time zone 'America/Los_Angeles' as starts, end_time at time zone 'America/Los_Angeles' as ends
  from public.events where id = 'eeeeeeee-1130-0000-0000-000000000001';

\echo ''
\echo '== 4. Mia, a member who sees it, reads them (expect 3) =='
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"bbbbbbbb-1130-0000-0000-0000000000b1","role":"authenticated"}', true) is not null as ok;
select count(*) from public.event_days where event_id = 'eeeeeeee-1130-0000-0000-000000000001';

\echo ''
\echo '== 5. signed out, nobody reads them (expect ERROR: permission denied) =='
reset role;
set local role anon;
savepoint s5;
select count(*) from public.event_days;
rollback to savepoint s5;
reset role;

\echo ''
\echo '== 6. a monthly weekend series: every date takes the days, ending Sunday at 2 pm (expect 3 | 9 | 14:00:00) =='
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1130-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;
select public.save_event_series(
  'dddddddd-1130-0000-0000-0000000000d1', null, 'Probe series camp', '',
  '2026-12-04 09:00 America/Los_Angeles', '2026-12-06 14:00 America/Los_Angeles',
  'in_person', 'Camp', 'Redwood City', '', '', 'month', 1, null, 3, 'CA') is not null as saved;
select public.set_event_days((select id from public.events where title = 'Probe series camp' order by start_time limit 1),
  '[{"day":"2026-12-04","starts":"09:00","ends":"17:00"},{"day":"2026-12-05","starts":"09:00","ends":"17:00"},{"day":"2026-12-06","starts":"10:00","ends":"14:00"}]');
reset role;
select count(distinct e.id) as dates, count(d.*) as days,
       min((e.end_time at time zone 'America/Los_Angeles')::time) as ends
  from public.events e left join public.event_days d on d.event_id = e.id
 where e.title = 'Probe series camp';

\echo ''
\echo '== 7. a date made later takes them too (expect 3 | 10:00:00 | 14:00:00) =='
insert into public.event_series (id, series_key, title, repeat_unit, repeat_every, template, first_start, duration, next_index, made, added_by)
values ('eeeeeeee-1130-0000-0000-0000000000e9', 'hand:probe-later', 'Probe later camp', 'week', 2,
        jsonb_build_object('title', 'Probe later camp', 'organization_id', 'dddddddd-1130-0000-0000-0000000000d1',
                           'event_format', 'in_person', 'location', 'Camp', 'city', 'Redwood City',
                           'days', '[{"offset":0,"starts":"09:00","ends":"17:00"},{"offset":1,"starts":"09:00","ends":"17:00"},{"offset":2,"starts":"10:00","ends":"14:00"}]'::jsonb),
        '2026-12-04 09:00 America/Los_Angeles', '2 days 05:00', 0, 0, 'aaaaaaaa-1130-0000-0000-0000000000a1');
select public.extend_event_series('eeeeeeee-1130-0000-0000-0000000000e9') > 0 as made;
select count(*) as days, min(d.starts) filter (where d.day = (e.start_time at time zone 'America/Los_Angeles')::date + 2) as sunday_starts,
       max(d.ends) filter (where d.day = (e.start_time at time zone 'America/Los_Angeles')::date + 2) as sunday_ends
  from public.events e join public.event_days d on d.event_id = e.id
 where e.series_id = 'eeeeeeee-1130-0000-0000-0000000000e9'
 group by e.id order by min(e.start_time) limit 1;

\echo ''
\echo '== 8. back to straight through (expect 0) =='
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1130-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;
select public.set_event_days('eeeeeeee-1130-0000-0000-000000000001', '[]');
reset role;
select count(*) from camp_days;

rollback;
