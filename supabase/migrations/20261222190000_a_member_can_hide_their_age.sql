-- A member can hide their age (2026-12-22). Members saw the age worked out
-- from every birthday, on Peers, on profiles and in Peers' age filter. A
-- member can now choose, under Birthday in Your details, that nobody sees it.
-- Shown unless they hide it, as before.
--
-- Hidden, browse_members gives other members no age at all, as for a member
-- with no birthday: the card's line leaves it out, the age filter and sort
-- pass them by. The member still sees their own; the birthday itself was
-- never sent and still is not. About us already sends no age.
--
-- Expand only (an older app reads a hidden age as none, which it handles):
-- one column with a default; browse_members keeps every column;
-- home_first_cards' own row carries the column at the end of its list, so the
-- app's shared own-row read (src/lib/own-row.ts) is complete.

alter table public.members add column if not exists show_age boolean not null default true;

-- ----------------------------------------------------------- browse_members --
-- As 20261203120000, with the age behind show_age.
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
  case when m.show_injury_date or m.id = auth.uid() then m.injury_date end as injury_date,
  case when m.show_injury_date or m.id = auth.uid() then m.injury_date_precision end as injury_date_precision,
  m.region,
  -- The age only where its member shows it, or to themselves (2026-12-22).
  case when m.show_age or m.id = auth.uid()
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
     where viewer.id = auth.uid() and viewer.status = 'active'
  )
  and not exists (
    select 1 from public.member_blocks b
     where (b.blocker_id = auth.uid() and b.blocked_id = m.id)
        or (b.blocker_id = m.id and b.blocked_id = auth.uid())
  );

-- -------------------------------------------------------- home_first_cards --
-- As 20261217150000, with show_age in the member's own row.
create or replace function public.home_first_cards()
returns jsonb
language plpgsql stable security invoker
set search_path = ''
set plan_cache_mode = force_generic_plan
as $$
declare
  cards jsonb;
  viewer jsonb;
begin
  select to_jsonb(m) into viewer from (
    select id, status, is_admin, display_name, username, type, photo_path, photo_alt, city,
           state, zip, level_range, exact_level, injury_type, condition_name, completeness,
           injury_date, injury_date_precision, show_injury_date, birth_date, show_age, created_at,
           show_in_browse, show_on_map, wants_to_mentor, gender, languages, bio, how_injured,
           topics, marital_status, has_children, children_when, independence, employment,
           education, education_when, field_of_work, interests, self_care, detail, declined,
           other_organizations, sports_equipment, grants
    from public.members where id = (select auth.uid())
  ) m;
  if viewer is null or viewer->>'status' is distinct from 'active' then
    return jsonb_build_object('member', viewer, 'cards', null);
  end if;
  with picked as materialized (
    select r.topic_id, (r.ord - 1)::integer as ord, '[]'::jsonb as previews
    from private.home_first_topic_ids()
      with ordinality as r(topic_id, ord)
  ),
  topics as materialized (
    select k.ord, k.previews, t.id, t.room_id, t.title, t.author_id, t.created_at,
      t.last_post_at, t.reply_count, t.is_question,
      jsonb_build_object(
        'id', room.id, 'name', room.name, 'description', room.description,
        'category', room.category, 'icon', room.icon, 'sort_order', room.sort_order,
        'opened_at', room.opened_at, 'show_in_home', room.show_in_home,
        'created_by', room.created_by) as room
    from picked k
    join public.chat_topics t on t.id = k.topic_id
    join public.chat_rooms room on room.id = t.room_id
      and room.show_in_home and room.opened_at is not null
  ),
  -- The first post the reader may see, as before.
  openings as materialized (
    select tp.id as topic_id,
      jsonb_build_object(
        'id', f.id, 'topic_id', f.topic_id, 'author_id', f.author_id,
        'body', f.body, 'attachments', f.attachments,
        'created_at', f.created_at, 'removed_at', f.removed_at,
        'removed_by_admin', f.removed_by_admin, 'edited_at', f.edited_at,
        'reply_to', f.reply_to, 'link_preview', f.link_preview,
        'anonymous', f.anonymous, 'by_asker', f.by_asker,
        -- Whose name the card shows in place of a writer (20261201160000).
        'organization_author_id', f.organization_author_id) as body
    from topics tp
    cross join lateral (
      select f.* from public.chat_posts f
       where f.topic_id = tp.id
       order by f.created_at, f.id
       limit 1
    ) f
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', tp.id,
        'room_id', tp.room_id,
        'room', tp.room,
        'title', tp.title,
        'author_id', tp.author_id,
        'created_at', tp.created_at,
        'last_post_at', tp.last_post_at,
        'reply_count', tp.reply_count,
        'is_question', tp.is_question,
        'ord', tp.ord,
        'previews', tp.previews,
        'author', to_jsonb(au),
        'replies', '[]'::jsonb,
        'opening',
          case
            when o.topic_id is null then '[]'::jsonb
            else jsonb_build_array(o.body)
          end
      )
      order by tp.ord
    ),
    '[]'::jsonb
  )
  into cards
  from topics tp
  -- Keep the security-barrier view lookup scoped to these authors.
  left join lateral (
    select a.* from public.chat_authors a where a.id = tp.author_id limit 1
  ) au on true
  left join openings o on o.topic_id = tp.id;
  return jsonb_build_object('member', viewer, 'cards', cards);
end;
$$;

revoke all on function public.home_first_cards() from public, anon;
grant execute on function public.home_first_cards() to authenticated;
