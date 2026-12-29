-- ============================================================================
-- An organization's page and its @name (20261229213000)
-- ============================================================================
-- Only an administrator or its own org admin saves a page or changes an
-- @name; a member reads them, a signed-out visitor does not; a save that has
-- not seen the last change is refused; an earlier page comes back; a link
-- that is not a web address is refused; an @name is nobody else's.
--
--   docker run --rm -i --network host -e PGPASSWORD=postgres postgres:17-alpine \
--     psql -h 127.0.0.1 -p 54322 -U postgres -d postgres \
--     -f - < supabase/tests/organization-pages.sql
--
-- Stops at the first thing that is wrong, else says "all as expected". Rolls
-- back. Do not point it at a hosted project.
-- ============================================================================

\set ON_ERROR_STOP on
\pset pager off
begin;

insert into public.members (id, type, status, display_name, username, birth_date, level_range, state, is_admin) values
  ('aaaaaaaa-0f0f-0000-0000-000000000001', 'organization', 'active', 'Its admin', 'probe.admin', '1980-01-01', 'T1–T6', 'CA', false),
  ('aaaaaaaa-0f0f-0000-0000-000000000002', 'peer', 'active', 'Member', 'probemember', '1980-01-01', 'T1–T6', 'CA', false);
insert into public.organizations (id, short_code, name, city, state) values
  ('bbbbbbbb-0f0f-0000-0000-000000000001', 'PPGA', 'The Probe Riders, Inc.', 'Berkeley', 'CA'),
  ('bbbbbbbb-0f0f-0000-0000-000000000002', 'PPGB', 'Probe Riders (West)', 'Oakland', 'CA'),
  ('bbbbbbbb-0f0f-0000-0000-000000000003', 'PPGC', 'Probe Member', 'Oakland', 'CA');
insert into public.organization_representatives (organization_id, member_id) values
  ('bbbbbbbb-0f0f-0000-0000-000000000001', 'aaaaaaaa-0f0f-0000-0000-000000000001');

create function pg_temp.i_am(who text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', who, 'role', 'authenticated')::text, true);
$$;
-- Runs it, and is wrong unless it is refused with this code.
create function pg_temp.refused(code text, what text) returns void language plpgsql as $$
begin
  begin
    execute what;
  exception when others then
    if sqlstate = code then return; end if;
    raise exception 'Refused with % (%), not %: %', sqlstate, sqlerrm, code, what;
  end;
  raise exception 'Not refused: %', what;
end;
$$;
create function pg_temp.same(got text, expected text, what text) returns void language plpgsql as $$
begin
  if got is distinct from expected then raise exception '%: % instead of %', what, got, expected; end if;
end;
$$;
grant execute on all functions in schema pg_temp to anon, authenticated;

select pg_temp.same(string_agg(handle, ' ' order by organization_id), 'proberiders proberiders2 probemember2',
  '@names from names, none twice nor a member''s')
  from public.organization_handles where organization_id::text like 'bbbbbbbb-0f0f-%';

set local role authenticated;

-- Its own org admin.
select pg_temp.i_am('aaaaaaaa-0f0f-0000-0000-000000000001');
create temp table saves as
  select public.save_organization_page('bbbbbbbb-0f0f-0000-0000-000000000001',
    '{"lead": "First.", "wiki": "https://example.org/not-theirs", "links": [{"name": "Theirs", "link": "https://example.org/a"}]}', null) as first;
select pg_temp.same(page ->> 'wiki', null, 'an editor sets no wiki address') from public.organization_pages
  where organization_id = 'bbbbbbbb-0f0f-0000-0000-000000000001';
select pg_temp.refused('PT409', $$select public.save_organization_page('bbbbbbbb-0f0f-0000-0000-000000000001', '{"lead": "Not seen."}', null)$$);
select public.save_organization_page('bbbbbbbb-0f0f-0000-0000-000000000001', '{"lead": "Second."}', first) is not null as saved from saves;
select pg_temp.same(page ->> 'lead' || ' ' || saved_by, 'First. Its admin', 'the page as it was')
  from public.organization_page_history('bbbbbbbb-0f0f-0000-0000-000000000001');
select pg_temp.refused('22023', format($$select public.save_organization_page('bbbbbbbb-0f0f-0000-0000-000000000001', %L, updated_at) from public.organization_pages where organization_id = 'bbbbbbbb-0f0f-0000-0000-000000000001'$$, bad))
  from unnest(array['{"website": "javascript:alert(1)"}', '{"sports": [{"programs": [{"link": "javascript:alert(1)"}]}]}',
                    '{"photos": [{"src": {"a": 1}}]}', '{"sports": "all"}', '{"other": 1}', '[]']) as bad;
-- Another organization is not theirs.
select pg_temp.refused('42501', $$select public.save_organization_page('bbbbbbbb-0f0f-0000-0000-000000000002', '{}', null)$$);
select pg_temp.refused('42501', $$select public.set_organization_handle('bbbbbbbb-0f0f-0000-0000-000000000002', 'mine')$$);
select pg_temp.refused('42501', $$select * from public.organization_page_history('bbbbbbbb-0f0f-0000-0000-000000000002')$$);
-- A new @name, and the old one still leads there.
select pg_temp.same(public.set_organization_handle('bbbbbbbb-0f0f-0000-0000-000000000001', ' @ProbeRide '), 'proberide', 'a new @name');
select pg_temp.same(string_agg(handle || ' ' || is_current, ', ' order by handle), 'proberide true, proberiders false', 'both lead to it')
  from public.organization_handles where organization_id = 'bbbbbbbb-0f0f-0000-0000-000000000001';
select pg_temp.refused('23505', format($$select public.set_organization_handle('bbbbbbbb-0f0f-0000-0000-000000000001', %L)$$, taken))
  from unnest(array['probemember', 'proberiders2', 'sciclub']) as taken;

-- A member who does not run it reads, and changes nothing.
select pg_temp.i_am('aaaaaaaa-0f0f-0000-0000-000000000002');
select pg_temp.same(page ->> 'lead', 'Second.', 'a member reads the page') from public.organization_pages
  where organization_id = 'bbbbbbbb-0f0f-0000-0000-000000000001';
select pg_temp.refused('42501', $$select updated_by from public.organization_pages$$);
select pg_temp.refused('42501', $$select * from public.organization_page_versions$$);
select pg_temp.refused('42501', $$select * from public.organization_page_history('bbbbbbbb-0f0f-0000-0000-000000000001')$$);
select pg_temp.refused('42501', $$select public.save_organization_page('bbbbbbbb-0f0f-0000-0000-000000000001', '{}', null)$$);
select pg_temp.refused('42501', $$update public.organization_pages set page = '{}'$$);
select pg_temp.refused('42501', $$delete from public.organization_handles$$);
select pg_temp.same(public.username_available('proberiders')::text, 'false', 'an earlier @name is not free');

reset role;
select pg_temp.refused('23505', $$update public.members set username = 'proberiders' where id = 'aaaaaaaa-0f0f-0000-0000-000000000002'$$);

-- Nobody signed in, and somebody who is not a member.
set local role anon;
select pg_temp.refused('42501', $$select page from public.organization_pages$$);
select pg_temp.refused('42501', $$select public.save_organization_page('bbbbbbbb-0f0f-0000-0000-000000000001', '{}', null)$$);
reset role;
set local role authenticated;
select pg_temp.i_am('aaaaaaaa-0f0f-0000-0000-000000000009');
select pg_temp.same(count(*)::text, '0', 'no page without being a member') from public.organization_pages;

reset role;
rollback;
\echo 'all as expected'
