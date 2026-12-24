-- The topic lists read what is already kept, and read the block list once.
--
-- chat_topics_ranked (a room, Top), chat_topics_page (a room, newest),
-- chat_topic_for (one topic) and home_topics_shown (Home, any order but the
-- default) return the same rows, columns and order as before. What changes is
-- how they get there:
--
--   * view_count reads private.chat_topic_seen (20261212170000), one row for
--     each topic and member who saw it, kept by triggers in the transaction
--     that writes the read, view, like or reaction. Before, each topic's four
--     tables were joined and counted again. home_topics_shown already did.
--   * `hidden` is materialized. Used once, Postgres folded it into the row
--     filter and read the block list again for every topic or post.
--   * chat_topics_ranked joins private.home_ranks instead of calling
--     private.chat_topic_rank for each topic in the room. That function has
--     read the same row since 20261212180000, so ranks are as fresh as before.
--     The opening post is looked up for the page returned only.
--   * home_topics_shown asks once which rooms the reader may read
--     (public.my_readable_room_ids, the rule chat_room_is_readable has)
--     instead of once for each topic.
--
-- Same arguments and results, so every installed app version keeps working.
-- chat_topics_for, the fallback for a database without these, is left alone:
-- supabase/tests/topic-list-pages.sql compares these functions against it.
--
-- Undo: supabase/undo/20261225020000.sql

CREATE OR REPLACE FUNCTION public.chat_topics_ranked(room text, max_rows integer DEFAULT 40, skip integer DEFAULT 0)
 RETURNS TABLE(id uuid, room_id text, title text, author_id uuid, created_at timestamp with time zone, last_post_at timestamp with time zone, reply_count integer, view_count bigint, unread boolean, participant_ids uuid[], score integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with hidden as materialized (select private.my_hidden_member_ids() as ids),
  topics as materialized (
    -- The rank private.chat_topic_rank gives, read for the whole room at
    -- once. A left join, so a topic is never lost for want of a kept rank.
    select t.*,
      -- No votes in their four hours: base_rank is what home_rank_at gives,
      -- without a call for each topic in the room.
      case when cardinality(r.expires) = 0 then r.base_rank
           else private.home_rank_at(r, now()) end as rank
    from public.chat_topics t
    left join private.home_ranks r on r.topic_id = t.id
    cross join hidden
    where t.room_id = room
      -- Definer: the only thing between a member and a closed room.
      and public.chat_room_is_readable(room)
      and not coalesce(t.author_id = any (hidden.ids), false) and not (t.anonymous and t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]))
  ),
  page as materialized (
    -- The opening post is looked up for the rows returned, not the room.
    select s.*,
      private.chat_post_score((
        select case when p.removed_at is null then p.id end
          from public.chat_posts p where p.topic_id = s.id
         order by p.created_at, p.id limit 1)) as score
    from topics s
    order by s.rank desc, s.last_post_at desc, s.id desc
    offset greatest(coalesce(skip, 0), 0)
    limit least(greatest(coalesce(max_rows, 40), 1), 200)
  )
  select
    t.id,
    t.room_id,
    t.title,
    t.author_id,
    t.created_at,
    t.last_post_at,
    t.reply_count,
    private.chat_topic_view_count(t.id, t.author_id) as view_count,
    t.last_post_at > coalesce(
      (select r.last_read_at from public.chat_topic_reads r
        where r.topic_id = t.id and r.member_id = auth.uid()),
      '-infinity'::timestamptz
    ) as unread,
    (
      select coalesce(array_agg(s.author_id order by s.first_at), '{}'::uuid[])
      from (
        select p.author_id, min(p.created_at) as first_at
        from public.chat_posts p
        where p.topic_id = t.id and p.author_id is not null and p.removed_at is null
          and not (p.author_id = any (hidden.ids))
        group by p.author_id
        order by min(p.created_at)
        limit 4
      ) s
    ) as participant_ids,
    t.score
  from page t
  cross join hidden
  order by t.rank desc, t.last_post_at desc, t.id desc;
$function$;

CREATE OR REPLACE FUNCTION public.chat_topics_page(room text, max_rows integer DEFAULT 40, before_at timestamp with time zone DEFAULT NULL::timestamp with time zone, before_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, room_id text, title text, author_id uuid, created_at timestamp with time zone, last_post_at timestamp with time zone, reply_count integer, view_count bigint, unread boolean, participant_ids uuid[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with hidden as materialized (select private.my_hidden_member_ids() as ids),
  page as materialized (
    select t.*
    from public.chat_topics t
    cross join hidden
    where t.room_id = room
      -- Definer: the only thing between a member and a closed room.
      and public.chat_room_is_readable(room)
      and not coalesce(t.author_id = any (hidden.ids), false) and not (t.anonymous and t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]))
      and (before_at is null
           or t.last_post_at < before_at
           or (t.last_post_at = before_at and t.id < before_id))
    order by t.last_post_at desc, t.id desc
    limit least(greatest(coalesce(max_rows, 40), 1), 200)
  )
  select
    t.id,
    t.room_id,
    t.title,
    t.author_id,
    t.created_at,
    t.last_post_at,
    t.reply_count,
    private.chat_topic_view_count(t.id, t.author_id) as view_count,
    t.last_post_at > coalesce(
      (select r.last_read_at from public.chat_topic_reads r
        where r.topic_id = t.id and r.member_id = auth.uid()),
      '-infinity'::timestamptz
    ) as unread,
    (
      select coalesce(array_agg(s.author_id order by s.first_at), '{}'::uuid[])
      from (
        select p.author_id, min(p.created_at) as first_at
        from public.chat_posts p
        where p.topic_id = t.id and p.author_id is not null and p.removed_at is null
          and not (p.author_id = any (hidden.ids))
        group by p.author_id
        order by min(p.created_at)
        limit 4
      ) s
    ) as participant_ids
  from page t
  cross join hidden
  order by t.last_post_at desc, t.id desc;
$function$;

CREATE OR REPLACE FUNCTION public.chat_topic_for(topic uuid)
 RETURNS TABLE(id uuid, room_id text, title text, author_id uuid, created_at timestamp with time zone, last_post_at timestamp with time zone, reply_count integer, view_count bigint, unread boolean, participant_ids uuid[], is_question boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with hidden as materialized (select private.my_hidden_member_ids() as ids)
  select
    t.id,
    t.room_id,
    t.title,
    t.author_id,
    t.created_at,
    t.last_post_at,
    t.reply_count,
    private.chat_topic_view_count(t.id, t.author_id) as view_count,
    t.last_post_at > coalesce(
      (select r.last_read_at from public.chat_topic_reads r
        where r.topic_id = t.id and r.member_id = auth.uid()),
      '-infinity'::timestamptz
    ) as unread,
    (
      select coalesce(array_agg(s.author_id order by s.first_at), '{}'::uuid[])
      from (
        select p.author_id, min(p.created_at) as first_at
        from public.chat_posts p
        where p.topic_id = t.id and p.author_id is not null and p.removed_at is null
          and not (p.author_id = any (hidden.ids))
        group by p.author_id
        order by min(p.created_at)
        limit 4
      ) s
    ) as participant_ids,
    t.is_question
  from public.chat_topics t
  cross join hidden
  where t.id = topic
    -- Definer: the only thing between a member and a closed room.
    and public.chat_room_is_readable(t.room_id)
    and not coalesce(t.author_id = any (hidden.ids), false)
    and not (t.anonymous and t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]));
$function$;

CREATE OR REPLACE FUNCTION public.home_topics_shown(p_show text DEFAULT 'all'::text, p_sort text DEFAULT 'ranking'::text, max_rows integer DEFAULT 40)
 RETURNS TABLE(topic_id uuid, ord integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with hidden as materialized (select private.my_hidden_member_ids() as ids),
  candidates as materialized (
    select t.id, t.last_post_at, t.created_at, t.author_id, t.reply_count
    from public.chat_topics t
    join public.chat_rooms room on room.id = t.room_id
    cross join hidden
    where room.show_in_home and room.opened_at is not null
      -- Definer: the only thing between a member and a closed room.
      and t.room_id = any ((select public.my_readable_room_ids())::text[])
      and not coalesce(t.author_id = any (hidden.ids), false) and not (t.anonymous and t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]))
      and case p_show
        when 'mine' then t.author_id = auth.uid()
        when 'replied' then exists (
          select 1 from public.chat_posts p
           where p.topic_id = t.id and p.author_id = auth.uid() and p.removed_at is null
             and p.id <> (select f.id from public.chat_posts f where f.topic_id = t.id
                           order by f.created_at, f.id limit 1)
        )
        when 'orgs' then t.author_id is distinct from auth.uid() and exists (
          select 1 from public.organization_follows mine
            join public.organization_follows theirs
              on theirs.organization_id = mine.organization_id
           where mine.member_id = auth.uid() and theirs.member_id = t.author_id
        )
        else true
      end
    -- The newest three hundred by the order asked for; the default order is
    -- worked out among the three hundred last active, as the ranking does.
    order by case when p_sort = 'newest' then t.created_at else t.last_post_at end desc, t.id desc
    limit 300
  ),
  keyed as (
    select c.id,
      case p_sort
        when 'newest' then extract(epoch from c.created_at)
        when 'replies' then extract(epoch from c.last_post_at)
        when 'most_replies' then c.reply_count
        -- As a room's list counts a post's views (20261019000000): the
        -- members who read it, saw it, liked it or reacted, but its author.
        when 'views' then private.chat_topic_view_count(c.id,c.author_id)
        -- Upvotes on the post itself, not on the replies under it.
        when 'upvotes' then (
          select coalesce(max(e.likes), 0) from private.chat_topic_openings o
            join private.chat_post_engagement e on e.post_id = o.first_post_id
           where o.topic_id = c.id
        )
        -- The members who did something under it, each once: replied, voted
        -- either way or reacted, on the post or a reply. Not its author.
        when 'engaged' then (
          select count(distinct e.member_id) from (
            select p.author_id as member_id from public.chat_posts p
             where p.topic_id = c.id and p.removed_at is null
            union all
            select l.member_id from public.chat_post_likes l
              join public.chat_posts p on p.id = l.post_id where p.topic_id = c.id
            union all
            select d.member_id from public.chat_post_downvotes d
              join public.chat_posts p on p.id = d.post_id where p.topic_id = c.id
            union all
            select x.member_id from public.chat_post_reactions x
              join public.chat_posts p on p.id = x.target_id where p.topic_id = c.id
          ) e
          where e.member_id is not null and e.member_id is distinct from c.author_id
        )
        else private.chat_topic_rank(c.id, auth.uid())
      end::double precision as sort_key,
      c.last_post_at
    from candidates c
  )
  select k.id,
    (row_number() over (order by k.sort_key desc, k.last_post_at desc, k.id desc))::integer
  from keyed k
  order by k.sort_key desc, k.last_post_at desc, k.id desc
  limit least(greatest(coalesce(max_rows, 40), 1), 100);
$function$;

revoke all on function public.chat_topics_ranked(text, integer, integer) from public, anon;
grant execute on function public.chat_topics_ranked(text, integer, integer) to authenticated, service_role;
revoke all on function public.chat_topics_page(text, integer, timestamptz, uuid) from public, anon;
grant execute on function public.chat_topics_page(text, integer, timestamptz, uuid) to authenticated, service_role;
revoke all on function public.chat_topic_for(uuid) from public, anon;
grant execute on function public.chat_topic_for(uuid) to authenticated, service_role;
revoke all on function public.home_topics_shown(text, text, integer) from public, anon;
grant execute on function public.home_topics_shown(text, text, integer) to authenticated;
