-- ============================================================================
-- Only an administrator sees who has the club open (20261204170000)
-- ============================================================================
-- A member noting themselves is kept; a paused member is not; a member asking
-- who is online is refused. An administrator sees the members noted in the
-- last two minutes, not one last here ten minutes ago, and a visit that went
-- quiet for over three minutes starts again.
--
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/admins-see-who-is-online.sql
--
-- Rolls back. Do not point it at the hosted project. Prints PASS or stops at FAIL.
-- ============================================================================

\set ON_ERROR_STOP on
\pset pager off

begin;

insert into auth.users (id, email) values
  ('aaaaaaaa-a991-0000-0000-00000000000a', 'probe-here-admin@example.com'),
  ('aaaaaaaa-a991-0000-0000-00000000000b', 'probe-here-now@example.com'),
  ('aaaaaaaa-a991-0000-0000-00000000000c', 'probe-here-gone@example.com'),
  ('aaaaaaaa-a991-0000-0000-00000000000d', 'probe-here-paused@example.com');
insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, city, is_admin)
values
  ('aaaaaaaa-a991-0000-0000-00000000000a', 'peer', 'active', 'Probe admin', '19990009b01', '1980-01-01', 'T1–T6', 'CA', 'Oakland', true),
  ('aaaaaaaa-a991-0000-0000-00000000000b', 'peer', 'active', 'Probe now', '19990009b02', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false),
  ('aaaaaaaa-a991-0000-0000-00000000000c', 'peer', 'active', 'Probe gone', '19990009b03', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false),
  ('aaaaaaaa-a991-0000-0000-00000000000d', 'peer', 'suspended', 'Probe paused', '19990009b04', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false);
-- Last here ten minutes ago, and a visit of an hour before that.
insert into private.member_here (member_id, started_at, seen_at, surface, os) values
  ('aaaaaaaa-a991-0000-0000-00000000000c', now() - interval '70 minutes', now() - interval '10 minutes', 'app', 'Android');

create function pg_temp.as_user(id text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true);
$$;

do $$
declare
  ok boolean;
  refused boolean := false;
  names text;
  started timestamptz;
begin
  -- A member notes themselves; a paused member is answered no.
  perform pg_temp.as_user('aaaaaaaa-a991-0000-0000-00000000000b');
  set local role authenticated;
  if not public.note_here('home_screen', 'iOS') then raise exception 'FAIL: an active member was not noted'; end if;
  begin
    perform * from public.admin_online_now();
  exception when insufficient_privilege then refused := true;
  end;
  if not refused then raise exception 'FAIL: a member read who is online'; end if;
  reset role;

  perform pg_temp.as_user('aaaaaaaa-a991-0000-0000-00000000000d');
  set local role authenticated;
  if public.note_here('browser', 'Windows') then raise exception 'FAIL: a paused member was noted'; end if;
  reset role;

  -- The member who went quiet comes back: a new visit, not the old one.
  perform pg_temp.as_user('aaaaaaaa-a991-0000-0000-00000000000c');
  set local role authenticated;
  ok := public.note_here('app', 'Android');
  reset role;

  perform pg_temp.as_user('aaaaaaaa-a991-0000-0000-00000000000a');
  set local role authenticated;
  select string_agg(o.display_name || ':' || o.surface, ',' order by o.display_name)
    into names
    from public.admin_online_now() o where o.display_name like 'Probe %';
  select o.started_at into started from public.admin_online_now() o where o.display_name = 'Probe gone';
  reset role;
  if names is distinct from 'Probe gone:app,Probe now:home_screen' then
    raise exception 'FAIL: an administrator saw %', names;
  end if;
  if started < now() - interval '1 minute' then raise exception 'FAIL: the old visit carried on'; end if;

  -- Ten minutes later the list is empty again.
  update private.member_here set seen_at = now() - interval '10 minutes'
   where member_id = 'aaaaaaaa-a991-0000-0000-00000000000b';
  perform pg_temp.as_user('aaaaaaaa-a991-0000-0000-00000000000a');
  set local role authenticated;
  select string_agg(o.display_name, ',') into names from public.admin_online_now() o
   where o.display_name like 'Probe %';
  reset role;
  if names is distinct from 'Probe gone' then raise exception 'FAIL: still listed: %', names; end if;
  raise notice 'PASS';
end $$;

rollback;
