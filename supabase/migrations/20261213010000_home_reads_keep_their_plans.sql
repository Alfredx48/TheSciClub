-- home_topics_ranked and home_feed, as PL/pgSQL running the same queries.
--
-- A SQL-language function's body is planned afresh on every call (Postgres
-- 17 keeps no plan for it), and plan_cache_mode does nothing for it. Each
-- Home read planned home_feed's body (about 2 MB of planner memory: the row
-- rules of chat_topics, chat_rooms and chat_posts are expanded into it three
-- times over, with their InitPlans and subplans) and home_topics_ranked's
-- (another 2 MB), both held until the read ended. Under concurrent reads
-- every connection did this at once.
--
-- PL/pgSQL keeps each prepared query for the life of the connection, and
-- PostgREST reuses connections, so the bodies are planned once per
-- connection. force_generic_plan keeps the plan the SQL functions already ran
-- (parameters as parameters), instead of five custom plans and then a choice.
-- The queries are character for character those of 20261212230000: the same
-- reads, the same order, the same permissions (home_feed still runs as the
-- reader under the row rules; home_topics_ranked is still the definer with
-- its own filters). auth.uid(), the hidden members and now() are still read
-- on every execution, never folded into the kept plan.
--
-- Undo: supabase/undo/20261213010000.sql

-- ------------------------------------------------------------ the ranking
create or replace function public.home_topics_ranked(max_rows integer default 40)
returns table(topic_id uuid, rank double precision, previews jsonb)
language plpgsql
stable
security definer
set search_path = ''
set plan_cache_mode = force_generic_plan
as $$
#variable_conflict use_column
begin
  return query
  with me as materialized (
    select public.my_readable_room_ids() as rooms,
           private.my_hidden_member_ids() as hidden,
           private.my_hidden_anonymous_topic_ids() as hidden_anon_topics,
           private.my_hidden_anonymous_post_ids() as hidden_anon_posts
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
  ),
  ranked as materialized (
    select c.id,c.last_post_at,private.home_rank_at(r,now()) as rank
      from candidates c
      join private.home_ranks r on r.topic_id=c.id
     order by rank desc,c.last_post_at desc,c.id desc
     limit least(greatest(coalesce(max_rows,40),1),100)
  ),
  -- The stored candidates the reader may see.
  stored as materialized (
    select r.id as topic_id, x.list, x.pos, x.post_id
      from ranked r
      join private.home_reply_previews h on h.topic_id = r.id
      cross join me
      cross join lateral (
        select 'r'::text as list, u.pos, u.post_id, u.author_id, u.anon
          from unnest(h.recent_ids, h.recent_authors, h.recent_anon)
               with ordinality as u(post_id, author_id, anon, pos)
        union all
        select 't', u.pos, u.post_id, u.author_id, u.anon
          from unnest(h.top_ids, h.top_authors, h.top_anon)
               with ordinality as u(post_id, author_id, anon, pos)
      ) x
     where not coalesce(x.author_id = any(me.hidden), false)
       and not (x.anon and x.post_id = any(me.hidden_anon_posts))
  ),
  -- Topics the stored lists settle for this reader: a top is left or there
  -- is none, and two recent are left or there are no more.
  settled as materialized (
    select r.id
      from ranked r
      join private.home_reply_previews h on h.topic_id = r.id
     where (h.top_all or exists (
              select 1 from stored s where s.topic_id = r.id and s.list = 't'))
       and (h.recent_all or (
              select count(*) from stored s where s.topic_id = r.id and s.list = 'r') >= 2)
  ),
  scored as materialized (
    select s.topic_id, s.post_id as id,
           case when s.list = 'r' then s.pos end as recent_pos,
           case when s.list = 't' then s.pos end as top_pos
      from stored s
     where s.topic_id in (select id from settled)
    union all
    -- The rest, live, as 20261212180000 did.
    select l.topic_id, l.id,
           row_number() over (partition by l.topic_id
                              order by l.created_at desc, l.id desc),
           case when l.score >= 1 then row_number() over (
             partition by l.topic_id, l.score >= 1
             order by l.score desc, l.created_at desc, l.id desc) end
      from (
        select r.id as topic_id, p.id, p.created_at,
               coalesce(e.likes - e.downvotes, 0)::integer as score
          from ranked r
          cross join me
          join private.chat_topic_openings opening on opening.topic_id = r.id
          join public.chat_posts p on p.topic_id = r.id
          left join private.chat_post_engagement e on e.post_id = p.id
         where r.id not in (select id from settled)
           and p.removed_at is null
           and (p.reply_to is null or p.reply_to = opening.first_post_id)
           and p.id <> opening.first_post_id
           and not coalesce(p.author_id = any(me.hidden), false)
           and not (p.anonymous and p.id = any(me.hidden_anon_posts))
           and coalesce(e.likes - e.downvotes, 0) >= 0
      ) l
  ),
  picks as (
    select r.id as topic_id, r.rank, r.last_post_at,
      (select s.id from scored s where s.topic_id = r.id and s.top_pos is not null
        order by s.top_pos limit 1) as top_id,
      (select s.id from scored s where s.topic_id = r.id and s.recent_pos is not null
        order by s.recent_pos limit 1) as newest_id
    from ranked r
  ),
  picks2 as (
    select p.*,
      (select s.id from scored s where s.topic_id = p.topic_id
          and s.recent_pos is not null and s.id is distinct from p.top_id
        order by s.recent_pos limit 1) as second_id
    from picks p
  ),
  picks3 as (
    select p.*,
      case
        when p.top_id is not null then null
        else (select s.id from scored s where s.topic_id = p.topic_id
                and s.recent_pos is not null and s.id is distinct from p.second_id
              order by s.recent_pos limit 1)
      end as third_id
    from picks2 p
  )
  select p.topic_id, p.rank,
    coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind) order by x.ord)
               filter (where x.id is not null), '[]'::jsonb)
  from picks3 p
  cross join lateral (values
    (1, p.top_id, 'top'),
    (2, p.second_id, case when p.second_id = p.newest_id then 'latest' else 'reply' end),
    (3, p.third_id, 'reply')
  ) as x(ord, id, kind)
  group by p.topic_id, p.rank, p.last_post_at
  order by p.rank desc, p.last_post_at desc, p.topic_id desc;
end;
$$;

revoke all on function public.home_topics_ranked(integer) from public, anon;
grant execute on function public.home_topics_ranked(integer) to authenticated;

-- ------------------------------------------------------------ the cards
create or replace function public.home_feed(
  p_show text default 'all'::text,
  p_sort text default 'ranking'::text,
  max_rows integer default 40
)
returns jsonb
language plpgsql
stable
set search_path = ''
set plan_cache_mode = force_generic_plan
as $$
#variable_conflict use_column
declare
  cards jsonb;
begin
  with picked as materialized (
    -- One of the two, by what was asked for: the other is never run.
    select r.topic_id, (r.ord - 1)::integer as ord, r.previews
    from public.home_topics_ranked(max_rows)
         with ordinality as r(topic_id, rank, previews, ord)
    where coalesce(p_show, 'all') = 'all' and coalesce(p_sort, 'ranking') = 'ranking'
    union all
    select s.topic_id, s.ord, null::jsonb
    from public.home_topics_shown(p_show, p_sort, max_rows) s
    where not (coalesce(p_show, 'all') = 'all' and coalesce(p_sort, 'ranking') = 'ranking')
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
    select tp.id as topic_id, f.id, f.removed_at,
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
  ),
  -- The ranking's previews by id; other orders the first reply.
  replies as materialized (
    select tp.id as topic_id, p.id, p.author_id, p.created_at,
      jsonb_build_object(
        'id', p.id, 'topic_id', p.topic_id, 'author_id', p.author_id,
        'body', p.body, 'attachments', p.attachments,
        'created_at', p.created_at, 'removed_at', p.removed_at,
        'removed_by_admin', p.removed_by_admin, 'edited_at', p.edited_at,
        'reply_to', p.reply_to, 'link_preview', p.link_preview,
        'anonymous', p.anonymous, 'by_asker', p.by_asker) as body
    from topics tp
    left join openings o on o.topic_id = tp.id
    cross join lateral (
      select q.* from jsonb_array_elements(tp.previews) x
        join public.chat_posts q on q.id = (x ->> 'id')::uuid
       where q.topic_id = tp.id and q.removed_at is null
      union all
      (select f.* from public.chat_posts f
        where tp.previews is null
          and f.topic_id = tp.id and f.removed_at is null
          and f.id is distinct from o.id
          and (f.reply_to is null or f.reply_to = o.id)
        order by f.created_at, f.id
        limit 1)
    ) p
  ),
  authors as materialized (
    select coalesce(jsonb_object_agg(a.id::text, to_jsonb(a)), '{}'::jsonb) as by_id
      from public.chat_authors a
     where a.id = any (array(
       select tp.author_id from topics tp where tp.author_id is not null
       union
       select r.author_id from replies r where r.author_id is not null))
  ),
  reply_lists as (
    select r.topic_id,
      jsonb_agg(r.body || jsonb_build_object('author', au.by_id -> r.author_id::text)
                order by r.created_at, r.id) as list
    from replies r
    cross join authors au
    group by r.topic_id
  ),
  opening_ids as materialized (
    select coalesce(array_agg(o.id) filter (where o.removed_at is null), '{}'::uuid[]) as ids
    from openings o
  ),
  scores as (
    select s.post_id, s.score, s.my_vote, s.boost
    from opening_ids o
    cross join lateral public.chat_post_scores(o.ids) s
    where cardinality(o.ids) > 0
  ),
  views as (
    select v.post_id, v.view_count
    from opening_ids o
    cross join lateral public.chat_post_view_counts(o.ids) v
    where cardinality(o.ids) > 0
  ),
  engagement as (
    -- Shared totals less what the reader's hidden members did, as the row
    -- policies on chat_post_likes and chat_post_reactions show them.
    select g.post_id, g.like_count, g.my_like, g.reaction_counts, g.my_reactions
    from opening_ids o
    cross join lateral private.home_post_engagement(o.ids) g
    where cardinality(o.ids) > 0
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
        'author', au.by_id -> tp.author_id::text,
        'replies', coalesce(rl.list, '[]'::jsonb),
        'opening',
          case
            when o.id is null then '[]'::jsonb
            when o.removed_at is not null then jsonb_build_array(o.body)
            else jsonb_build_array(
              o.body || jsonb_build_object(
                'score', coalesce(sc.score, 0),
                'my_vote', coalesce(sc.my_vote, 0),
                'boost', sc.boost,
                'view_count', coalesce(vw.view_count, 0),
                'like_count', coalesce(eg.like_count, 0),
                'my_like', coalesce(eg.my_like, false),
                'reaction_counts', coalesce(eg.reaction_counts, '[]'::jsonb),
                'my_reactions', coalesce(eg.my_reactions, '[]'::jsonb)
              )
            )
          end
      )
      order by tp.ord
    ),
    '[]'::jsonb
  )
  into cards
  from topics tp
  cross join authors au
  left join openings o on o.topic_id = tp.id
  left join reply_lists rl on rl.topic_id = tp.id
  left join scores sc on sc.post_id = o.id
  left join views vw on vw.post_id = o.id
  left join engagement eg on eg.post_id = o.id;
  return cards;
end;
$$;

revoke all on function public.home_feed(text, text, integer) from public, anon;
grant execute on function public.home_feed(text, text, integer) to authenticated;

notify pgrst, 'reload schema';
