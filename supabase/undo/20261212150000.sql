-- Undo for 20261212150000_room_counts_read_each_table_once.sql: the view as
-- 20261118170000 left it, a subquery for each count of each room. Same seven
-- columns, so "create or replace" keeps its owner and grants
-- (20261003020000, 20261020000000); security_barrier is said again.

create or replace view public.chat_room_stats with (security_barrier = true) as
select
  r.id as room_id,
  (select count(*) from public.chat_topics t where t.room_id = r.id) as topic_count,
  (
    select count(*)
    from public.chat_posts p
    join public.chat_topics t on t.id = p.topic_id
    where t.room_id = r.id and p.removed_at is null
  ) as post_count,
  (select count(*) from public.chat_room_members m where m.room_id = r.id) as member_count,
  (select count(*) from public.chat_topics t where t.room_id = r.id and t.is_question) as question_count,
  (select coalesce(sum(t.reply_count), 0)::bigint from public.chat_topics t where t.room_id = r.id) as reply_count,
  (
    -- One row for each post and member who saw it, however they did.
    select count(*)
    from (
      select t.id, tr.member_id
        from public.chat_topics t
        join public.chat_topic_reads tr on tr.topic_id = t.id
       where t.room_id = r.id and tr.member_id is distinct from t.author_id
      union
      select t.id, s.member_id
        from public.chat_topics t
        join public.chat_posts p on p.topic_id = t.id
        join public.chat_post_views s on s.post_id = p.id
       where t.room_id = r.id and s.member_id is distinct from t.author_id
      union
      select t.id, l.member_id
        from public.chat_topics t
        join public.chat_posts p on p.topic_id = t.id
        join public.chat_post_likes l on l.post_id = p.id
       where t.room_id = r.id and l.member_id is distinct from t.author_id
      union
      select t.id, x.member_id
        from public.chat_topics t
        join public.chat_posts p on p.topic_id = t.id
        join public.chat_post_reactions x on x.target_id = p.id
       where t.room_id = r.id and x.member_id is distinct from t.author_id
    ) seen
  ) as view_count,
  (select max(t.last_post_at) from public.chat_topics t where t.room_id = r.id) as last_activity_at
from public.chat_rooms r
-- The view's own gate; see 20260918050000.
where public.chat_room_is_readable(r.id);

comment on view public.chat_room_stats is
  'Counts for each room its reader may see: posts (topic_count), questions, replies, views and the last activity. Never names. See 20261118170000.';
