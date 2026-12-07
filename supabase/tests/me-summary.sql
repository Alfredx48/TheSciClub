-- ============================================================================
-- my_me_summary says what the five functions say (20261207091000)
-- ============================================================================
-- Pea, a peer invited by an organization, and Sta, invited by the same
-- organization, who speaks for it and is staff. For each, every field of
-- my_me_summary() must equal what my_invited_by, my_invite_permissions,
-- my_organizations, i_am_partner and i_can_connect answer separately. Sta's
-- answers are checked too, so the two members cannot pass by being alike.
-- Neither anon nor public may call it.
--
--   psql "$DATABASE_URL" -f supabase/tests/me-summary.sql
--
-- Everything is rolled back. Do not point it at the hosted project.
-- ============================================================================
\set ON_ERROR_STOP on
begin;

do $$
declare
  org constant uuid := 'a5500000-1207-0000-0003-000000000001';
  pea constant uuid := 'a5500000-1207-0000-0003-000000000011';
  sta constant uuid := 'a5500000-1207-0000-0003-000000000012';
  invite_pea uuid;
  invite_sta uuid;
  who uuid;
  summary jsonb;
  expected jsonb;
  says_can_invite boolean;
  says_unlimited boolean;
  orgs jsonb;
begin
  insert into public.organizations (id, name, short_code, can_invite)
    values (org, 'Probe 1207 Summary Org', 'QZS', true);

  insert into public.members (id, type, status, display_name, phone, birth_date, level_range, state, is_admin) values
    (pea, 'peer', 'active', 'Pea', '19991207031', '1980-01-01', 'T1–T6', 'CA', false),
    (sta, 'peer', 'active', 'Sta', '19991207032', '1980-01-01', 'T1–T6', 'CA', false);

  insert into public.invites (email, status, invited_by_organization_id)
    values ('pea1207@probe.test', 'consumed', org)
    returning id into invite_pea;
  insert into public.invites (email, status, invited_by_organization_id)
    values ('sta1207@probe.test', 'consumed', org)
    returning id into invite_sta;
  update public.members set invite_id = invite_pea where id = pea;
  update public.members set invite_id = invite_sta where id = sta;

  insert into public.organization_representatives (organization_id, member_id) values (org, sta);
  insert into public.club_partners (member_id, title) values (sta, 'Probe physical therapist');

  perform set_config('role', 'authenticated', true);

  foreach who in array array[pea, sta] loop
    perform set_config('request.jwt.claims',
      json_build_object('sub', who, 'role', 'authenticated')::text, true);

    summary := public.my_me_summary();

    select p.can_invite, p.unlimited into says_can_invite, says_unlimited
      from public.my_invite_permissions() as p limit 1;
    select coalesce(jsonb_agg(o.organization_id order by o.organization_id), '[]'::jsonb)
      into orgs from public.my_organizations() as o(organization_id);

    expected := jsonb_build_object(
      'invited_by', public.my_invited_by(),
      'can_invite', coalesce(says_can_invite, false),
      'unlimited', coalesce(says_unlimited, false),
      'organizations', orgs,
      'is_partner', coalesce(public.i_am_partner(), false),
      'can_connect', coalesce(public.i_can_connect(), false)
    );

    if summary is distinct from expected then
      raise exception 'my_me_summary for % is %, the five functions say %', who, summary, expected;
    end if;
  end loop;

  -- The two differ where they should, so the loop above compared something.
  perform set_config('request.jwt.claims',
    json_build_object('sub', pea, 'role', 'authenticated')::text, true);
  summary := public.my_me_summary();
  if summary is distinct from jsonb_build_object(
       'invited_by', 'Probe 1207 Summary Org', 'can_invite', false, 'unlimited', false,
       'organizations', '[]'::jsonb, 'is_partner', false, 'can_connect', false) then
    raise exception 'Pea''s summary is %', summary;
  end if;

  perform set_config('request.jwt.claims',
    json_build_object('sub', sta, 'role', 'authenticated')::text, true);
  summary := public.my_me_summary();
  if summary is distinct from jsonb_build_object(
       'invited_by', 'Probe 1207 Summary Org', 'can_invite', true, 'unlimited', true,
       'organizations', jsonb_build_array(org), 'is_partner', true, 'can_connect', true) then
    raise exception 'Sta''s summary is %', summary;
  end if;

  if has_function_privilege('anon', 'public.my_me_summary()', 'execute') then
    raise exception 'anon can call my_me_summary';
  end if;
  if has_function_privilege('public', 'public.my_me_summary()', 'execute') then
    raise exception 'public can call my_me_summary';
  end if;
  if not has_function_privilege('authenticated', 'public.my_me_summary()', 'execute') then
    raise exception 'authenticated cannot call my_me_summary';
  end if;
end;
$$;

rollback;
\echo 'my_me_summary matches the five functions for both members; fixtures rolled back.'
