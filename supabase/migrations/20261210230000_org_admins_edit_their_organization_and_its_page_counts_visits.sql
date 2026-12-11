-- ============================================================================
-- An organization's org admins edit it from its page, and its page counts visits
-- ============================================================================
-- The owner, 2026-12-10: "I should have edit access to member org pages, but
-- do not see an edit button. Can you add one for org and club admins? We
-- should also log stats on each org page for admins. How many visits the page
-- received. etc."
--
-- Who may edit
-- ------------
-- can_edit_organization (20261009040000) let an administrator, or an
-- organization's own account (members.type = 'organization') linked to it,
-- change it. An org admin who is a person, the usual kind now, could not, so
-- the page's short description, grants, places and logo refused them too.
-- Now: an administrator, or any active org admin of it (speaks_for), the same
-- people who already change who may join, RSVPs and reviews on its page.
-- save_organization applies the same rule, by calling it. Only an
-- administrator still decides whether an organization vouches for members.
--
-- Visits
-- ------
-- organization_page_views: which members opened an organization's page in the
-- app, on which day (Pacific) and how often. The page asks once per visit. An
-- org admin's own visits to their organization are not counted, as an event's
-- author's are not (20261103070000). Nothing about anybody outside the club:
-- the page is only for members.
--
-- organization_page_stats answers the club's administrators and the
-- organization's org admins, in counts only: visits and visiting members in
-- the last 7 and 30 days and since counting began, and members who joined and
-- left it in the last 30 days.
-- ============================================================================

create or replace function public.can_edit_organization(organization uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.organizations o
    where o.id = organization and o.removed_at is null
  )
  and (public.is_admin() or public.speaks_for(organization));
$$;
comment on function public.can_edit_organization(uuid) is
  'An administrator, or an active org admin of it (speaks_for). save_organization, its places, grants, short description and logo all ask this. See 20261210230000.';

revoke all on function public.can_edit_organization(uuid) from public, anon;
grant execute on function public.can_edit_organization(uuid) to authenticated;

create or replace function public.save_organization(
  organization uuid, short_code text, name text, city text,
  description text, tags text[], can_invite boolean, state text default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  saved uuid;
  previous_invite boolean;
  administrator boolean := public.is_admin();
  chosen text := nullif(upper(trim(save_organization.state)), '');
  town text := nullif(trim(save_organization.city), '');
begin
  if organization is null then
    if not administrator then
      raise exception 'Only an administrator can add an organization.' using errcode = '42501';
    end if;
  else
    -- Lock the entry before deciding permission, including removal races.
    select o.can_invite into previous_invite from public.organizations o
      where o.id = organization and o.removed_at is null for update;
    if not found then
      raise exception 'That organization is no longer in the directory.' using errcode = 'P0002';
    end if;
    if not public.can_edit_organization(organization) then
      raise exception 'You cannot change this organization.' using errcode = '42501';
    end if;
    if not administrator and can_invite is distinct from previous_invite then
      raise exception 'Only an administrator can change whether an organization vouches for members.' using errcode = '42501';
    end if;
  end if;
  if name is null or length(trim(name)) not between 1 and 300
    or length(coalesce(town, '')) > 160
    or short_code is null or upper(trim(short_code)) !~ '^[A-Z]{2,4}$'
    or description is null or length(description) > 4000
    or tags is null or cardinality(tags) > 12
    or exists (select 1 from unnest(tags) tag where tag is null or length(trim(tag)) not between 1 and 80)
    or can_invite is null
    or chosen !~ '^[A-Z]{2}$' then
    raise exception 'Enter a name, place, two to four letter short code, and up to twelve tags.';
  end if;
  if organization is null then
    insert into public.organizations (short_code, name, city, description, tags, can_invite, state)
    values (upper(trim(short_code)), trim(name), town, trim(description), tags, can_invite, chosen)
    returning id into saved;
  else
    update public.organizations o set short_code = upper(trim(save_organization.short_code)),
      name = trim(save_organization.name), city = town,
      description = trim(save_organization.description), tags = save_organization.tags,
      can_invite = save_organization.can_invite,
      state = case when save_organization.state is null then o.state else chosen end
     where o.id = organization returning o.id into saved;
    -- With places, the main one is the organization's place: the edit goes
    -- there too, and the directory keeps its state (a place has one). A
    -- place keeps its city when the directory's is emptied.
    update public.organization_places op
       set city = coalesce(town, op.city), state = coalesce(chosen, op.state)
     where op.organization_id = saved and op.position = 0;
    if found then
      update public.organizations o
         set state = (select op.state from public.organization_places op
                       where op.organization_id = saved and op.position = 0)
       where o.id = saved;
    end if;
  end if;
  return saved;
end;
$$;
revoke all on function public.save_organization(uuid, text, text, text, text, text[], boolean, text)
  from public, anon;
grant execute on function public.save_organization(uuid, text, text, text, text, text[], boolean, text)
  to authenticated;

-- ------------------------------------------------------------------ visits --
create table if not exists public.organization_page_views (
  organization_id uuid not null references public.organizations (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  day date not null default (now() at time zone 'America/Los_Angeles')::date,
  opens integer not null default 1,
  primary key (organization_id, day, member_id)
);

-- When counting began, for the page to say so.
create index if not exists organization_page_views_day_idx
  on public.organization_page_views (day);

comment on table public.organization_page_views is
  'Which members opened an organization''s page in the app, by Pacific day, and how often. Counts only leave the database. See 20261210230000.';

alter table public.organization_page_views enable row level security;
revoke all on public.organization_page_views from public, anon, authenticated;

create or replace function public.record_organization_view(p_organization uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null or not public.is_member() then
    return;
  end if;
  if not exists (
    select 1 from public.organizations o where o.id = p_organization and o.removed_at is null
  ) then
    return;
  end if;
  if public.speaks_for(p_organization) then
    return;
  end if;
  insert into public.organization_page_views as v (organization_id, member_id)
  values (p_organization, me)
  on conflict (organization_id, day, member_id) do update set opens = v.opens + 1;
end;
$$;

revoke all on function public.record_organization_view(uuid) from public, anon;
grant execute on function public.record_organization_view(uuid) to authenticated;

create or replace function public.organization_page_stats(p_organization uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/Los_Angeles')::date;
  result jsonb;
begin
  if not (public.is_admin() or public.speaks_for(p_organization)) then
    raise exception 'Only administrators see how often an organization''s page was visited.'
      using errcode = '42501';
  end if;

  select jsonb_build_object(
    'visits7', coalesce(sum(v.opens) filter (where v.day > today - 7), 0),
    'visitors7', count(distinct v.member_id) filter (where v.day > today - 7),
    'visits30', coalesce(sum(v.opens) filter (where v.day > today - 30), 0),
    'visitors30', count(distinct v.member_id) filter (where v.day > today - 30),
    'visitsAll', coalesce(sum(v.opens), 0),
    'visitorsAll', count(distinct v.member_id),
    'countingSince', (select min(a.day) from public.organization_page_views a),
    'joined30', (
      select count(*) from public.organization_members om
        join public.members m on m.id = om.member_id and m.status = 'active'
       where om.organization_id = p_organization
         and om.left_at is null and om.denied_at is null
         and om.joined_at > now() - interval '30 days'
    ),
    'left30', (
      select count(*) from public.organization_members om
       where om.organization_id = p_organization
         and om.left_at > now() - interval '30 days'
    )
  )
  into result
  from public.organization_page_views v
  where v.organization_id = p_organization;

  return result;
end;
$$;

revoke all on function public.organization_page_stats(uuid) from public, anon;
grant execute on function public.organization_page_stats(uuid) to authenticated;

notify pgrst, 'reload schema';
