-- Undo for 20261212170000_room_counts_are_kept_not_counted.sql: the view as
-- 20261212150000 left it, each count one grouped pass over its table, then the
-- triggers, functions and the two private tables that kept the counts. Same
-- eight columns, so "create or replace" keeps the view's owner and grants;
-- security_barrier is said again. Gives the same numbers, so it can be run
-- under a live website.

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

drop trigger if exists chat_topics_room_stats_added on public.chat_topics;
drop trigger if exists chat_topics_room_stats_changed on public.chat_topics;
drop trigger if exists chat_topics_room_stats_removed on public.chat_topics;
drop trigger if exists chat_posts_room_stats_added on public.chat_posts;
drop trigger if exists chat_posts_room_stats_changed on public.chat_posts;
drop trigger if exists chat_posts_room_stats_removed on public.chat_posts;
drop trigger if exists chat_room_members_room_stats on public.chat_room_members;
drop trigger if exists chat_room_members_room_stats_moved on public.chat_room_members;
drop trigger if exists chat_topic_reads_room_stats_added on public.chat_topic_reads;
drop trigger if exists chat_topic_reads_room_stats_removed on public.chat_topic_reads;
drop trigger if exists chat_topic_reads_room_stats_moved on public.chat_topic_reads;
drop trigger if exists chat_post_views_room_stats_added on public.chat_post_views;
drop trigger if exists chat_post_views_room_stats_removed on public.chat_post_views;
drop trigger if exists chat_post_views_room_stats_moved on public.chat_post_views;
drop trigger if exists chat_post_likes_room_stats_added on public.chat_post_likes;
drop trigger if exists chat_post_likes_room_stats_removed on public.chat_post_likes;
drop trigger if exists chat_post_likes_room_stats_moved on public.chat_post_likes;
drop trigger if exists chat_post_reactions_room_stats_added on public.chat_post_reactions;
drop trigger if exists chat_post_reactions_room_stats_removed on public.chat_post_reactions;
drop trigger if exists chat_post_reactions_room_stats_moved on public.chat_post_reactions;

drop function if exists private.chat_room_stats_topic_added();
drop function if exists private.chat_room_stats_topic_changed();
drop function if exists private.chat_room_stats_topic_removed();
drop function if exists private.chat_room_stats_post_added();
drop function if exists private.chat_room_stats_post_changed();
drop function if exists private.chat_room_stats_posts_removed();
drop function if exists private.chat_room_stats_room_member();
drop function if exists private.chat_room_stats_reads_added();
drop function if exists private.chat_room_stats_reads_removed();
drop function if exists private.chat_room_stats_reads_moved();
drop function if exists private.chat_room_stats_post_marks_added();
drop function if exists private.chat_room_stats_post_marks_removed();
drop function if exists private.chat_room_stats_post_marks_moved();
drop function if exists private.chat_room_stats_reactions_added();
drop function if exists private.chat_room_stats_reactions_removed();
drop function if exists private.chat_room_stats_reactions_moved();
drop function if exists private.chat_topic_seen_settle(uuid[], uuid[]);
drop function if exists private.chat_topic_seen_add(uuid[], uuid[]);
drop function if exists private.chat_topic_standing_posts(uuid);
drop function if exists private.chat_topic_view_count(uuid, uuid);
drop function if exists private.chat_topic_seen_by(uuid, uuid);
drop function if exists private.chat_topic_stats_lock(uuid[], boolean);
drop function if exists private.chat_room_stats_add(text[], bigint[], bigint[], bigint[], bigint[], bigint[], bigint[]);
drop function if exists private.chat_room_stat_shard();

drop table if exists private.chat_topic_seen;
drop table if exists private.chat_room_stat_shards;
