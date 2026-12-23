-- ============================================================================
-- Who may change an organization's details and equipment, and who sees them
-- (20261223100000)
-- ============================================================================
-- Every check raises on failure. Rolls back.
-- ============================================================================

\set ON_ERROR_STOP on
\pset pager off

begin;

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FAIL: %', what; end if;
  raise notice 'ok: %', what;
end $$;
create function pg_temp.refused(command text, what text) returns void language plpgsql as $$
begin
  begin
    execute command;
  exception when insufficient_privilege or no_data_found then
    raise notice 'ok: %', what;
    return;
  end;
  raise exception 'FAIL: %', what;
end $$;
create function pg_temp.be(who text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', 'aaaaaaaa-2312-0000-0000-00000000000' || who, 'role', 'authenticated')::text, true);
$$;

-- a adds, b runs the organization, c is another member, d is paused.
insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state) values
  ('aaaaaaaa-2312-0000-0000-00000000000a', 'peer', 'active', 'Probe Adder', '15105552301', '1980-01-01', 'C5–C8', 'CA'),
  ('aaaaaaaa-2312-0000-0000-00000000000b', 'peer', 'active', 'Probe Org Admin', '15105552302', '1980-01-01', 'C5–C8', 'CA'),
  ('aaaaaaaa-2312-0000-0000-00000000000c', 'peer', 'active', 'Probe Other', '15105552303', '1980-01-01', 'C5–C8', 'CA'),
  ('aaaaaaaa-2312-0000-0000-00000000000d', 'peer', 'suspended', 'Probe Paused', '15105552304', '1980-01-01', 'C5–C8', 'CA');
insert into public.organizations (id, short_code, name, city) values
  ('bbbbbbbb-2312-0000-0000-000000000001', 'PRB', 'Probe Organization', 'Berkeley');
insert into public.organization_representatives (organization_id, member_id) values
  ('bbbbbbbb-2312-0000-0000-000000000001', 'aaaaaaaa-2312-0000-0000-00000000000b');
insert into storage.objects (bucket_id, name, owner_id) values
  ('photos', 'equipment/cccccccc-2312-0000-0000-000000000001/cccccccc-2312-0000-0000-000000000002.webp',
   'aaaaaaaa-2312-0000-0000-00000000000a');

create temp table made (id uuid);
grant all on made to authenticated;
set local role authenticated;

select pg_temp.be('a');
insert into made select public.save_organization_equipment(
  'bbbbbbbb-2312-0000-0000-000000000001', null, 'Hand trike', null, null, 'no', null,
  '[{"path": "equipment/cccccccc-2312-0000-0000-000000000001/cccccccc-2312-0000-0000-000000000002.webp", "alt": "A trike"}]');
select pg_temp.refused($$select public.save_organization_details(
  'bbbbbbbb-2312-0000-0000-000000000001', null, null, null, '[]', '{}', null, null, null)$$,
  'a member who does not run it cannot change its details');

select pg_temp.be('c');
select pg_temp.check(x #>> '{equipment,0,added_by_name}' = 'Probe Adder'
    and jsonb_array_length(x #> '{equipment,0,photos}') = 1
    and not (x #>> '{equipment,0,can_change}')::boolean,
  'another member sees who added it, and may not change it')
  from public.organization_extras('bbbbbbbb-2312-0000-0000-000000000001') x;
select pg_temp.refused(format($$select public.save_organization_equipment(
  'bbbbbbbb-2312-0000-0000-000000000001', %L, 'Mine now', null, null, null, null, '[]')$$, (select id from made)),
  'another member cannot change it');
select pg_temp.refused(format('select public.remove_organization_equipment(%L)', (select id from made)),
  'another member cannot take it off');
select pg_temp.refused($$select public.save_organization_equipment(
  'bbbbbbbb-2312-0000-0000-000000000001', null, 'Copy', null, null, null, null,
  '[{"path": "equipment/cccccccc-2312-0000-0000-000000000001/cccccccc-2312-0000-0000-000000000002.webp"}]')$$,
  'nobody puts somebody else''s picture on their own');
select pg_temp.check((select count(*) = 0 from public.admin_reported_equipment()),
  'only administrators read the reports');
select pg_temp.refused('select * from public.organization_equipment', 'the table itself is closed');

reset role;
insert into public.member_blocks (blocker_id, blocked_id) values
  ('aaaaaaaa-2312-0000-0000-00000000000a', 'aaaaaaaa-2312-0000-0000-00000000000c');
set local role authenticated;
select pg_temp.check(x #>> '{equipment,0,name}' = 'Hand trike'
    and x #>> '{equipment,0,added_by_name}' is null
    and x #>> '{equipment,0,added_by}' is null
    and x #> '{equipment,0,photos}' = '[]',
  'across a block, the equipment is there without the name and the pictures')
  from public.organization_extras('bbbbbbbb-2312-0000-0000-000000000001') x;

select pg_temp.be('d');
select pg_temp.check(public.organization_extras('bbbbbbbb-2312-0000-0000-000000000001') is null,
  'a paused member reads nothing');
select pg_temp.refused($$select public.save_organization_equipment(
  'bbbbbbbb-2312-0000-0000-000000000001', null, 'Paused', null, null, null, null, '[]')$$,
  'a paused member adds nothing');

select pg_temp.be('b');
select public.save_organization_details('bbbbbbbb-2312-0000-0000-000000000001', 'https://example.org',
  '555-0100', 'info@example.org', '[{"name": "Instagram", "link": "https://instagram.com/x"}]', '{Lessons}', null, null, null);
select pg_temp.check(x #>> '{details,social,0,name}' = 'Instagram'
    and (x #>> '{equipment,0,can_change}')::boolean, 'its org admin changes its details')
  from public.organization_extras('bbbbbbbb-2312-0000-0000-000000000001') x;
select public.save_organization_equipment('bbbbbbbb-2312-0000-0000-000000000001', (select id from made),
  'Hand trike, blue', null, null, 'no', null,
  '[{"path": "equipment/cccccccc-2312-0000-0000-000000000001/cccccccc-2312-0000-0000-000000000002.webp"}]');
select public.remove_organization_equipment((select id from made));
select pg_temp.check(jsonb_array_length(x -> 'equipment') = 0, 'its org admin corrects it and takes it off')
  from public.organization_extras('bbbbbbbb-2312-0000-0000-000000000001') x;

rollback;
