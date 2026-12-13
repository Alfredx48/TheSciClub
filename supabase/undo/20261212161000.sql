-- Undo for 20261212161000_home_cards_read_shared_post_totals.sql: home_feed
-- and home_topics_shown as 20261207090000 and 20261120100000 left them,
-- reading chat_post_likes and chat_post_reactions directly. Run before
-- supabase/undo/20261212160000.sql, which drops what these stop reading.

CREATE OR REPLACE FUNCTION public.home_feed(p_show text DEFAULT 'all'::text, p_sort text DEFAULT 'ranking'::text, max_rows integer DEFAULT 40)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
  cards as materialized (
    select
      k.ord,
      opening.id as opening_id,
      opening.removed_at as opening_removed_at,
      opening.body as opening_body,
      jsonb_build_object(
        'id', t.id,
        'room_id', t.room_id,
        'room', jsonb_build_object(
          'id', room.id, 'name', room.name, 'description', room.description,
          'category', room.category, 'icon', room.icon, 'sort_order', room.sort_order,
          'opened_at', room.opened_at, 'show_in_home', room.show_in_home,
          'created_by', room.created_by),
        'title', t.title,
        'author_id', t.author_id,
        'created_at', t.created_at,
        'last_post_at', t.last_post_at,
        'reply_count', t.reply_count,
        'is_question', t.is_question,
        'ord', k.ord,
        'previews', k.previews,
        'author', (select to_jsonb(a) from public.chat_authors a where a.id = t.author_id),
        'replies', coalesce((
          select jsonb_agg(
                   jsonb_build_object(
                     'id', p.id, 'topic_id', p.topic_id, 'author_id', p.author_id,
                     'body', p.body, 'attachments', p.attachments,
                     'created_at', p.created_at, 'removed_at', p.removed_at,
                     'removed_by_admin', p.removed_by_admin, 'edited_at', p.edited_at,
                     'reply_to', p.reply_to, 'link_preview', p.link_preview,
                     'anonymous', p.anonymous, 'by_asker', p.by_asker,
                     'author', (select to_jsonb(a) from public.chat_authors a
                                 where a.id = p.author_id))
                   order by p.created_at, p.id)
          from public.chat_posts p
          where p.topic_id = t.id
            and p.removed_at is null
            and case
              when k.previews is not null then
                p.id in (select (x ->> 'id')::uuid from jsonb_array_elements(k.previews) x)
              else
                p.id = (
                  select f.id from public.chat_posts f
                   where f.topic_id = t.id and f.removed_at is null
                     and f.id is distinct from opening.id
                     and (f.reply_to is null or f.reply_to = opening.id)
                   order by f.created_at, f.id limit 1)
            end
        ), '[]'::jsonb)
      ) as card_body
    from picked k
    join public.chat_topics t on t.id = k.topic_id
    join public.chat_rooms room on room.id = t.room_id
      and room.show_in_home and room.opened_at is not null
    left join lateral (
      select f.id, f.removed_at,
        jsonb_build_object(
          'id', f.id, 'topic_id', f.topic_id, 'author_id', f.author_id,
          'body', f.body, 'attachments', f.attachments,
          'created_at', f.created_at, 'removed_at', f.removed_at,
          'removed_by_admin', f.removed_by_admin, 'edited_at', f.edited_at,
          'reply_to', f.reply_to, 'link_preview', f.link_preview,
          'anonymous', f.anonymous, 'by_asker', f.by_asker,
          -- Whose name the card shows in place of a writer (20261201160000).
          'organization_author_id', f.organization_author_id) as body
      from public.chat_posts f
      where f.topic_id = t.id
      order by f.created_at, f.id
      limit 1
    ) opening on true
  ),
  opening_ids as materialized (
    select coalesce(
      array_agg(c.opening_id) filter (where c.opening_id is not null and c.opening_removed_at is null),
      '{}'::uuid[]
    ) as ids
    from cards c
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
  likes as (
    select
      l.post_id,
      count(*)::integer as like_count,
      bool_or(l.member_id = auth.uid()) as my_like
    from opening_ids o
    join public.chat_post_likes l on l.post_id = any(o.ids)
    group by l.post_id
  ),
  reaction_counts as (
    select
      r.target_id as post_id,
      r.emoji,
      count(*)::integer as count,
      bool_or(r.member_id = auth.uid()) as mine
    from opening_ids o
    join public.chat_post_reactions r on r.target_id = any(o.ids)
    where r.emoji is not null
    group by r.target_id, r.emoji
  ),
  reactions as (
    select
      rc.post_id,
      jsonb_agg(
        jsonb_build_object('emoji', rc.emoji, 'count', rc.count)
        order by rc.count desc, rc.emoji
      ) as counts,
      coalesce(
        jsonb_agg(rc.emoji order by rc.emoji) filter (where rc.mine),
        '[]'::jsonb
      ) as mine
    from reaction_counts rc
    group by rc.post_id
  )
  select coalesce(
    jsonb_agg(
      (
        c.card_body || jsonb_build_object(
          'opening',
          case
            when c.opening_id is null then '[]'::jsonb
            when c.opening_removed_at is not null then jsonb_build_array(c.opening_body)
            else jsonb_build_array(
              c.opening_body || jsonb_build_object(
                'score', coalesce(sc.score, 0),
                'my_vote', coalesce(sc.my_vote, 0),
                'boost', sc.boost,
                'view_count', coalesce(vw.view_count, 0),
                'like_count', coalesce(lk.like_count, 0),
                'my_like', coalesce(lk.my_like, false),
                'reaction_counts', coalesce(rx.counts, '[]'::jsonb),
                'my_reactions', coalesce(rx.mine, '[]'::jsonb)
              )
            )
          end
        )
      )
      order by c.ord
    ),
    '[]'::jsonb
  )
  from cards c
  left join scores sc on sc.post_id = c.opening_id
  left join views vw on vw.post_id = c.opening_id
  left join likes lk on lk.post_id = c.opening_id
  left join reactions rx on rx.post_id = c.opening_id;
$function$

;

CREATE OR REPLACE FUNCTION public.home_topics_shown(p_show text DEFAULT 'all'::text, p_sort text DEFAULT 'ranking'::text, max_rows integer DEFAULT 40)
 RETURNS TABLE(topic_id uuid, ord integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with hidden as (select private.my_hidden_member_ids() as ids),
  candidates as materialized (
    select t.id, t.last_post_at, t.created_at, t.author_id, t.reply_count
    from public.chat_topics t
    join public.chat_rooms room on room.id = t.room_id
    cross join hidden
    where room.show_in_home and room.opened_at is not null
      -- Definer: the only thing between a member and a closed room.
      and public.chat_room_is_readable(t.room_id)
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
        when 'views' then (
          select count(distinct v.member_id) from (
            select tr.member_id from public.chat_topic_reads tr where tr.topic_id = c.id
            union all
            select s.member_id from public.chat_post_views s
              join public.chat_posts p on p.id = s.post_id where p.topic_id = c.id
            union all
            select l.member_id from public.chat_post_likes l
              join public.chat_posts p on p.id = l.post_id where p.topic_id = c.id
            union all
            select x.member_id from public.chat_post_reactions x
              join public.chat_posts p on p.id = x.target_id where p.topic_id = c.id
          ) v
          where v.member_id is distinct from c.author_id
        )
        -- Upvotes on the post itself, not on the replies under it.
        when 'upvotes' then (
          select count(*) from public.chat_post_likes l
           where l.post_id = (select f.id from public.chat_posts f where f.topic_id = c.id
                               order by f.created_at, f.id limit 1)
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
$function$

;

revoke all on function public.home_feed(text, text, integer) from public, anon;
grant execute on function public.home_feed(text, text, integer) to authenticated;
revoke all on function public.home_topics_shown(text, text, integer) from public, anon;
grant execute on function public.home_topics_shown(text, text, integer) to authenticated;

notify pgrst, 'reload schema';
