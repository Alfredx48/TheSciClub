-- Same candidate visibility and order as home_topics_ranked. Return only IDs
-- and defer picking quoted replies until the full feed. The outer query
-- rechecks topic, room, author and opening visibility with the caller's RLS.
create or replace function private.home_first_topic_ids()
returns setof uuid
language plpgsql stable security definer
set search_path = ''
set plan_cache_mode = force_generic_plan
as $$
begin
  return query
  with me as materialized (
    select public.my_readable_room_ids() as rooms,
           private.my_hidden_member_ids() as hidden,
           private.my_hidden_anonymous_topic_ids() as hidden_anon_topics
  ),
  candidates as materialized (
    select t.id, t.author_id, t.last_post_at
      from public.chat_topics t
      join public.chat_rooms room on room.id = t.room_id
      cross join me
     where room.show_in_home and room.opened_at is not null
       and t.room_id = any(me.rooms)
       and not coalesce(t.author_id = any(me.hidden), false)
       and not (t.anonymous and t.id = any(me.hidden_anon_topics))
     order by t.last_post_at desc, t.id desc
     limit 300
  )
  select c.id
    from candidates c
    join private.home_ranks r on r.topic_id = c.id
   order by case when cardinality(r.expires) = 0 then r.base_rank
                 else private.home_rank_at(r, now()) end desc,
            c.last_post_at desc, c.id desc
   limit 2;
end;
$$;

revoke all on function private.home_first_topic_ids() from public, anon;
grant execute on function private.home_first_topic_ids() to authenticated;

-- Only the signed-in member's own row and the first two ranked openings.
-- Keep invoker RLS on all content. Full replies follow in the ordinary feed.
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
           injury_date, injury_date_precision, show_injury_date, birth_date, created_at,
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
