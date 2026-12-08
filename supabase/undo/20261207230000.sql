-- Undo for 20261207230000_topic_for_carries_is_question.sql: restores
-- public.chat_topic_for(uuid) without the trailing is_question column, keeping
-- the exact grants, security definer, and search_path. Safe under a live
-- website: clients fall back to reading chat_topics.is_question alone when
-- absent.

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
  participant_ids uuid[]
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
    ) as participant_ids
  from public.chat_topics t
  cross join hidden
  where t.id = topic
    -- Definer: the only thing between a member and a closed room.
    and public.chat_room_is_readable(t.room_id)
    and not coalesce(t.author_id = any (hidden.ids), false)
    and not (t.anonymous and t.id = any ((select private.my_hidden_anonymous_topic_ids())::uuid[]));
$$;

comment on function public.chat_topic_for(uuid) is
  'One topic as chat_topics_for(room) returns it, under the same rules.';

revoke all on function public.chat_topic_for(uuid) from public, anon;
grant execute on function public.chat_topic_for(uuid) to authenticated, service_role;
