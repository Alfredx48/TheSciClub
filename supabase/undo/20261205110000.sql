-- Undo for 20261205110000_an_upvote_lifts_a_post_for_four_hours.sql: a vote
-- lifts a post for as long as it stands again (20261119120000's
-- private.chat_topic_rank). Nothing in the website depends on which it is, so
-- this can be run under a live website.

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
          where l.post_id = t.opening_id and l.member_id is distinct from t.author_id)
      - (select count(*) from public.chat_post_downvotes d where d.post_id = t.opening_id),
      0), 0), 12)
  from t;
$$;

comment on function private.chat_topic_rank(uuid, uuid) is
  'A topic''s place, the same for every member: the later of its last activity and an administrator''s boost of its opening post, in hours, plus 4 a vote (at most 48). viewer is unused (20261119120000).';
