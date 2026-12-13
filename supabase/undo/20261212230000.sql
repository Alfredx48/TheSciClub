-- Undo for 20261212230000_home_keeps_reply_preview_candidates.sql:
-- home_topics_ranked as 20261212180000 and home_feed as 20261212161000 left
-- them, then the stored preview candidates and their upkeep go. Run before
-- supabase/undo/20261212210000.sql and the earlier undos.

create or replace function public.home_topics_ranked(max_rows integer default 40)
returns table(topic_id uuid, rank double precision, previews jsonb)
language sql
stable
security definer
set search_path = ''
as $$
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
  scored as materialized (
    select r.id as topic_id, p.id, p.created_at, p.author_id,
           coalesce(e.likes - e.downvotes, 0)::integer as score,
           false as unread
      from ranked r
      cross join me
      join private.chat_topic_openings opening on opening.topic_id = r.id
      join public.chat_posts p on p.topic_id = r.id
      left join private.chat_post_engagement e on e.post_id = p.id
     where p.removed_at is null
       and (p.reply_to is null or p.reply_to = opening.first_post_id)
       and p.id <> opening.first_post_id
       and not coalesce(p.author_id = any(me.hidden), false)
       and not (p.anonymous and p.id = any(me.hidden_anon_posts))
       and coalesce(e.likes - e.downvotes, 0) >= 0
  ),
  picks as (
    select r.id as topic_id, r.rank, r.last_post_at,
      (select s.id from scored s where s.topic_id = r.id and s.score >= 1
        order by s.score desc, s.created_at desc, s.id desc limit 1) as top_id,
      (select s.id from scored s where s.topic_id = r.id and s.unread
        order by s.created_at, s.id limit 1) as unread_id,
      (select s.id from scored s where s.topic_id = r.id
        order by s.created_at desc, s.id desc limit 1) as newest_id
    from ranked r
  ),
  picks2 as (
    select p.*,
      coalesce(
        case when p.unread_id is distinct from p.top_id then p.unread_id end,
        (select s.id from scored s where s.topic_id = p.topic_id
           and s.id is distinct from p.top_id
         order by s.created_at desc, s.id desc limit 1)
      ) as second_id
    from picks p
  ),
  picks3 as (
    select p.*,
      case
        when p.top_id is not null then null
        else (select s.id from scored s where s.topic_id = p.topic_id
                and s.id is distinct from p.second_id
              order by s.created_at desc, s.id desc limit 1)
      end as third_id
    from picks2 p
  )
  select p.topic_id, p.rank,
    coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind) order by x.ord)
               filter (where x.id is not null), '[]'::jsonb)
  from picks3 p
  cross join lateral (values
    (1, p.top_id, 'top'),
    (2, p.second_id, case when p.second_id = p.unread_id then 'unread'
                          when p.second_id = p.newest_id then 'latest' else 'reply' end),
    (3, p.third_id, 'reply')
  ) as x(ord, id, kind)
  group by p.topic_id, p.rank, p.last_post_at
  order by p.rank desc, p.last_post_at desc, p.topic_id desc;
$$;

revoke all on function public.home_topics_ranked(integer) from public, anon;
grant execute on function public.home_topics_ranked(integer) to authenticated;

create or replace function public.home_feed(
  p_show text default 'all'::text,
  p_sort text default 'ranking'::text,
  max_rows integer default 40
)
returns jsonb
language sql
stable
set search_path = ''
as $$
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
                'like_count', coalesce(eg.like_count, 0),
                'my_like', coalesce(eg.my_like, false),
                'reaction_counts', coalesce(eg.reaction_counts, '[]'::jsonb),
                'my_reactions', coalesce(eg.my_reactions, '[]'::jsonb)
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
  left join engagement eg on eg.post_id = c.opening_id;
$$;

revoke all on function public.home_feed(text, text, integer) from public, anon;
grant execute on function public.home_feed(text, text, integer) to authenticated;

drop trigger chat_posts_home_reply_previews_new on public.chat_posts;
drop trigger chat_posts_home_reply_previews_moved on public.chat_posts;
drop trigger chat_posts_home_reply_previews_gone on public.chat_posts;
drop trigger home_reply_previews_opening on private.chat_topic_openings;
drop trigger home_reply_previews_opening_moved on private.chat_topic_openings;
drop trigger home_reply_previews_votes on private.chat_post_engagement;
drop function private.home_reply_previews_drift();
drop function private.home_reply_previews_rebuild();
drop function private.home_reply_previews_keep_votes();
drop function private.home_reply_previews_keep_opening();
drop function private.home_reply_previews_keep_posts();
drop function private.home_reply_previews_refresh(uuid);
drop function private.home_reply_previews_of(uuid[]);
drop table private.home_reply_previews;

notify pgrst, 'reload schema';
