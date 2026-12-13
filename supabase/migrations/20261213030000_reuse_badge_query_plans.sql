-- Reuse the three badge query plans on pooled connections. Only plans are
-- retained. Membership, blocks, mutes, read positions and time windows are
-- evaluated on every call. CREATE OR REPLACE preserves the restricted grants.
-- See supabase/tests/badge-counts-cheaper.sql and icon-badge-kinds.sql.
CREATE OR REPLACE FUNCTION public.chat_unread_count()
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode = force_generic_plan
AS
$function$
begin
  return (
  with me as materialized (
    select m.id, coalesce(m.is_admin, false) as admin
      from public.members m
     where m.id = auth.uid() and m.status = 'active'
  ),
  -- Each list once. Empty lists are '{}', so "<> all" is true for them.
  lists as materialized (
    select
      coalesce((select array_agg(q.thread_id)
                  from public.chat_thread_mutes q
                 where q.member_id = me.id), '{}') as muted,
      -- The direct conversations somebody I blocked is in.
      coalesce((select array_agg(o.thread_id)
                  from public.member_blocks b
                  join public.chat_thread_members o on o.member_id = b.blocked_id
                  join public.chat_threads t on t.id = o.thread_id and t.kind = 'direct'
                 where b.blocker_id = me.id), '{}') as blocked_direct,
      -- Whose messages are hidden from me.
      coalesce((select array_agg(x.member_id) from (
                  select b.blocked_id as member_id
                    from public.member_blocks b
                   where b.blocker_id = me.id
                  union
                  select b.blocker_id
                    from public.member_blocks b
                   where b.blocked_id = me.id and not me.admin
                ) x), '{}') as hidden_authors
      from me
  )
  select count(*)::int
    from me
    cross join lists l
    join private.chat_unread_facts f on f.member_id=me.id and f.unread>0
    join public.chat_thread_members mine on mine.thread_id=f.thread_id and mine.member_id=me.id
   where mine.thread_id <> all (l.muted)
     and not exists (
       select from private.chat_viewing v
        where v.thread_id = mine.thread_id and v.member_id = me.id
          and v.until > clock_timestamp()
     )
     and mine.thread_id <> all (l.blocked_direct)
     -- The counter alone answers unless the viewer has hidden authors.
     -- In that case a single visible unread message is sufficient.
     and (cardinality(l.hidden_authors)=0 or (select true
            from public.chat_messages n
           where n.thread_id = mine.thread_id
             and n.created_at > mine.last_read_at
             and n.author_id is distinct from me.id
             and (n.author_id is null or n.author_id <> all (l.hidden_authors))
           order by n.created_at
           limit 1))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.notification_badge(member uuid)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode = force_generic_plan
AS
$function$
begin
  return (
  select count(distinct case
           when n.kind in ('direct', 'group', 'group_add') then 'messages'
           when n.kind in ('reply', 'reply_participant') then 'replies'
           when n.kind in ('event_reminder', 'event_starting', 'check_in_reminder', 'event_followup', 'org_events', 'event_notice', 'event_changed') then 'events'
           when n.kind in ('report', 'blocks_weekly') then 'reports'
           else n.kind
         end)::integer
    from public.notifications n
    join public.members r on r.id = n.member_id and r.status = 'active'
    left join public.chat_messages m on m.id = n.message_id
    left join public.chat_topics tp on tp.id = n.topic_id
    left join public.chat_rooms rm on rm.id = tp.room_id
    left join public.chat_posts p on p.id = n.post_id
   where n.member_id = member
     and n.seen_at is null
     and n.created_at > now() - interval '30 days'
     and not exists (
       select 1 from public.push_muted_kinds x
        where x.member_id = member
          and x.kind = case n.kind when 'blocks_weekly' then 'report' else n.kind end
     )
     and case
       when n.kind in ('direct', 'group', 'group_add') then exists (
         select 1 from public.chat_thread_members x
          where x.thread_id = n.thread_id and x.member_id = member
       )
       when n.kind = 'reaction' and n.thread_id is not null then m.removed_at is null and exists (
         select 1 from public.chat_thread_members x
          where x.thread_id = n.thread_id and x.member_id = member
       )
       when n.kind in ('reply', 'reply_participant') then
         rm.opened_at is not null or (r.is_admin and r.status = 'active')
       when n.kind in ('like', 'reaction', 'mention') then p.removed_at is null
         and (rm.opened_at is not null or (r.is_admin and r.status = 'active'))
       when n.kind in ('report', 'blocks_weekly') then r.is_admin and r.status = 'active'
       else true
     end
     and not exists (
       select 1 from public.member_blocks b
        where (b.blocker_id = member and b.blocked_id in (n.actor_id, tp.author_id))
           or (b.blocked_id = member and b.blocker_id in (n.actor_id, tp.author_id) and not r.is_admin)
     )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.my_unseen_both(p_rows integer, OUT unseen integer, OUT shown integer, OUT candidates integer, OUT oldest timestamp with time zone, OUT unseen_outside integer, OUT shown_outside integer)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode = force_generic_plan
AS
$function$
begin
  with me as materialized (
    select m.id, m.is_admin as admin
      from public.members m
     where m.id = auth.uid() and m.status = 'active'
  ),
  my_threads as materialized (
    select x.thread_id from public.chat_thread_members x where x.member_id = (select id from me)
  ),
  my_blocks as materialized (
    select case when b.blocker_id = (select id from me) then b.blocked_id else b.blocker_id end as member_id
      from public.member_blocks b
     where b.blocker_id = (select id from me)
        or (b.blocked_id = (select id from me) and not coalesce((select admin from me), false))
  ),
  newest as materialized (
    select n.id, n.created_at, n.seen_at, n.kind, n.thread_id, n.message_id, n.topic_id, n.post_id,
           n.introduction_id, n.organization_id, n.detail, n.actor_id, n.member_id
      from public.notifications n
     where n.member_id = (select id from me)
       and n.created_at > now() - interval '30 days'
     order by n.created_at desc, n.id
     limit p_rows
  ),
  recent as materialized (
    select n.id, n.created_at, n.seen_at, n.kind, n.thread_id, n.organization_id, n.detail,
           n.actor_id, m.removed_at as message_removed, tp.author_id as topic_author,
           (rm.id is not null and (rm.opened_at is not null or coalesce((select admin from me), false))) as room_readable,
           p.removed_at as post_removed, ix.id as ix_id, ix.introduced_by, ox.id as other_id,
           ox.status as other_status
      from newest n
      left join public.chat_messages m
        on m.id = case when n.kind = 'reaction' and n.thread_id is not null then n.message_id end
      left join public.chat_topics tp on tp.id = n.topic_id
      left join public.chat_rooms rm on rm.id = tp.room_id
      left join public.chat_posts p
        on p.id = case
          when n.kind in ('like', 'mention') or (n.kind = 'reaction' and n.thread_id is null) then n.post_id
        end
      left join public.introductions ix on ix.id = n.introduction_id
      left join lateral (
        select o.id, o.status from public.members o
         where o.id = case when ix.first_id = n.member_id then ix.second_id else ix.first_id end
         offset 0
      ) ox on ix.id is not null
  ),
  orgs as materialized (
    select o.organization_id, public.speaks_for(o.organization_id) as speaks
      from (select distinct organization_id from recent
             where kind in ('invite_request', 'join_request') and organization_id is not null) o
  ),
  listed as materialized (
    select n.id, n.created_at, n.seen_at,
           (n.kind in ('direct', 'group', 'group_add')
            or (n.kind = 'reaction' and n.thread_id is not null)) as in_chat
      from recent n
      left join orgs o on o.organization_id = n.organization_id
     where case
         when n.kind in ('direct', 'group', 'group_add') then exists (
           select 1 from my_threads x where x.thread_id = n.thread_id
         )
         when n.kind in ('reply', 'reply_participant') then n.room_readable
         when n.kind = 'like' then n.post_removed is null and n.room_readable
         when n.kind = 'reaction' and n.thread_id is not null then n.message_removed is null and exists (
           select 1 from my_threads x where x.thread_id = n.thread_id
         )
         when n.kind = 'reaction' then n.post_removed is null and n.room_readable
         when n.kind = 'mention' then n.post_removed is null and n.room_readable
         when n.kind in ('report', 'blocks_weekly') then coalesce((select admin from me), false)
         when n.kind = 'invite_request' then coalesce(o.speaks, false)
         when n.kind = 'join_request' then coalesce(o.speaks, false) or coalesce((select admin from me), false)
         when n.kind = 'introduction' and n.detail = 'opened' then n.introduced_by = (select id from me) or exists (
           select 1 from my_threads x where x.thread_id = n.thread_id
         )
         when n.kind = 'introduction' then n.ix_id is not null and n.other_status = 'active'
         else true
       end
       and not exists (
         select 1 from my_blocks b
          where b.member_id in (n.actor_id, n.topic_author, n.other_id)
       )
  )
  select (select count(*)::integer from (
            select s.seen_at from listed s order by s.created_at desc, s.id limit 100
          ) top where top.seen_at is null),
         (select count(*)::integer from listed),
         (select count(*)::integer from newest),
         (select min(w.created_at) from newest w),
         (select count(*)::integer from (
            select s.seen_at from listed s where not s.in_chat order by s.created_at desc, s.id limit 100
          ) top where top.seen_at is null),
         (select count(*)::integer from listed s where not s.in_chat)
    into unseen, shown, candidates, oldest, unseen_outside, shown_outside;
end;
$function$;
