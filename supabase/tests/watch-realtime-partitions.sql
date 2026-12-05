-- ============================================================================
-- Regression probe: watch-the-app realtime.messages partition check (20261204232000)
-- ============================================================================
-- Verifies that:
--   1. missing_realtime_message_partitions(now()) returns null when today's
--      and tomorrow's (UTC) realtime.messages partitions are attached.
--   2. missing_realtime_message_partitions() reports missing partition names
--      for dates without partitions.
--   3. check_realtime_partitions() opens one 'realtime_partitions' alert (and
--      surfaces it in current_admin_incidents()), avoids duplicates on repeat
--      checks, and closes the alert once partitions are present again.
--   4. Neither private helper is executable by anon or authenticated.
--   5. Undo script (supabase/undo/20261204232000.sql) applies cleanly.
--
-- Run from repository root against local Supabase ONLY:
--   docker run --rm -i --network host -v "$PWD:/work:ro" -w /work -e PGPASSWORD=postgres \
--     postgres:17-alpine psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 -f supabase/tests/watch-realtime-partitions.sql
-- ============================================================================

\set ON_ERROR_STOP on
\pset pager off

begin;

create function pg_temp.check_true(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is true then
    raise notice 'PASS: %', label;
  else
    raise exception 'FAIL: %', label;
  end if;
end;
$$;

do $$
declare
  missing_now text[];
  missing_future text[];
  alert_cnt integer;
begin
  missing_now := private.missing_realtime_message_partitions(now());
  perform pg_temp.check_true(
    missing_now is null,
    'today and tomorrow (UTC) realtime.messages partitions exist locally'
  );

  missing_future := private.missing_realtime_message_partitions('2099-01-01 12:00:00+00'::timestamptz);
  perform pg_temp.check_true(
    missing_future = array['messages_2099_01_01', 'messages_2099_01_02'],
    'missing_realtime_message_partitions reports both missing UTC day partitions'
  );

  -- Healthy run opens 0 alerts.
  perform private.check_realtime_partitions(now());
  perform pg_temp.check_true(
    not exists (select 1 from private.admin_alerts where kind = 'realtime_partitions'),
    'healthy check opens 0 realtime_partitions alerts'
  );

  -- Missing partitions open 1 alert and surface in current_admin_incidents().
  perform private.check_realtime_partitions('2099-01-01 12:00:00+00'::timestamptz);
  select count(*) into alert_cnt
    from private.admin_alerts
   where kind = 'realtime_partitions'
     and closed_at is null
     and detail = 'missing realtime.messages_2099_01_01, realtime.messages_2099_01_02';
  perform pg_temp.check_true(
    alert_cnt = 1,
    'missing partitions open 1 realtime_partitions alert with exact detail'
  );
  perform pg_temp.check_true(
    exists (select 1 from private.current_admin_incidents() where kind = 'realtime_partitions'),
    'open realtime_partitions alert appears in current_admin_incidents()'
  );

  -- Repeat check while still missing does not open a second alert.
  perform private.check_realtime_partitions('2099-01-01 12:00:00+00'::timestamptz);
  perform pg_temp.check_true(
    (select count(*) from private.admin_alerts where kind = 'realtime_partitions') = 1,
    'repeat missing check does not create duplicate alerts'
  );

  -- Healthy run closes the alert and clears current_admin_incidents().
  perform private.check_realtime_partitions(now());
  perform pg_temp.check_true(
    exists (
      select 1 from private.admin_alerts
       where kind = 'realtime_partitions' and closed_at is not null
    ),
    'healthy check closes the open realtime_partitions alert'
  );
  perform pg_temp.check_true(
    not exists (select 1 from private.current_admin_incidents() where kind = 'realtime_partitions'),
    'closed realtime_partitions alert leaves current_admin_incidents()'
  );

  -- Execute privileges locked down from anon and authenticated.
  perform pg_temp.check_true(
    not has_function_privilege('anon', 'private.missing_realtime_message_partitions(timestamptz)', 'execute')
    and not has_function_privilege('authenticated', 'private.missing_realtime_message_partitions(timestamptz)', 'execute')
    and not has_function_privilege('anon', 'private.check_realtime_partitions(timestamptz)', 'execute')
    and not has_function_privilege('authenticated', 'private.check_realtime_partitions(timestamptz)', 'execute'),
    'partition check helpers are not executable by anon or authenticated'
  );
end;
$$;

\i supabase/undo/20261204232000.sql

rollback;
