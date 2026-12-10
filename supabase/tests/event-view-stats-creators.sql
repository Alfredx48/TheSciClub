-- ============================================================================
-- Regression probe: event_view_stats for event creators (20261210050000)
-- ============================================================================
-- Verifies that:
--   1. An active non-admin creator of a personal event can read its view stats.
--   2. An unrelated active non-admin member is refused (42501).
--   3. A paused creator is refused (42501).
--   4. An org admin can read their organization's event view stats (and an
--      unrelated member cannot).
--   5. A club admin can read any event's view stats.
--   6. Signed-out (anon) callers cannot execute event_view_stats.
--
--   docker run --rm -i --network host -v "$PWD/supabase:/s:ro" -e PGPASSWORD=postgres \
--     postgres:17-alpine psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f /s/tests/event-view-stats-creators.sql
--
-- Every check prints PASS or stops the script with FAIL. Rolls back.
-- ============================================================================

\set ON_ERROR_STOP on
\pset pager off

begin;

insert into public.members (id, type, status, is_admin, display_name, phone, birth_date, level_range, state) values
  ('aaaaaaaa-1204-2200-0000-00000000000a', 'peer', 'active',    false, 'Ana Creator', '19991204221', '1980-01-01', 'T1–T6', 'CA'),
  ('bbbbbbbb-1204-2200-0000-00000000000b', 'peer', 'active',    false, 'Bo Viewer',   '19991204222', '1981-01-01', 'T1–T6', 'CA'),
  ('cccccccc-1204-2200-0000-00000000000c', 'peer', 'active',    false, 'Cy OrgAdmin', '19991204223', '1982-01-01', 'T1–T6', 'CA'),
  ('dddddddd-1204-2200-0000-00000000000d', 'peer', 'suspended', false, 'Dee Paused',  '19991204224', '1983-01-01', 'T1–T6', 'CA'),
  ('99999999-1204-2200-0000-000000000009', 'peer', 'active',    true,  'Al Admin',    '19991204225', '1979-01-01', 'T1–T6', 'CA');

insert into public.organizations (id, short_code, name, state) values
  ('12042200-0000-0000-0001-000000000001', 'PRB', 'Probe Org 2200', 'CA');

insert into public.organization_representatives (organization_id, member_id) values
  ('12042200-0000-0000-0001-000000000001', 'cccccccc-1204-2200-0000-00000000000c');

insert into public.events (id, title, description, description_html, start_time, location, host_name, audience, added_by, organization_id) values
  ('12042200-0000-0000-0002-000000000001', 'Ana Personal Event', 'Personal', '<p>Personal</p>', now() + interval '2 days', 'Park', 'Ana', 'club', 'aaaaaaaa-1204-2200-0000-00000000000a', null),
  ('12042200-0000-0000-0002-000000000002', 'Dee Paused Event',   'Paused',   '<p>Paused</p>',   now() + interval '3 days', 'Hall', 'Dee', 'club', 'dddddddd-1204-2200-0000-00000000000d', null),
  ('12042200-0000-0000-0002-000000000003', 'Org Event',          'Org',      '<p>Org</p>',      now() + interval '4 days', 'Gym',  'Org', 'club', 'cccccccc-1204-2200-0000-00000000000c', '12042200-0000-0000-0001-000000000001');

insert into public.event_member_views (event_id, member_id, opens) values
  ('12042200-0000-0000-0002-000000000001', 'bbbbbbbb-1204-2200-0000-00000000000b', 3),
  ('12042200-0000-0000-0002-000000000003', 'bbbbbbbb-1204-2200-0000-00000000000b', 2);

insert into public.event_public_opens (event_id, opens, rsvp_clicks, interested_clicks) values
  ('12042200-0000-0000-0002-000000000001', 5, 2, 1),
  ('12042200-0000-0000-0002-000000000003', 4, 1, 0);

create function pg_temp.check_true(ok boolean, label text) returns void language plpgsql as $$
begin if ok is distinct from true then raise exception 'FAIL: %', label; end if; raise notice 'PASS: %', label; end $$;

create function pg_temp.as_member(member uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', member, 'role', 'authenticated')::text, true);
$$;

create function pg_temp.stats_refused(p_event uuid) returns boolean language plpgsql as $$
begin
  perform * from public.event_view_stats(p_event);
  return false;
exception when sqlstate '42501' then
  return true;
end $$;

grant execute on function pg_temp.check_true(boolean, text) to authenticated, anon;
grant execute on function pg_temp.as_member(uuid) to authenticated;
grant execute on function pg_temp.stats_refused(uuid) to authenticated;

set local role authenticated;

\echo '== 1. active creator of a personal event reads its view stats =='
select pg_temp.as_member('aaaaaaaa-1204-2200-0000-00000000000a');
select pg_temp.check_true((
  select members = 1 and member_opens = 3 and public_opens = 5 and rsvp_clicks = 2 and interested_clicks = 1
    from public.event_view_stats('12042200-0000-0000-0002-000000000001')
), 'creator sees view stats on own personal event');

\echo '== 2. unrelated non-admin member is refused with 42501 =='
select pg_temp.as_member('bbbbbbbb-1204-2200-0000-00000000000b');
select pg_temp.check_true(
  pg_temp.stats_refused('12042200-0000-0000-0002-000000000001'),
  'unrelated member refused on personal event'
);
select pg_temp.check_true(
  pg_temp.stats_refused('12042200-0000-0000-0002-000000000003'),
  'unrelated member refused on org event'
);

\echo '== 3. paused creator is refused with 42501 =='
select pg_temp.as_member('dddddddd-1204-2200-0000-00000000000d');
select pg_temp.check_true(
  pg_temp.stats_refused('12042200-0000-0000-0002-000000000002'),
  'paused creator refused on own personal event'
);

\echo '== 4. org admin reads org event view stats, refused on others personal event =='
select pg_temp.as_member('cccccccc-1204-2200-0000-00000000000c');
select pg_temp.check_true((
  select members = 1 and member_opens = 2 and public_opens = 4 and rsvp_clicks = 1 and interested_clicks = 0
    from public.event_view_stats('12042200-0000-0000-0002-000000000003')
), 'org admin sees view stats on org event');
select pg_temp.check_true(
  pg_temp.stats_refused('12042200-0000-0000-0002-000000000001'),
  'org admin refused on another member personal event'
);

\echo '== 5. club admin reads every event view stats =='
select pg_temp.as_member('99999999-1204-2200-0000-000000000009');
select pg_temp.check_true((
  select members = 1 and member_opens = 3
    from public.event_view_stats('12042200-0000-0000-0002-000000000001')
), 'club admin sees view stats on personal event');

\echo '== 6. anon has no execute privilege =='
reset role;
select pg_temp.check_true(
  not has_function_privilege('anon', 'public.event_view_stats(uuid)', 'execute'),
  'anon cannot execute event_view_stats'
);

\i supabase/undo/20261210050000.sql

rollback;
