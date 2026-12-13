-- ============================================================================
-- A room's counts read each table once, not once for every room
-- ============================================================================
-- chat_room_stats (20261118170000) worked out every count with a subquery per
-- room. The view count, a union over reads, post views, likes and reactions,
-- scanned all four tables whole for each room, so the rooms list did that
-- fifteen times over. Measured locally on made-up data (4,000 posts, 38,000
-- replies, 70,000 reads, 490,000 post views, 157,000 likes, 100,000
-- reactions), the whole list went from about 910 ms to 490 ms; on a tenth of
-- that, from 60 ms to 22 ms.
--
-- Here each count is one grouped pass over its table, joined to the rooms by
-- room_id. Asked for one room (a room's own page, room_id = ...), the room is
-- pushed into each pass, as before; that read costs about the same (a few ms
-- more at the larger size).
--
-- Nothing a reader sees changes:
--   * the same seven columns, in the same order, of the same types;
--   * the same numbers: a member counts once for a post however they saw it,
--     its author never ("is distinct from", so an anonymous post's views are
--     counted as before), removed replies left out of post_count only;
--   * a room with no posts reads 0 and a null last_activity_at, as before;
--   * the same gate, public.chat_room_is_readable(r.id), and the same
--     security_barrier, so a closed room is in nobody's list but an
--     administrator's. Counts and never names.
-- "create or replace view" keeps the view's owner and grants.
--
-- Probe: supabase/tests/room-counts.sql (unchanged numbers).
-- Undo:  supabase/undo/20261212150000.sql.
-- ============================================================================

create or replace view public.chat_room_stats with (security_barrier = true) as
select
  r.id as room_id,
  coalesce(tc.topic_count, 0)::bigint as topic_count,
  coalesce(pc.post_count, 0)::bigint as post_count,
  coalesce(mc.member_count, 0)::bigint as member_count,
  coalesce(tc.question_count, 0)::bigint as question_count,
  coalesce(tc.reply_count, 0)::bigint as reply_count,
  coalesce(vc.view_count, 0)::bigint as view_count,
  tc.last_activity_at
from public.chat_rooms r
left join (
  select t.room_id,
         count(*) as topic_count,
         count(*) filter (where t.is_question) as question_count,
         sum(t.reply_count) as reply_count,
         max(t.last_post_at) as last_activity_at
    from public.chat_topics t
   group by t.room_id
) tc on tc.room_id = r.id
left join (
  select t.room_id, count(*) as post_count
    from public.chat_posts p
    join public.chat_topics t on t.id = p.topic_id
   where p.removed_at is null
   group by t.room_id
) pc on pc.room_id = r.id
left join (
  select m.room_id, count(*) as member_count
    from public.chat_room_members m
   group by m.room_id
) mc on mc.room_id = r.id
left join (
  -- One row for each post and member who saw it, however they did. The post
  -- and member come first so the union sorts on them, not on the room's name;
  -- the room comes along so a read of one room is pushed into each arm.
  select seen.room_id, count(*) as view_count
    from (
      select t.id, tr.member_id, t.room_id
        from public.chat_topics t
        join public.chat_topic_reads tr on tr.topic_id = t.id
       where tr.member_id is distinct from t.author_id
      union
      select t.id, s.member_id, t.room_id
        from public.chat_topics t
        join public.chat_posts p on p.topic_id = t.id
        join public.chat_post_views s on s.post_id = p.id
       where s.member_id is distinct from t.author_id
      union
      select t.id, l.member_id, t.room_id
        from public.chat_topics t
        join public.chat_posts p on p.topic_id = t.id
        join public.chat_post_likes l on l.post_id = p.id
       where l.member_id is distinct from t.author_id
      union
      select t.id, x.member_id, t.room_id
        from public.chat_topics t
        join public.chat_posts p on p.topic_id = t.id
        join public.chat_post_reactions x on x.target_id = p.id
       where x.member_id is distinct from t.author_id
    ) seen
   group by seen.room_id
) vc on vc.room_id = r.id
-- The view's own gate; see 20260918050000.
where public.chat_room_is_readable(r.id);

comment on view public.chat_room_stats is
  'Counts for each room its reader may see: posts (topic_count), questions, replies, views and the last activity. Never names. See 20261118170000 and 20261212150000.';
