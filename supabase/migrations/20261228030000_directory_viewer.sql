-- Evaluate the stable viewer ID once per expression per statement, including
-- both directions of a block. Preserve the barrier and the view's grants.
-- Apply after 20261222190000. Undo with supabase/undo/20261228030000.sql.
create or replace view public.browse_members with (security_barrier = true) as
select
  m.id,
  m.type,
  m.display_name,
  m.photo_path,
  m.photo_alt,
  m.avatar_color,
  m.city,
  m.state,
  m.level_range,
  m.exact_level,
  m.completeness,
  -- The date only where its member shows it, or to themselves (the owner,
  -- 2026-11-17); everybody else gets injury_stage, at the end.
  case when m.show_injury_date or m.id = (select auth.uid()) then m.injury_date end as injury_date,
  case when m.show_injury_date or m.id = (select auth.uid()) then m.injury_date_precision end as injury_date_precision,
  m.region,
  -- The age only where its member shows it, or to themselves (2026-12-22).
  case when m.show_age or m.id = (select auth.uid())
    then (extract(year from age(m.birth_date::timestamptz)))::integer end as age,
  m.how_injured,
  m.bio,
  m.detail,
  m.gender,
  m.languages,
  m.independence,
  m.employment,
  m.field_of_work,
  m.education,
  m.education_when,
  m.marital_status,
  m.has_children,
  m.children_when,
  m.interests,
  m.topics,
  m.self_care,
  m.affiliations,
  m.wants_to_mentor,
  m.is_seed,
  m.is_admin,
  m.created_at,
  coalesce((
    select jsonb_agg(
             jsonb_build_object('id', o.id, 'name', o.name, 'short_code', o.short_code, 'logo_path', o.logo_path)
             order by o.name, o.id)
      from public.organization_representatives r
      join public.organizations o on o.id = r.organization_id
     where r.member_id = m.id and o.removed_at is null
  ), '[]'::jsonb) as represented_organizations,
  m.sports_equipment,
  m.grants,
  m.username::text as username,
  m.injury_type,
  m.condition_name,
  -- Inline, as represented_organizations: a function in a view runs as the
  -- reader, who may not read organization_mentors.
  coalesce((
    select jsonb_agg(
             jsonb_build_object('id', o.id, 'name', o.name, 'short_code', o.short_code, 'logo_path', o.logo_path)
             order by o.is_the_club, o.name, o.id)
      from public.organization_mentors g
      join public.organizations o on o.id = g.organization_id
     where g.member_id = m.id and o.removed_at is null
  ), '[]'::jsonb) as mentor_organizations,
  public.injury_stage(m.injury_date) as injury_stage,
  public.injury_band(m.injury_date) as injury_band,
  -- The organizations they belong to (20261030000000), as member_organizations
  -- lists them: joined, invited, by code, checked in, added. Not the club itself,
  -- which everybody belongs to.
  coalesce((
    select jsonb_agg(
             jsonb_build_object('id', o.id, 'name', o.name, 'short_code', o.short_code, 'logo_path', o.logo_path)
             order by o.name, o.id)
      from public.organization_members om
      join public.organizations o on o.id = om.organization_id
     where om.member_id = m.id
       and om.left_at is null
       and om.denied_at is null
       and o.removed_at is null
       and not o.is_the_club
  ), '[]'::jsonb) as member_organizations
from public.members m
where m.show_in_browse
  and m.status = 'active'
  and exists (
    select 1 from public.members viewer
     where viewer.id = (select auth.uid()) and viewer.status = 'active'
  )
  and not exists (
    select 1 from public.member_blocks b
     where (b.blocker_id = (select auth.uid()) and b.blocked_id = m.id)
        or (b.blocker_id = m.id and b.blocked_id = (select auth.uid()))
  );
