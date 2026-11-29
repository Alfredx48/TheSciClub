-- ============================================================================
-- Multi-day events, by hand and repeating (20261128210000)
-- ============================================================================
-- A weekend repeats on the wall clock, across a clock change; one as long as
-- the gap between its dates cannot repeat that often; all day reaches the
-- dates of a series and those still to be made, and only an organizer sets it.
--
--   psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -f supabase/tests/multi-day-events.sql
--
-- Rolls back.
-- ============================================================================

\set ON_ERROR_STOP off
\pset pager off

begin;

insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, is_admin) values
  ('aaaaaaaa-1129-0000-0000-0000000000a1', 'peer', 'active', 'Oz (org admin)', '19991129200', '1980-01-01', 'C5–C8', 'CA', false),
  ('cccccccc-1129-0000-0000-0000000000c1', 'peer', 'active', 'Ed (nobody)',    '19991129201', '1983-01-01', 'C5–C8', 'CA', false);
insert into public.organizations (id, short_code, name, city) values
  ('dddddddd-1129-0000-0000-0000000000d1', 'PRMD', 'Probe Camps', 'Redwood City');
insert into public.organization_representatives (organization_id, member_id) values
  ('dddddddd-1129-0000-0000-0000000000d1', 'aaaaaaaa-1129-0000-0000-0000000000a1');

-- A weekend, Friday 9 am to Sunday 5 pm, weekly from October 9, 2026: the
-- one from October 30 ends on November 1, the day the clocks went back.
insert into public.event_series (id, series_key, title, repeat_unit, repeat_every, template, first_start, duration, next_index, made, added_by)
values ('eeeeeeee-1129-0000-0000-0000000000e0', 'hand:probe-weekend', 'Probe weekend', 'week', 1,
        jsonb_build_object('title', 'Probe weekend', 'organization_id', 'dddddddd-1129-0000-0000-0000000000d1',
                           'event_format', 'in_person', 'location', 'Camp', 'city', 'Redwood City'),
        '2026-10-09 09:00 America/Los_Angeles',
        private.wall_length('2026-10-09 09:00 America/Los_Angeles', '2026-10-11 17:00 America/Los_Angeles'),
        0, 0, 'aaaaaaaa-1129-0000-0000-0000000000a1');

\echo ''
\echo '== 1. its length is the wall clock''s (expect 2 days 08:00:00) =='
select duration from public.event_series where id = 'eeeeeeee-1129-0000-0000-0000000000e0';

\echo ''
\echo '== 2. every weekend ends Sunday at 5 pm, across the clock change too (expect 2026-10-30 | 2026-11-01 17:00:00) =='
select public.extend_event_series('eeeeeeee-1129-0000-0000-0000000000e0') > 0 as made;
select (start_time at time zone 'America/Los_Angeles')::date as starts,
       end_time at time zone 'America/Los_Angeles' as ends
  from public.events
 where series_id = 'eeeeeeee-1129-0000-0000-0000000000e0'
   and (start_time at time zone 'America/Los_Angeles')::date = '2026-10-30';

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1129-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;

\echo ''
\echo '== 3. three days cannot repeat daily (expect ERROR: It lasts as long as the time between its dates) =='
savepoint s3;
select public.save_event_series(
  'dddddddd-1129-0000-0000-0000000000d1', null, 'Probe camp', '',
  date_trunc('day', now()) + interval '10 days 9 hours', date_trunc('day', now()) + interval '12 days 17 hours',
  'in_person', 'Camp', 'Redwood City', '', '', 'day', 2, null, 3, 'CA');
rollback to savepoint s3;

\echo ''
\echo '== 4. ...but monthly it can, and each date lasts its 2 days 8 hours (expect t, then 2 days 08:00:00) =='
select public.save_event_series(
  'dddddddd-1129-0000-0000-0000000000d1', null, 'Probe camp', '',
  date_trunc('day', now()) + interval '10 days 9 hours', date_trunc('day', now()) + interval '12 days 17 hours',
  'in_person', 'Camp', 'Redwood City', '', '', 'month', 1, null, 3, 'CA') is not null as saved;
reset role;
select distinct private.wall_length(start_time, end_time) from public.events where title = 'Probe camp';

\echo ''
\echo '== 5. making a long one-off repeat weekly is refused too (expect ERROR: It lasts as long) =='
insert into public.events (id, title, organization_id, start_time, end_time, event_format, location, city, timezone, added_by)
values ('eeeeeeee-1129-0000-0000-000000000009', 'Probe retreat', 'dddddddd-1129-0000-0000-0000000000d1',
        date_trunc('day', now()) + interval '20 days', date_trunc('day', now()) + interval '28 days',
        'in_person', 'Lodge', 'Redwood City', 'America/Los_Angeles', 'aaaaaaaa-1129-0000-0000-0000000000a1');
set local role authenticated;
savepoint s5;
select public.make_event_repeat('eeeeeeee-1129-0000-0000-000000000009', 'week', 1, null, 3);
rollback to savepoint s5;

\echo ''
\echo '== 6. Ed cannot make the camp all day (expect ERROR: You cannot change this event.) =='
select set_config('request.jwt.claims', '{"sub":"cccccccc-1129-0000-0000-0000000000c1","role":"authenticated"}', true) is not null as ok;
savepoint s6;
select public.set_event_all_day((select id from public.events where title = 'Probe camp' order by start_time limit 1), true);
rollback to savepoint s6;

\echo ''
\echo '== 7. Oz makes it all day: every date, and the ones still to be made (expect 3 | 3, then t) =='
select set_config('request.jwt.claims', '{"sub":"aaaaaaaa-1129-0000-0000-0000000000a1","role":"authenticated"}', true) is not null as ok;
select public.set_event_all_day((select id from public.events where title = 'Probe camp' order by start_time limit 1), true);
reset role;
select count(*) as dates, count(*) filter (where all_day) as all_day from public.events where title = 'Probe camp';
select (template ->> 'all_day')::boolean as template_all_day
  from public.event_series s join public.events e on e.series_id = s.id
 where e.title = 'Probe camp' limit 1;

\echo ''
\echo '== 8. a calendar''s event is not the form''s to change (expect ERROR: You cannot change this event.) =='
insert into public.data_feeds (id, name, feed_url, feed_type)
values ('ffffffff-1129-0000-0000-0000000000f1', 'Probe calendar', 'https://example.org/probe.ics', 'ics-events');
update public.events set feed_id = 'ffffffff-1129-0000-0000-0000000000f1', external_id = 'probe-retreat' where id = 'eeeeeeee-1129-0000-0000-000000000009';
set local role authenticated;
savepoint s8;
select public.set_event_all_day('eeeeeeee-1129-0000-0000-000000000009', true);
rollback to savepoint s8;

rollback;
