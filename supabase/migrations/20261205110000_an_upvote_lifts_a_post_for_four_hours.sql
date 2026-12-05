-- ============================================================================
-- An upvote lifts a post for four hours, not forever
-- ============================================================================
-- 2026-12-05, of a post from weeks before at the top of Home: "Upvotes should
-- only be active for four hours after being upvoted. Not forever."
--
-- private.chat_topic_rank (20261119120000's): a vote on a topic's opening post
-- still moves it 4 hours newer, at most 48, but only while the vote is under 4
-- hours old. Downvotes count only as long, so an old downvote does not cancel
-- a new upvote. In hours, larger first:
--   the later of the topic's last activity and its boost
--   + 4 a vote made in the last 4 hours on its opening post: upvotes not the
--     author's own, less downvotes; below 0 counts as 0; at most 48.
-- A post's score, Most upvotes and everything else that counts votes are
-- unchanged: only the order by Default ranking forgets a vote.
--
-- Same signature; chat_topics_ranked and home_topics_ranked call it as they
-- did. Nothing for an app to know.
--
-- Probe: supabase/tests/a-ranking-for-home-and-rooms.sql.
-- Undo: supabase/undo/20261205110000.sql.
-- ============================================================================

create or replace function private.chat_topic_rank(topic uuid, viewer uuid)
returns double precision
language sql
stable
security definer
set search_path = ''
as $$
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
$$;

comment on function private.chat_topic_rank(uuid, uuid) is
  'A topic''s place, the same for every member: the later of its last activity and an administrator''s boost of its opening post, in hours, plus 4 a vote made in the last 4 hours (at most 48). viewer is unused (20261205110000).';
