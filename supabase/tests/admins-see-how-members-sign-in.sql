-- ============================================================================
-- Only an administrator sees how each member signs in (20261204180000)
-- ============================================================================
-- A member is refused. An administrator sees the way each account was made
-- (its first identity) and every way linked to it now.
--
--   docker exec -i supabase_db_thesciclub psql -U postgres -d postgres \
--     < supabase/tests/admins-see-how-members-sign-in.sql
--
-- Rolls back. Do not point it at the hosted project. Prints PASS or stops at FAIL.
-- ============================================================================

\set ON_ERROR_STOP on
\pset pager off

begin;

insert into auth.users (id, email) values
  ('aaaaaaaa-a992-0000-0000-00000000000a', 'probe-ways-admin@example.com'),
  ('aaaaaaaa-a992-0000-0000-00000000000b', 'probe-ways-google@example.com'),
  ('aaaaaaaa-a992-0000-0000-00000000000c', null);
insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, city, is_admin)
values
  ('aaaaaaaa-a992-0000-0000-00000000000a', 'peer', 'active', 'Probe admin', '19990009c01', '1980-01-01', 'T1–T6', 'CA', 'Oakland', true),
  ('aaaaaaaa-a992-0000-0000-00000000000b', 'peer', 'active', 'Probe google', '19990009c02', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false),
  ('aaaaaaaa-a992-0000-0000-00000000000c', 'peer', 'active', 'Probe phone', '19990009c03', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false);
-- Signed up with Google, later added Apple; the other signed up by phone.
insert into auth.identities (id, user_id, provider_id, provider, identity_data, created_at) values
  (gen_random_uuid(), 'aaaaaaaa-a992-0000-0000-00000000000b', 'probe-g', 'google', '{}', now() - interval '9 days'),
  (gen_random_uuid(), 'aaaaaaaa-a992-0000-0000-00000000000b', 'probe-a', 'apple', '{}', now() - interval '2 days'),
  (gen_random_uuid(), 'aaaaaaaa-a992-0000-0000-00000000000c', 'probe-p', 'phone', '{}', now() - interval '5 days');

create function pg_temp.as_user(id text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true);
$$;

do $$
declare
  refused boolean := false;
  seen text;
begin
  perform pg_temp.as_user('aaaaaaaa-a992-0000-0000-00000000000b');
  set local role authenticated;
  begin
    perform * from public.admin_member_sign_in_ways();
  exception when insufficient_privilege then refused := true;
  end;
  reset role;
  if not refused then raise exception 'FAIL: a member read how members sign in'; end if;

  perform pg_temp.as_user('aaaaaaaa-a992-0000-0000-00000000000a');
  set local role authenticated;
  -- By id: the probe members are not visible to the probe administrator through members' own rules.
  select string_agg(right(w.member_id::text, 1) || ':' || w.signed_up_with || ':' ||
                    array_to_string(array(select unnest(w.linked) order by 1), '+'), ',' order by w.member_id)
    into seen
    from public.admin_member_sign_in_ways() w
   where w.member_id::text like 'aaaaaaaa-a992-%';
  reset role;
  if seen is distinct from 'b:google:apple+google,c:phone:phone' then
    raise exception 'FAIL: an administrator saw %', seen;
  end if;
  raise notice 'PASS';
end $$;

rollback;
