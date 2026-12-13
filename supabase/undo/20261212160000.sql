-- Undo for 20261212160000_home_keeps_shared_post_totals.sql: the readers as
-- 20261210030000 and 20261205110000 left them, counting votes, boosts and
-- openings on every read; then the triggers, upkeep functions and tables go.
-- Run supabase/undo/20261212161000.sql first: home_feed calls
-- private.home_post_engagement until it is undone.

CREATE OR REPLACE FUNCTION private.chat_post_score(post uuid)
 RETURNS integer
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when post is null then 0 else (
      (select count(*) from public.chat_post_likes l where l.post_id = post)
    - (select count(*) from public.chat_post_downvotes d where d.post_id = post)
  )::integer end;
$function$

;

CREATE OR REPLACE FUNCTION private.chat_topic_rank(topic uuid, viewer uuid)
 RETURNS double precision
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with t as (
    select x.id, x.author_id, x.last_post_at,
      (select case when p.removed_at is null then p.id end
         from public.chat_posts p where p.topic_id = x.id
        order by p.created_at, p.id limit 1) as opening_id
    from public.chat_topics x
    where x.id = topic
  )
  select extract(epoch from greatest(
        t.last_post_at,
        (select max(b.boosted_at) from public.chat_post_boosts b where b.post_id = t.opening_id)
      )) / 3600
    + 4 * least(greatest(coalesce(
        (select count(*) from public.chat_post_likes l
          where l.post_id = t.opening_id and l.member_id is distinct from t.author_id
            and l.liked_at > now() - interval '4 hours')
      - (select count(*) from public.chat_post_downvotes d
          where d.post_id = t.opening_id
            and d.downvoted_at > now() - interval '4 hours'),
      0), 0), 12)
  from t;
$function$

;

CREATE OR REPLACE FUNCTION public.chat_post_scores(post_ids uuid[])
 RETURNS TABLE(post_id uuid, score integer, my_vote smallint, boost integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with me as materialized (
    select auth.uid() as id,
           public.is_admin() as admin,
           public.my_readable_room_ids() as rooms
  ),
  posts as materialized (
    select p.id
      from public.chat_posts p
      join public.chat_topics t on t.id = p.topic_id
      cross join me
     where p.id = any(post_ids[1:1000])
       and t.room_id = any(me.rooms)
  ),
  likes as (
    select l.post_id,
           count(*)::integer as cnt,
           bool_or(l.member_id = (select id from me)) as mine
      from public.chat_post_likes l
      join posts p on p.id = l.post_id
     group by l.post_id
  ),
  downs as (
    select d.post_id,
           count(*)::integer as cnt,
           bool_or(d.member_id = (select id from me)) as mine
      from public.chat_post_downvotes d
      join posts p on p.id = d.post_id
     group by d.post_id
  ),
  boosts as (
    select distinct b.post_id
      from public.chat_post_boosts b
      join posts p on p.id = b.post_id
     where (select admin from me)
       and b.boosted_at > now() - interval '14 days'
  )
  select p.id as post_id,
         (coalesce(l.cnt, 0) - coalesce(d.cnt, 0))::integer as score,
         case
           when coalesce(l.mine, false) then 1
           when coalesce(d.mine, false) then -1
           else 0
         end::smallint as my_vote,
         case
           when (select admin from me) then case when b.post_id is not null then 10 else 0 end
         end as boost
    from posts p
    left join likes l on l.post_id = p.id
    left join downs d on d.post_id = p.id
    left join boosts b on b.post_id = p.id;
$function$

;

CREATE OR REPLACE FUNCTION public.home_topics_ranked(max_rows integer DEFAULT 40)
 RETURNS TABLE(topic_id uuid, rank double precision, previews jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
           case when op.removed_at is null then op.id end as opening_id
      from candidates c
      left join lateral (
        select p.id, p.removed_at
          from public.chat_posts p
         where p.topic_id = c.id
         order by p.created_at, p.id
         limit 1
      ) op on true
  ),
  opening_boosts as (
    select b.post_id, max(b.boosted_at) as boosted_at
      from public.chat_post_boosts b
      join openings o on o.opening_id = b.post_id
     group by b.post_id
  ),
  opening_likes as (
    select l.post_id, count(*) as cnt
      from public.chat_post_likes l
      join openings o on o.opening_id = l.post_id
     where l.member_id is distinct from o.author_id
       and l.liked_at > now() - interval '4 hours'
     group by l.post_id
  ),
  opening_downs as (
    select d.post_id, count(*) as cnt
      from public.chat_post_downvotes d
      join openings o on o.opening_id = d.post_id
     where d.downvoted_at > now() - interval '4 hours'
     group by d.post_id
  ),
  ranked as materialized (
    select o.topic_id as id, o.last_post_at,
           (extract(epoch from greatest(o.last_post_at, ob.boosted_at)) / 3600.0
            + 4 * least(greatest(coalesce(ol.cnt, 0) - coalesce(od.cnt, 0), 0), 12))::double precision as rank
      from openings o
      left join opening_boosts ob on ob.post_id = o.opening_id
      left join opening_likes ol on ol.post_id = o.opening_id
      left join opening_downs od on od.post_id = o.opening_id
     order by rank desc, o.last_post_at desc, o.topic_id desc
     limit least(greatest(coalesce(max_rows, 40), 1), 100)
  ),
  reply_rows as materialized (
    select r.id as topic_id, p.id, p.created_at, p.author_id
      from ranked r
      cross join me
      join public.chat_posts p on p.topic_id = r.id
      cross join lateral (
        select f.id from public.chat_posts f where f.topic_id = r.id
         order by f.created_at, f.id limit 1
      ) opening
     where p.removed_at is null
       and (p.reply_to is null or p.reply_to = opening.id)
       and p.id <> opening.id
       and not coalesce(p.author_id = any(me.hidden), false)
       and not (p.anonymous and p.id = any(me.hidden_anon_posts))
  ),
  reply_likes as (
    select l.post_id, count(*)::integer as cnt
      from public.chat_post_likes l
      join reply_rows r on r.id = l.post_id
     group by l.post_id
  ),
  reply_downs as (
    select d.post_id, count(*)::integer as cnt
      from public.chat_post_downvotes d
      join reply_rows r on r.id = d.post_id
     group by d.post_id
  ),
  scored as materialized (
    select r.topic_id, r.id, r.created_at, r.author_id,
           (coalesce(rl.cnt, 0) - coalesce(rd.cnt, 0))::integer as score,
           false as unread
      from reply_rows r
      left join reply_likes rl on rl.post_id = r.id
      left join reply_downs rd on rd.post_id = r.id
     where coalesce(rl.cnt, 0) - coalesce(rd.cnt, 0) >= 0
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
$function$

;

comment on function private.chat_topic_rank(uuid, uuid) is
  'A topic''s place, the same for every member: the later of its last activity and an administrator''s boost of its opening post, in hours, plus 4 a vote made in the last 4 hours (at most 48). viewer is unused (20261205110000).';

revoke all on function public.chat_post_scores(uuid[]) from public, anon;
grant execute on function public.chat_post_scores(uuid[]) to authenticated, service_role;
revoke all on function public.home_topics_ranked(integer) from public, anon;
grant execute on function public.home_topics_ranked(integer) to authenticated;

drop function if exists private.home_post_engagement(uuid[]);

drop trigger if exists chat_post_likes_home_totals on public.chat_post_likes;
drop trigger if exists chat_post_downvotes_home_totals on public.chat_post_downvotes;
drop trigger if exists chat_post_boosts_home_totals on public.chat_post_boosts;
drop trigger if exists chat_post_reactions_home_totals on public.chat_post_reactions;
drop trigger if exists chat_posts_home_opening_new on public.chat_posts;
drop trigger if exists chat_posts_home_opening_moved on public.chat_posts;
drop trigger if exists chat_posts_home_opening_gone on public.chat_posts;

drop function if exists private.home_totals_drift();
drop function if exists private.home_totals_rebuild();
drop function if exists private.home_opening_keep();
drop function if exists private.home_opening_refresh(uuid);
drop function if exists private.home_reaction_totals_keep();
drop function if exists private.home_boost_totals_keep();
drop function if exists private.home_vote_totals_keep();

drop table if exists private.chat_topic_openings;
drop table if exists private.chat_post_reaction_totals;
drop table if exists private.chat_post_engagement;

notify pgrst, 'reload schema';
