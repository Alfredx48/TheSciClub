-- ============================================================================
-- Wheelie points for bringing members into the club (20261203150000)
-- ============================================================================
-- Ana invites Ben and Cy by invite email. Cy is later removed. Dee joins
-- through a post link Ana shared, and Eve comes back through it. Ana also
-- has an invite to herself on the list (an administrator's mistake, say).
--
--   * Ana earns 300 for Ben and 300 for Dee: 600. Nothing for Cy (removed),
--     Eve (came back, did not join) or herself.
--   * Ana's own History lists Ben by name and Dee without one.
--   * Ben, reading Ana's, sees the count and no list.
--
-- Expected:
--   "ana: 2 brought in, 600 | ana sees: ben by name, a link join unnamed |
--    ben sees: count 2, list none"
-- Run against the test project on 2026-12-03: as expected.
--
--   node --env-file=.env.local <runner> supabase/tests/wheelie-points-for-bringing-members-in.sql
--
-- Ends in an exception, so nothing is kept. Do not point it at the hosted project.
-- ============================================================================

do $$
declare
  ana constant uuid := 'b0b10000-1203-0000-0000-000000000001';
  ben constant uuid := 'b0b10000-1203-0000-0000-000000000002';
  cy constant uuid := 'b0b10000-1203-0000-0000-000000000003';
  dee constant uuid := 'b0b10000-1203-0000-0000-000000000004';
  eve constant uuid := 'b0b10000-1203-0000-0000-000000000005';
  link constant uuid := 'b0b10000-1203-0000-0000-0000000000a1';
  own jsonb;
  theirs jsonb;
  ana_sees text;
begin
  insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state) values
    (ana, 'peer', 'active', 'Ana', '19991203101', '1980-01-01', 'T1–T6', null),
    (ben, 'peer', 'active', 'Ben', '19991203102', '1980-01-01', 'T1–T6', null),
    (cy, 'peer', 'active', 'Cy', '19991203103', '1980-01-01', 'T1–T6', null),
    (dee, 'peer', 'active', 'Dee', '19991203104', '1980-01-01', 'T1–T6', null),
    (eve, 'peer', 'active', 'Eve', '19991203105', '1980-01-01', 'T1–T6', null);

  with made as (
    insert into public.invites (phone_raw, status, invited_by_member_id)
    values ('19991203102', 'consumed', ana), ('19991203103', 'consumed', ana),
           ('19991203101', 'consumed', ana)
    returning id, phone
  )
  update public.members m set invite_id = made.id from made where m.phone = made.phone;
  update public.members set status = 'removed' where id = cy;

  insert into public.share_links (id, member_id, kind, how, target, path)
  values (link, ana, 'post', 'copy', 'probe', '/chat');
  insert into public.share_link_visits (link_id, member_id, came) values
    (link, dee, 'joined'),
    (link, eve, 'returned');

  perform set_config('request.jwt.claims', json_build_object('sub', ana, 'role', 'authenticated')::text, true);
  own := public.member_wheelie_points(ana);
  select string_agg(case when (b ->> 'member_id')::uuid = ben then 'ben by name'
                         when b ->> 'member_id' is null and b ->> 'how' = 'link' then 'a link join unnamed'
                         else 'other: ' || (b ->> 'member_id') end, ', ' order by b ->> 'how')
    from jsonb_array_elements(own -> 'brought') b
    into ana_sees;

  perform set_config('request.jwt.claims', json_build_object('sub', ben, 'role', 'authenticated')::text, true);
  theirs := public.member_wheelie_points(ana);

  raise exception 'RESULT ana: % brought in, % | ana sees: % | ben sees: count %, list %',
    own #>> '{kinds,brought_in,count}', own #>> '{kinds,brought_in,points}', ana_sees,
    theirs #>> '{kinds,brought_in,count}', coalesce(theirs ->> 'brought', 'none');
end;
$$;
