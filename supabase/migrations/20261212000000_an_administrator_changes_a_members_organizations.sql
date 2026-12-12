-- ============================================================================
-- An administrator changes which organizations a member belongs to
-- ============================================================================
-- The owner, 2026-12-12: "Give Sci club admin the ability to change the
-- membership of users. People keep getting added as members of The SCI Club
-- when they should be members of Craig Hospital."
--
-- A member opened in Admin › Members now lists their organizations, with
-- Remove beside each and a box to add one. Two functions, for the club's
-- administrators only:
--
--   admin_member_organizations     every organization the member belongs to,
--                                  with how they came to join, whether or not
--                                  they show in Peers (member_organizations
--                                  leaves out somebody hidden from Peers);
--   admin_set_organization_member  adds them (joined_via 'added', approved by
--                                  the administrator) or removes them.
--
-- Removing is leaving: left_at is set, as leave_organization does, so the row
-- stays and a later check-in does not quietly put them back. Joining or being
-- added again brings them back. Their follow and the organization's group
-- chat follow the row, by organization_member_changed (20261030000000), as
-- for every other change. An org admin of the organization stays a member
-- (20261030010000): unlink them under Representatives first.
--
-- Adding takes any active member, hidden from Peers or not, unlike
-- add_organization_member, which an org admin uses to add somebody they can
-- find. Nobody is told either way, as nobody is told when they leave.
--
-- Expand only: two functions added, nothing changed.
-- ============================================================================

create or replace function public.admin_member_organizations(p_member uuid)
returns table (organization_id uuid, joined_via text, joined_at timestamptz, is_org_admin boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select om.organization_id, om.joined_via, om.joined_at,
         exists (
           select 1 from public.organization_representatives r
            where r.organization_id = om.organization_id and r.member_id = om.member_id
         )
    from public.organization_members om
    join public.organizations o on o.id = om.organization_id and o.removed_at is null
   where om.member_id = p_member
     and om.left_at is null
     and om.denied_at is null
     and public.is_admin()
   order by om.joined_at;
$$;
revoke all on function public.admin_member_organizations(uuid) from public, anon;
grant execute on function public.admin_member_organizations(uuid) to authenticated;

comment on function public.admin_member_organizations(uuid) is
  'A member''s organizations, for the club''s administrators. See 20261212000000.';

create or replace function public.admin_set_organization_member(
  p_member uuid,
  p_organization uuid,
  p_belongs boolean
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if not public.is_admin() then
    raise exception 'Only the club''s administrators can change this.' using errcode = '42501';
  end if;
  if p_member is null or p_organization is null or p_belongs is null then
    raise exception 'Choose a member and an organization.' using errcode = '22023';
  end if;

  if p_belongs then
    if not exists (
      select 1 from public.organizations o
       where o.id = p_organization and o.removed_at is null
    ) then
      raise exception 'There is no such organization.' using errcode = 'P0002';
    end if;
    if not exists (
      select 1 from public.members m where m.id = p_member and m.status = 'active'
    ) then
      raise exception 'Only an active member can be added.' using errcode = 'P0002';
    end if;

    insert into public.organization_members
      (organization_id, member_id, joined_via, reviewed_at, reviewed_by)
    values (p_organization, p_member, 'added', now(), me)
    on conflict (organization_id, member_id) do update
      set joined_via = 'added', joined_at = now(), left_at = null,
          reviewed_at = now(), reviewed_by = me,
          denied_at = null, denied_reason = null
      where public.organization_members.left_at is not null
         or public.organization_members.denied_at is not null;

    -- A request to join is answered by this.
    delete from public.organization_join_requests r
     where r.organization_id = p_organization and r.member_id = p_member;
    return;
  end if;

  if exists (
    select 1 from public.organization_representatives r
     where r.organization_id = p_organization and r.member_id = p_member
  ) then
    raise exception 'They are an org admin of it. Unlink them under Representatives first.'
      using errcode = '42501';
  end if;

  delete from public.organization_join_requests r
   where r.organization_id = p_organization and r.member_id = p_member;

  update public.organization_members
     set left_at = now()
   where organization_id = p_organization
     and member_id = p_member
     and left_at is null;
end;
$$;
revoke all on function public.admin_set_organization_member(uuid, uuid, boolean) from public, anon;
grant execute on function public.admin_set_organization_member(uuid, uuid, boolean) to authenticated;

comment on function public.admin_set_organization_member(uuid, uuid, boolean) is
  'Adds a member to an organization or removes them, for the club''s administrators. See 20261212000000.';
