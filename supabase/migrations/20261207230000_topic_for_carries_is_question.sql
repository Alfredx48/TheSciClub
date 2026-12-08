-- ============================================================================
-- chat_topic_for carries is_question
-- ============================================================================
-- Opening a topic page read `chat_topic_for(topic)` and then made a second
-- request to `chat_topics?select=is_question` just for the boolean that picks
-- "Answer question" / "Reply to this question" vs "Reply to this post".
--
-- `create or replace` cannot change a function's `returns table(...)`, so
-- drop and recreate `public.chat_topic_for(uuid)` with `is_question boolean`
-- added as the last column. Every existing column stays in the same order with
-- the same type, grants, `security definer`, and `search_path = ''`, so older
-- clients ignore the extra field and keep working.
--
-- Undo: supabase/undo/20261207230000.sql.
-- ============================================================================

drop function public.chat_topic_for(uuid);

create function public.chat_topic_for(topic uuid)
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
  is_question boolean
)
language sql
stable security definer
set search_path = ''
as $$
  with hidden as (select private.my_hidden_member_ids() as ids)
  select
    t.id,
    t.room_id,
    t.title,
    t.author_id,
    t.created_at,
    t.last_post_at,
    t.reply_count,
    (select count(distinct v.member_id) from (
       select tr.member_id from public.chat_topic_reads tr where tr.topic_id = t.id
       union all
       select s.member_id from public.chat_post_views s
         join public.chat_posts p on p.id = s.post_id where p.topic_id = t.id
       union all
       select l.member_id from public.chat_post_likes l
         join public.chat_posts p on p.id = l.post_id where p.topic_id = t.id
       union all
       select x.member_id from public.chat_post_reactions x
         join public.chat_posts p on p.id = x.target_id where p.topic_id = t.id
     ) v
     where v.member_id is distinct from t.author_id) as view_count,
    t.last_post_at > coalesce(
      (select r.last_read_at from public.chat_topic_reads r
        where r.topic_id = t.id and r.member_id = auth.uid()),
      '-infinity'::timestamptz
    ) as unread,
    (
      select coalesce(array_agg(s.author_id order by s.first_at), '{}'::uuid[])
      from (
        select p.author_id, min(p.created_at) as first_at
        from public.chat_posts p
        where p.topic_id = t.id and p.author_id is not null and p.removed_at is null
          and not (p.author_id = any (hidden.ids))
        group by p.author_id
        order by min(p.created_at)
        limit 4
      ) s
    ) as participant_ids,
    t.is_question
  from public.chat_topics t
  cross join hidden
  where t.id = topic
    -- Definer: the only thing between a member and a closed room.
    and public.chat_room_is_readable(t.room_id)
    and not coalesce(t.author_id = any (hidden.ids), false)
    and not (t.anonymous and t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]));
$$;

comment on function public.chat_topic_for(uuid) is
  'One topic as chat_topics_for(room) returns it, under the same rules, plus is_question (20261207230000).';

revoke all on function public.chat_topic_for(uuid) from public, anon;
grant execute on function public.chat_topic_for(uuid) to authenticated, service_role;
