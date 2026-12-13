-- Undo for 20261212220000_post_view_counts_are_kept_not_counted.sql: the
-- function as 20261019010000 left it, counting the four ways in on every call,
-- then the triggers, functions and the two private tables that kept the
-- counts. Same arguments and columns, so "create or replace" keeps the
-- function's owner and grants; they are said again. Gives the same numbers, so
-- it can be run under a live website.

create or replace function public.chat_post_view_counts(post_ids uuid[])
returns table (post_id uuid, view_count bigint)
language sql stable security definer set search_path = '' as $$
  select p.id,
    (select count(distinct v.member_id) from (
       select r.member_id from public.chat_topic_reads r
         where r.topic_id = p.topic_id and r.last_read_at >= p.created_at
       union all
       select s.member_id from public.chat_post_views s where s.post_id = p.id
       union all
       select l.member_id from public.chat_post_likes l where l.post_id = p.id
       union all
       select x.member_id from public.chat_post_reactions x where x.target_id = p.id
     ) v
     where v.member_id is distinct from p.author_id)
  from public.chat_posts p
  join public.chat_topics t on t.id = p.topic_id
  where p.id = any(post_ids)
    and p.removed_at is null
    and public.chat_room_is_readable(t.room_id);
$$;
revoke all on function public.chat_post_view_counts(uuid[]) from public, anon;
grant execute on function public.chat_post_view_counts(uuid[]) to authenticated;
comment on function public.chat_post_view_counts(uuid[]) is null;

drop trigger if exists chat_posts_a_post_views_added on public.chat_posts;
drop trigger if exists chat_posts_post_views_changed on public.chat_posts;
drop trigger if exists chat_topic_reads_post_views_added on public.chat_topic_reads;
drop trigger if exists chat_topic_reads_post_views_removed on public.chat_topic_reads;
drop trigger if exists chat_topic_reads_post_views_changed on public.chat_topic_reads;
drop trigger if exists chat_post_views_post_views_added on public.chat_post_views;
drop trigger if exists chat_post_views_post_views_removed on public.chat_post_views;
drop trigger if exists chat_post_views_post_views_moved on public.chat_post_views;
drop trigger if exists chat_post_likes_post_views_added on public.chat_post_likes;
drop trigger if exists chat_post_likes_post_views_removed on public.chat_post_likes;
drop trigger if exists chat_post_likes_post_views_moved on public.chat_post_likes;
drop trigger if exists chat_post_reactions_post_views_added on public.chat_post_reactions;
drop trigger if exists chat_post_reactions_post_views_removed on public.chat_post_reactions;
drop trigger if exists chat_post_reactions_post_views_moved on public.chat_post_reactions;

drop function if exists private.chat_post_views_post_added();
drop function if exists private.chat_post_views_post_changed();
drop function if exists private.chat_post_views_reads_added();
drop function if exists private.chat_post_views_reads_removed();
drop function if exists private.chat_post_views_reads_changed();
drop function if exists private.chat_post_views_marks_added();
drop function if exists private.chat_post_views_marks_removed();
drop function if exists private.chat_post_views_marks_moved();
drop function if exists private.chat_post_views_reactions_added();
drop function if exists private.chat_post_views_reactions_removed();
drop function if exists private.chat_post_views_reactions_moved();
drop function if exists private.chat_post_seen_settle(uuid[], uuid[]);
drop function if exists private.chat_post_seen_add(uuid[], uuid[]);
drop function if exists private.chat_post_seen_by(uuid, uuid);
drop function if exists private.chat_post_views_add(uuid[], bigint[]);
drop function if exists private.chat_post_views_lock_posts(uuid[], boolean);
drop function if exists private.chat_post_views_lock(uuid[], boolean);

drop table if exists private.chat_post_view_shards;
drop table if exists private.chat_post_seen;
