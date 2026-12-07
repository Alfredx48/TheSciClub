-- Home's opening posts bring their scores, view counts, likes and reactions
-- in the same request, so Home no longer follows home_feed with four extra
-- per-post metadata reads.
--
-- Keeps home_feed's exact signature, return type (jsonb) and every existing
-- field (including organization_author_id from 20261201160000), so older app
-- versions and index.html's early fetch keep working unchanged.
--
-- Security: home_feed stays SECURITY INVOKER.
-- - chat_post_scores(ids) and chat_post_view_counts(ids) are called once over
--   all standing opening posts in the feed, reusing their exact security
--   definer rules (room readability, removed posts, admin-only boost,
--   auth.uid() for my_vote).
-- - chat_post_likes and chat_post_reactions are read directly as invoker, so
--   their RLS policies enforce room readability, standing posts (on reactions)
--   and blocked-member hiding, and "my" fields check auth.uid() alone.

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
  likes as (
    select
      l.post_id,
      count(*)::integer as like_count,
      bool_or(l.member_id = auth.uid()) as my_like
    from public.chat_post_likes l
    where l.post_id = any((select ids from opening_ids))
    group by l.post_id
  ),
  reaction_counts as (
    select
      r.target_id as post_id,
      r.emoji,
      count(*)::integer as count,
      bool_or(r.member_id = auth.uid()) as mine
    from public.chat_post_reactions r
    where r.target_id = any((select ids from opening_ids))
      and r.emoji is not null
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
$$;

revoke all on function public.home_feed(text, text, integer) from public, anon;
grant execute on function public.home_feed(text, text, integer) to authenticated;
