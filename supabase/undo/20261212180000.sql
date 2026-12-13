create or replace function public.home_topics_shown(
  p_show text default 'all'::text,
  p_sort text default 'ranking'::text,
  max_rows integer default 40
)
returns table(topic_id uuid, ord integer)
language sql
stable
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.home_topics_shown(text, text, integer) from public, anon;
grant execute on function public.home_topics_shown(text, text, integer) to authenticated;

notify pgrst, 'reload schema';

create or replace function private.chat_topic_rank(topic uuid, viewer uuid)
returns double precision
language sql
stable
security definer
set search_path = ''
as $$
  select extract(epoch from greatest(t.last_post_at, e.boosted_at)) / 3600
    + 4 * least(greatest(coalesce(
        case when e.last_voted_at > now() - interval '4 hours' then
            (select count(*) from public.chat_post_likes l
              where l.post_id = o.first_post_id and l.member_id is distinct from t.author_id
                and l.liked_at > now() - interval '4 hours')
          - (select count(*) from public.chat_post_downvotes d
              where d.post_id = o.first_post_id
                and d.downvoted_at > now() - interval '4 hours')
        end,
      0), 0), 12)
  from public.chat_topics t
  left join private.chat_topic_openings o on o.topic_id = t.id and not o.first_removed
  left join private.chat_post_engagement e on e.post_id = o.first_post_id
  where t.id = topic;
$$;

comment on function private.chat_topic_rank(uuid, uuid) is
  'A topic''s place, the same for every member: the later of its last activity and an administrator''s boost of its opening post, in hours, plus 4 a vote made in the last 4 hours (at most 48). viewer is unused (20261205110000). Reads the shared totals (20261212160000).';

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
  openings as materialized (
    select c.id as topic_id, c.author_id, c.last_post_at,
           case when not o.first_removed then o.first_post_id end as opening_id,
           case when not o.first_removed then e.boosted_at end as boosted_at,
           not o.first_removed and e.last_voted_at > now() - interval '4 hours' as recent
      from candidates c
      left join private.chat_topic_openings o on o.topic_id = c.id
      left join private.chat_post_engagement e on e.post_id = o.first_post_id
  ),
  opening_likes as (
    select l.post_id, count(*) as cnt
      from public.chat_post_likes l
      join openings o on o.opening_id = l.post_id and o.recent
     where l.member_id is distinct from o.author_id
       and l.liked_at > now() - interval '4 hours'
     group by l.post_id
  ),
  opening_downs as (
    select d.post_id, count(*) as cnt
      from public.chat_post_downvotes d
      join openings o on o.opening_id = d.post_id and o.recent
     where d.downvoted_at > now() - interval '4 hours'
     group by d.post_id
  ),
  ranked as materialized (
    select o.topic_id as id, o.last_post_at,
           (extract(epoch from greatest(o.last_post_at, o.boosted_at)) / 3600.0
            + 4 * least(greatest(coalesce(ol.cnt, 0) - coalesce(od.cnt, 0), 0), 12))::double precision as rank
      from openings o
      left join opening_likes ol on ol.post_id = o.opening_id
      left join opening_downs od on od.post_id = o.opening_id
     order by rank desc, o.last_post_at desc, o.topic_id desc
     limit least(greatest(coalesce(max_rows, 40), 1), 100)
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

drop trigger keep_home_rank_topic on public.chat_topics;
drop trigger keep_home_rank_opening on private.chat_topic_openings;
drop trigger keep_home_rank_votes on private.chat_post_engagement;
drop function private.keep_home_rank();
drop function private.refresh_home_rank(uuid);
drop function private.home_rank_at(private.home_ranks,timestamptz);
drop table private.home_ranks;
drop index private.home_rank_opening_lookup;
