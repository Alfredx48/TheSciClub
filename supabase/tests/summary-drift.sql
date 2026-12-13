-- Run between stages on the isolated test database. A consistent read-only
-- snapshot checks all shared summaries, including future rank changes.
-- Each nonzero count is a discrepancy. A changed row counts twice.
\set ON_ERROR_STOP on
begin isolation level repeatable read read only;
set local statement_timeout='60s';
with
topic_seen as materialized (
select tr.topic_id, tr.member_id from public.chat_topic_reads tr
union
select p.topic_id, s.member_id
  from public.chat_post_views s join public.chat_posts p on p.id = s.post_id
union
select p.topic_id, l.member_id
  from public.chat_post_likes l join public.chat_posts p on p.id = l.post_id
union
select p.topic_id, x.member_id
  from public.chat_post_reactions x join public.chat_posts p on p.id = x.target_id
),
kept_topic_seen as materialized (
select topic_id,member_id from private.chat_topic_seen
),
post_seen as materialized (
select p.id as post_id, r.member_id
  from public.chat_posts p
  join public.chat_topic_reads r
    on r.topic_id = p.topic_id and r.last_read_at >= p.created_at
union
select s.post_id, s.member_id from public.chat_post_views s
union
select l.post_id, l.member_id from public.chat_post_likes l
union
select x.target_id, x.member_id from public.chat_post_reactions x
),
kept_post_seen as materialized (
select post_id,member_id from private.chat_post_seen
),
post_views as materialized (
select s.post_id, 0, count(*)
  from post_seen s
  join public.chat_posts p on p.id = s.post_id
 where s.member_id is distinct from p.author_id
 group by s.post_id
),
kept_post_views as materialized (
select post_id,0,sum(view_count) from private.chat_post_view_shards group by post_id having sum(view_count)<>0
),
rooms as materialized (
select r.id, 0,
       coalesce(tc.topic_count, 0),
       coalesce(pc.post_count, 0),
       coalesce(mc.member_count, 0),
       coalesce(tc.question_count, 0),
       coalesce(tc.reply_count, 0),
       coalesce(vc.view_count, 0)
  from public.chat_rooms r
  left join (
    select t.room_id,
           count(*) as topic_count,
           count(*) filter (where t.is_question) as question_count,
           sum(t.reply_count) as reply_count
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
    select t.room_id, count(*) as view_count
      from topic_seen s
      join public.chat_topics t on t.id = s.topic_id
     where s.member_id is distinct from t.author_id
     group by t.room_id
  ) vc on vc.room_id = r.id
),
kept_rooms as materialized (
select r.id,0,coalesce(sum(s.topic_count),0), coalesce(sum(s.post_count),0), coalesce(sum(s.member_count),0), coalesce(sum(s.question_count),0), coalesce(sum(s.reply_count),0), coalesce(sum(s.view_count),0) from public.chat_rooms r left join private.chat_room_stat_shards s on s.room_id=r.id group by r.id
),
unread as materialized (
select tm.thread_id,tm.member_id,tm.last_read_at,
  (select count(*) from public.chat_messages m where m.thread_id=tm.thread_id
     and m.created_at>tm.last_read_at and m.author_id is distinct from tm.member_id)
  from public.chat_thread_members tm
),
kept_unread as materialized (
select thread_id,member_id,read_through,unread from private.chat_unread_facts
),
ranks as materialized (
select t.id,base.hours::double precision,
         coalesce(v.ends,'{}'::timestamptz[]),coalesce(v.ranks,'{}'::double precision[])
    from public.chat_topics t
    left join private.chat_topic_openings o on o.topic_id=t.id and not o.first_removed
    left join private.chat_post_engagement e on e.post_id=o.first_post_id
    cross join lateral (
      select extract(epoch from greatest(t.last_post_at,e.boosted_at))/3600.0 as hours
    ) base
    left join lateral (
      with votes as (
        select l.liked_at as voted_at,1 as value from public.chat_post_likes l
         where l.post_id=o.first_post_id and l.member_id is distinct from t.author_id
           and l.liked_at>now()-interval '4 hours'
        union all
        select d.downvoted_at,-1 from public.chat_post_downvotes d
         where d.post_id=o.first_post_id and d.downvoted_at>now()-interval '4 hours'
      ), steps as (
        select voted_at+interval '4 hours' as until_at,
               sum(sum(value)) over (order by voted_at desc) as lift
          from votes group by voted_at
      )
      select array_agg(until_at order by until_at) as ends,
             array_agg((base.hours+4*least(greatest(lift,0),12))::double precision
                       order by until_at) as ranks
        from steps
    ) v on e.last_voted_at>now()-interval '4 hours'
),
kept_ranks as materialized (
select topic_id,base_rank,
       array(select expires[i] from generate_subscripts(expires,1) i where expires[i]>now() order by i),
       array(select scores[i] from generate_subscripts(expires,1) i where expires[i]>now() order by i)
  from private.home_ranks
)
select 'topic_seen' as summary, count(*) as differences from (
  (table topic_seen except all table kept_topic_seen)
  union all
  (table kept_topic_seen except all table topic_seen)
) d
union all
select 'post_seen' as summary, count(*) as differences from (
  (table post_seen except all table kept_post_seen)
  union all
  (table kept_post_seen except all table post_seen)
) d
union all
select 'post_views' as summary, count(*) as differences from (
  (table post_views except all table kept_post_views)
  union all
  (table kept_post_views except all table post_views)
) d
union all
select 'rooms' as summary, count(*) as differences from (
  (table rooms except all table kept_rooms)
  union all
  (table kept_rooms except all table rooms)
) d
union all
select 'unread' as summary, count(*) as differences from (
  (table unread except all table kept_unread)
  union all
  (table kept_unread except all table unread)
) d
union all
select 'ranks' as summary, count(*) as differences from (
  (table ranks except all table kept_ranks)
  union all
  (table kept_ranks except all table ranks)
) d
union all select 'engagement',count(*) from private.home_totals_drift()
union all select 'previews',count(*) from private.home_reply_previews_drift();
rollback;
