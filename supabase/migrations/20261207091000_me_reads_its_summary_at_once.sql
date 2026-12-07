-- ============================================================================
-- Me reads what it shows about the member in one request
-- ============================================================================
-- Me asked five functions, one request each, every time it opened:
-- my_invited_by (the Standing card), my_invite_permissions (Invite new
-- members and its limit), my_organizations (an org admin's QR codes),
-- i_am_partner and i_can_connect (staff tools and Stats & controls).
--
-- my_me_summary answers all five at once. It calls each of them, so every
-- rule stays where it is written and nothing is restated here. The five stay
-- as they are: older copies of the app still call them, and other screens do.
--
-- Definer, like each of the five; the caller is auth.uid() in every one of
-- them, and this takes no argument, so it can only ever describe the caller.
-- ============================================================================

create or replace function public.my_me_summary()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'invited_by', public.my_invited_by(),
    'can_invite', coalesce(perms.can_invite, false),
    'unlimited', coalesce(perms.unlimited, false),
    'organizations', coalesce(
      (select jsonb_agg(o.organization_id order by o.organization_id)
         from public.my_organizations() as o(organization_id)),
      '[]'::jsonb
    ),
    'is_partner', coalesce(public.i_am_partner(), false),
    'can_connect', coalesce(public.i_can_connect(), false)
  )
  from (select 1) as one
  left join lateral (
    select p.can_invite, p.unlimited
      from public.my_invite_permissions() as p
     limit 1
  ) as perms on true;
$$;

comment on function public.my_me_summary() is
  'Me''s five lookups about the caller in one: my_invited_by, my_invite_permissions, my_organizations, i_am_partner and i_can_connect, each called as it is. See 20261207091000.';

revoke all on function public.my_me_summary() from public, anon;
grant execute on function public.my_me_summary() to authenticated;
