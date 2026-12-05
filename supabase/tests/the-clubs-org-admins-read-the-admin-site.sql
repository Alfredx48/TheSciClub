-- ============================================================================
-- The club's org admins read the admin site, and change nothing (20261204185000)
-- ============================================================================
-- An org admin of The SCI Club reads what the admin site shows and is refused
-- anything that changes it. An org admin of another organization, and a member,
-- are refused the reads too.
--
--   docker exec -i supabase_db_thesciclub psql -U postgres -d postgres \
--     < supabase/tests/the-clubs-org-admins-read-the-admin-site.sql
--
-- Rolls back. Prints PASS or stops at FAIL.
-- ============================================================================

\set ON_ERROR_STOP on
\pset pager off

begin;

insert into auth.users (id, email) values
  ('aaaaaaaa-a993-0000-0000-00000000000a', 'probe-site-club@example.com'),
  ('aaaaaaaa-a993-0000-0000-00000000000b', 'probe-site-other@example.com'),
  ('aaaaaaaa-a993-0000-0000-00000000000c', 'probe-site-member@example.com');
insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, city, is_admin)
values
  ('aaaaaaaa-a993-0000-0000-00000000000a', 'mentor', 'active', 'Probe club org admin', '19990009d01', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false),
  ('aaaaaaaa-a993-0000-0000-00000000000b', 'mentor', 'active', 'Probe other org admin', '19990009d02', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false),
  ('aaaaaaaa-a993-0000-0000-00000000000c', 'peer', 'active', 'Probe member', '19990009d03', '1980-01-01', 'T1–T6', 'CA', 'Oakland', false);
insert into public.organization_representatives (organization_id, member_id)
select o.id, 'aaaaaaaa-a993-0000-0000-00000000000a' from public.organizations o where o.is_the_club limit 1;
insert into public.organization_representatives (organization_id, member_id)
select o.id, 'aaaaaaaa-a993-0000-0000-00000000000b' from public.organizations o
 where not o.is_the_club and o.removed_at is null order by o.id limit 1;

create function pg_temp.as_user(id text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', id, 'role', 'authenticated')::text, true);
$$;

do $$
declare
  probe text;
  access text;
  refused boolean;
begin
  -- The club's org admin reads, and is refused a change.
  perform pg_temp.as_user('aaaaaaaa-a993-0000-0000-00000000000a');
  set local role authenticated;
  access := public.admin_site_access();
  perform * from public.admin_flags();
  perform * from public.renewals;
  refused := false;
  begin
    perform public.admin_flag_set('probe-flag', 'on', 100);
  exception when insufficient_privilege then refused := true;
  end;
  reset role;
  if access is distinct from 'read' then raise exception 'FAIL: the club''s org admin got %', access; end if;
  if not refused then raise exception 'FAIL: the club''s org admin changed a switch'; end if;

  -- Another organization's org admin, and a member, are refused the reads.
  foreach probe in array array['aaaaaaaa-a993-0000-0000-00000000000b', 'aaaaaaaa-a993-0000-0000-00000000000c'] loop
    perform pg_temp.as_user(probe);
    set local role authenticated;
    access := public.admin_site_access();
    refused := false;
    begin
      perform * from public.admin_flags();
    exception when insufficient_privilege then refused := true;
    end;
    reset role;
    if access is not null then raise exception 'FAIL: % got %', probe, access; end if;
    if not refused then raise exception 'FAIL: % read the switches', probe; end if;
  end loop;
  raise notice 'PASS';
end $$;

rollback;
