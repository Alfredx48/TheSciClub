-- ============================================================================
-- A topic's post numbers read the kept totals
-- ============================================================================
-- chat_post_numbers (20261213100000) counted each post's likes, downvotes and
-- viewers from the source tables (topic reads, post views, likes, reactions)
-- every time a topic opened. Since 20261212160000 and 20261212220000 those
-- counts are kept by triggers, and chat_post_scores and
-- chat_post_view_counts read them:
--   * private.chat_post_engagement   likes, downvotes and the last boost
--   * private.chat_post_view_shards  each post's viewers, its author left out
--   * private.chat_post_seen         each post and member who saw it
-- Here chat_post_numbers reads them too. A 150-post topic on the test project,
-- asked as a member: chat_post_numbers 9 ms a call before, 4 ms after;
-- chat_topic_open, which calls it, 25 ms before, 20 ms after; the same rows.
--
-- Nothing a reader sees changes: the same arguments, columns, grants and
-- numbers, the same posts (only those in a room the reader may read), counts
-- and never names. The reader's own vote is still read from their own like or
-- downvote, as chat_post_scores reads it.
--
-- Probe: supabase/tests/a-topic-opens-in-one-call.sql
-- Undo:  supabase/undo/20261215210000.sql
-- ============================================================================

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
    select p.id, p.author_id, p.removed_at
      from public.chat_posts p
      join public.chat_topics t on t.id = p.topic_id
      cross join me
     where p.id = any(post_ids[1:1000])
       and t.room_id = any(me.rooms)
  )
  select p.id,
         coalesce(e.likes - e.downvotes, 0)::integer,
         case
           when exists (select 1 from public.chat_post_likes l
                         where l.post_id = p.id and l.member_id = (select id from me)) then 1
           when exists (select 1 from public.chat_post_downvotes d
                         where d.post_id = p.id and d.member_id = (select id from me)) then -1
           else 0
         end::smallint,
         case
           when (select admin from me) then
             case when e.boosted_at > now() - interval '14 days' then 10 else 0 end
         end,
         case when p.removed_at is null then
           coalesce((select sum(s.view_count) from private.chat_post_view_shards s
                      where s.post_id = p.id), 0)::bigint
         end,
         p.author_id is not distinct from (select id from me)
           or exists (select 1 from private.chat_post_seen x
                       where x.post_id = p.id and x.member_id = (select id from me))
    from posts p
    left join private.chat_post_engagement e on e.post_id = p.id;
$$;
comment on function public.chat_post_numbers(uuid[]) is
  'Each post''s score, the reader''s vote, an administrator''s boost, its view count and whether the reader is counted, from the kept totals. Counts only.';
revoke all on function public.chat_post_numbers(uuid[]) from public, anon;
grant execute on function public.chat_post_numbers(uuid[]) to authenticated, service_role;
