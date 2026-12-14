-- ============================================================================
-- A topic opens in one call, and its posts carry their numbers
-- ============================================================================
-- Opening a topic asked five questions in three rounds: chat_topic_for (the
-- topic), the reader's chat_topic_reads row and chat_topic_viewed_by_me in the
-- first; then, once the posts had come, chat_post_scores (one call per hundred
-- posts); then, once the visit was recorded, chat_post_view_counts. Each call
-- costs a trip to the API whatever it does, and the rounds wait on each other.
--
-- 1. chat_post_numbers(post_ids): for each post, in one set-based query,
--      score    likes less downvotes          (as chat_post_scores)
--      my_vote  1, -1 or 0 for the reader     (as chat_post_scores)
--      boost    10 or 0, administrators only  (as chat_post_scores)
--      views    who has seen it, not its author; null once removed
--                                             (as chat_post_view_counts)
--      seen     the reader is already among those views, or wrote it
--    Counts only: who liked, downvoted or viewed never leaves the database.
--    Posts in a room the reader may not read are left out, as
--    chat_post_scores leaves them out. Asked about per post, as a computed
--    field on chat_posts, it doubled the posts' read (150 posts: 93 to 178 ms
--    on the test project); for the whole topic at once it costs a few ms.
--
-- 2. chat_topic_open(topic): chat_topic_for's row, with the reader's own
--    last_read_at (read before this visit moves it), whether the reader is
--    already counted among its viewers, and `numbers`, chat_post_numbers for
--    every post of the topic the reader can see, by post id. It runs as the
--    reader (security invoker), so the posts it counts are exactly the ones
--    their own read of chat_posts returns, and the functions it calls
--    (chat_topic_for, chat_topic_viewed_by_me, chat_post_numbers) apply
--    their own rules: nothing for a topic the reader may not see.
--
-- chat_post_scores, chat_post_view_counts, chat_topic_for and
-- chat_topic_viewed_by_me stay for Home and older apps.
--
-- Probe: supabase/tests/a-topic-opens-in-one-call.sql
-- Undo:  supabase/undo/20261213100000.sql
-- ============================================================================

create function public.chat_post_numbers(post_ids uuid[])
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

create function public.chat_topic_open(topic uuid)
returns table(
  id uuid,
  room_id text,
  title text,
  author_id uuid,
  created_at timestamptz,
  last_post_at timestamptz,
  reply_count integer,
  view_count bigint,
  unread boolean,
  participant_ids uuid[],
  is_question boolean,
  my_last_read_at timestamptz,
  viewed_by_me boolean,
  numbers jsonb
)
language sql
stable
security invoker
set search_path = ''
as $$
  select f.id, f.room_id, f.title, f.author_id, f.created_at, f.last_post_at,
         f.reply_count, f.view_count, f.unread, f.participant_ids, f.is_question,
         (select r.last_read_at from public.chat_topic_reads r
           where r.topic_id = f.id and r.member_id = auth.uid()),
         public.chat_topic_viewed_by_me(f.id),
         (select coalesce(jsonb_object_agg(n.post_id, jsonb_build_object(
                   'score', n.score, 'my_vote', n.my_vote, 'boost', n.boost,
                   'views', n.views, 'seen', n.seen)), '{}'::jsonb)
            from public.chat_post_numbers(array(
                   -- As the reader: the posts their own read returns.
                   select p.id from public.chat_posts p where p.topic_id = f.id
                 )) n)
    from public.chat_topic_for(topic) f;
$$;
comment on function public.chat_topic_open(uuid) is
  'One topic as its page opens it: chat_topic_for, the reader''s last_read_at before this visit, whether they are already a viewer, and each visible post''s numbers.';
revoke all on function public.chat_topic_open(uuid) from public, anon;
grant execute on function public.chat_topic_open(uuid) to authenticated, service_role;
