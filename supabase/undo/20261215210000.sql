-- Undo 20261215210000_a_posts_numbers_read_the_kept_totals.sql: chat_post_numbers
-- counts from the source tables again, as 20261213100000 made it. The same
-- numbers, read more slowly.

create or replace function public.chat_post_numbers(post_ids uuid[])
returns table(
  post_id uuid,
  score integer,
  my_vote smallint,
  boost integer,
  views bigint,
  seen boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select auth.uid() as id,
           public.is_admin() as admin,
           public.my_readable_room_ids() as rooms
  ),
  posts as materialized (
    select p.id, p.topic_id, p.author_id, p.created_at, p.removed_at
      from public.chat_posts p
      join public.chat_topics t on t.id = p.topic_id
      cross join me
     where p.id = any(post_ids[1:1000])
       and t.room_id = any(me.rooms)
  ),
  likes as materialized (
    select l.post_id,
           count(*)::integer as cnt,
           bool_or(l.member_id = (select id from me)) as mine
      from public.chat_post_likes l
      join posts p on p.id = l.post_id
     group by l.post_id
  ),
  downs as materialized (
    select d.post_id,
           count(*)::integer as cnt,
           bool_or(d.member_id = (select id from me)) as mine
      from public.chat_post_downvotes d
      join posts p on p.id = d.post_id
     group by d.post_id
  ),
  boosts as materialized (
    select distinct b.post_id
      from public.chat_post_boosts b
      join posts p on p.id = b.post_id
     where (select admin from me)
       and b.boosted_at > now() - interval '14 days'
  ),
  -- Each counted once for the whole topic: unmaterialized, the planner ran
  -- this union again for every post (152 times for a 150-post topic).
  viewers as (
    select p.id as post_id, r.member_id
      from posts p
      join public.chat_topic_reads r on r.topic_id = p.topic_id and r.last_read_at >= p.created_at
    union
    select s.post_id, s.member_id from public.chat_post_views s join posts p on p.id = s.post_id
    union
    select l.post_id, l.member_id from public.chat_post_likes l join posts p on p.id = l.post_id
    union
    select x.target_id, x.member_id from public.chat_post_reactions x join posts p on p.id = x.target_id
  ),
  counted as materialized (
    select v.post_id,
           count(*) filter (where v.member_id is distinct from p.author_id) as views,
           bool_or(v.member_id = (select id from me)) as mine
      from viewers v
      join posts p on p.id = v.post_id
     group by v.post_id
  )
  select p.id,
         (coalesce(l.cnt, 0) - coalesce(d.cnt, 0))::integer,
         case
           when coalesce(l.mine, false) then 1
           when coalesce(d.mine, false) then -1
           else 0
         end::smallint,
         case
           when (select admin from me) then case when b.post_id is not null then 10 else 0 end
         end,
         case when p.removed_at is null then coalesce(c.views, 0) end,
         p.author_id is not distinct from (select id from me) or coalesce(c.mine, false)
    from posts p
    left join likes l on l.post_id = p.id
    left join downs d on d.post_id = p.id
    left join boosts b on b.post_id = p.id
    left join counted c on c.post_id = p.id;
$$;
comment on function public.chat_post_numbers(uuid[]) is
  'Each post''s score, the reader''s vote, an administrator''s boost, its view count and whether the reader is counted. Counts only.';
revoke all on function public.chat_post_numbers(uuid[]) from public, anon;
grant execute on function public.chat_post_numbers(uuid[]) to authenticated, service_role;
