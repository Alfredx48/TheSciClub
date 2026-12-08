-- ============================================================================
-- Badge counts in one pass and without scanning every chat message
-- ============================================================================
-- Profiling my_badge_counts() and my_unseen_notification_count() on live data
-- showed four avoidable costs on every call:
--
--   1. chat_unread_count() was SECURITY INVOKER, so RLS added
--      `thread_id = ANY (my_thread_ids())` to chat_messages, chat_threads and
--      chat_thread_members (four calls to my_thread_ids()). On chat_messages,
--      the array condition on thread_id prevented Postgres from using the
--      second column of chat_messages_thread_time_idx (created_at > last_read_at),
--      forcing a scan of every historical message in every thread the member
--      belongs to. Making chat_unread_count() SECURITY DEFINER with the same
--      active-member and block rules restores the (thread_id, created_at) range
--      scan.
--   2. private.my_unseen_counts() called private.my_unseen_within() twice
--      (overall, then outside Chat), planning and scanning the member's newest
--      300 notifications twice. private.my_unseen_both() now computes both
--      counts in a single pass, falling back to my_unseen_within() only when
--      fewer than 100 shown rows fit in the newest 300 and an older unseen row
--      exists.
--   3. Inside my_unseen_within(), selecting only (id, created_at) in `newest`
--      and self-joining public.notifications by PK probed notifications_pkey
--      up to 300 extra times; calling chat_room_is_readable() per distinct room
--      added repeated SECURITY DEFINER lookups; and joining chat_messages and
--      chat_posts unconditionally looked up rows for kinds (direct, group,
--      reply, reply_participant) that never check removed_at. Reading the
--      needed columns directly in `newest`, joining chat_rooms directly, and
--      gating the chat_messages / chat_posts joins on the kinds that use them
--      eliminates >90% of the buffer reads.
--   4. my_unseen_notification_kinds() always planned and ran the six-table
--      notification_badge() query even when notifications_member_unseen shows
--      zero unseen rows in the last 30 days. Checking the partial index first
--      returns 0 immediately.
--
-- Exact same numbers, same visibility, same block and mute rules.
-- Undo: supabase/undo/20261208121000.sql.
-- ============================================================================

create or replace function public.chat_unread_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select m.id, m.is_admin as admin
      from public.members m
     where m.id = auth.uid() and m.status = 'active'
  ),
  my_blocks as materialized (
    select b.blocker_id, b.blocked_id
      from public.member_blocks b
     where b.blocker_id = (select id from me)
        or (b.blocked_id = (select id from me) and not coalesce((select admin from me), false))
  )
  select count(*)::int
    from me
    join public.chat_thread_members mine on mine.member_id = me.id
   where exists (
       select 1 from public.chat_messages n
        where n.thread_id = mine.thread_id
          and n.created_at > mine.last_read_at
          and n.author_id is distinct from me.id
          and not exists (
            select 1 from my_blocks b
             where (b.blocker_id = me.id and b.blocked_id = n.author_id)
                or (b.blocked_id = me.id and b.blocker_id = n.author_id)
          )
     )
     and not exists (
       select 1 from public.chat_threads t
       join public.chat_thread_members o on o.thread_id = t.id
       join my_blocks b on b.blocker_id = me.id and b.blocked_id = o.member_id
        where t.id = mine.thread_id
          and t.kind = 'direct'
     )
     and not exists (
       select 1 from public.chat_thread_mutes q
        where q.thread_id = mine.thread_id and q.member_id = me.id
     );
$$;

comment on function public.chat_unread_count() is
  'How many unmuted conversations have unread messages for the signed-in member. See 20261208121000.';

revoke all on function public.chat_unread_count() from public, anon;
grant execute on function public.chat_unread_count() to authenticated;

create or replace function private.my_unseen_within(
  p_outside boolean,
  p_rows integer,
  out unseen integer,
  out shown integer,
  out candidates integer,
  out oldest timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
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
       and (not p_outside
            or not (n.kind in ('direct', 'group', 'group_add')
                    or (n.kind = 'reaction' and n.thread_id is not null)))
     order by n.created_at desc, n.id
     limit p_rows
  ),
  -- Those rows, with what the rules read.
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
      -- The other person, looked up only for an introduction (not a scan of members).
      left join lateral (
        select o.id, o.status from public.members o
         where o.id = case when ix.first_id = n.member_id then ix.second_id else ix.first_id end
         offset 0
      ) ox on ix.id is not null
  ),
  -- Each organization asked once, not once a row.
  orgs as materialized (
    select o.organization_id, public.speaks_for(o.organization_id) as speaks
      from (select distinct organization_id from recent
             where kind in ('invite_request', 'join_request') and organization_id is not null) o
  ),
  listed as materialized (
    select n.id, n.created_at, n.seen_at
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
         (select min(w.created_at) from newest w);
$$;

comment on function private.my_unseen_within(boolean, integer) is
  'The unseen among the newest 100 shown, from the member''s newest rows. See 20261208121000.';

revoke all on function private.my_unseen_within(boolean, integer) from public, anon, authenticated;

-- Both the bell and Me's dot from one scan of the member's newest `p_rows`
-- notifications. When `candidates < p_rows` or `shown_outside >= 100` (or no
-- unseen outside-chat row is older than `oldest`), Me's dot is exact without a
-- second scan.
create or replace function private.my_unseen_both(
  p_rows integer,
  out unseen integer,
  out shown integer,
  out candidates integer,
  out oldest timestamptz,
  out unseen_outside integer,
  out shown_outside integer
)
language sql
stable
security definer
set search_path = ''
as $$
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
         (select count(*)::integer from listed s where not s.in_chat);
$$;

comment on function private.my_unseen_both(integer) is
  'Both the bell and Me''s dot from one pass over the member''s newest rows. See 20261208121000.';

revoke all on function private.my_unseen_both(integer) from public, anon, authenticated;

create or replace function private.my_unseen_counts(out unseen integer, out unseen_outside_chat integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me constant uuid := auth.uid();
  -- Three times the list: room for two hidden rows to every one shown.
  newest_rows constant integer := 300;
  both_pass record;
  pass record;
begin
  unseen := 0;
  unseen_outside_chat := 0;

  if me is null or not exists (
    select 1 from public.notifications n
     where n.member_id = me and n.seen_at is null and n.created_at > now() - interval '30 days'
  ) then
    return;
  end if;

  select * into both_pass from private.my_unseen_both(newest_rows);

  -- The overall list is not full and there is an unseen row older than the 300.
  if both_pass.candidates = newest_rows and both_pass.shown < 100 and exists (
    select 1 from public.notifications n
     where n.member_id = me and n.seen_at is null
       and n.created_at > now() - interval '30 days' and n.created_at <= both_pass.oldest
  ) then
    select * into pass from private.my_unseen_within(false, null);
    unseen := pass.unseen;
  else
    unseen := both_pass.unseen;
  end if;

  -- Outside Chat is not full and there is an unseen outside-Chat row older than the 300.
  if both_pass.candidates = newest_rows and both_pass.shown_outside < 100 and exists (
    select 1 from public.notifications n
     where n.member_id = me and n.seen_at is null
       and n.created_at > now() - interval '30 days' and n.created_at <= both_pass.oldest
       and not (n.kind in ('direct', 'group', 'group_add')
                or (n.kind = 'reaction' and n.thread_id is not null))
  ) then
    select * into pass from private.my_unseen_within(true, newest_rows);
    if pass.candidates = newest_rows and pass.shown < 100 and exists (
      select 1 from public.notifications n
       where n.member_id = me and n.seen_at is null
         and n.created_at > now() - interval '30 days' and n.created_at <= pass.oldest
         and not (n.kind in ('direct', 'group', 'group_add')
                  or (n.kind = 'reaction' and n.thread_id is not null))
    ) then
      select * into pass from private.my_unseen_within(true, null);
    end if;
    unseen_outside_chat := pass.unseen;
  else
    unseen_outside_chat := both_pass.unseen_outside;
  end if;
end;
$$;

comment on function private.my_unseen_counts() is
  'The bell and Me''s dot from one pass over the member''s newest rows. See 20261208121000.';

revoke all on function private.my_unseen_counts() from public, anon;
grant execute on function private.my_unseen_counts() to authenticated;

create or replace function public.my_unseen_notification_kinds()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me constant uuid := auth.uid();
begin
  if me is null or not exists (
    select 1 from public.notifications n
     where n.member_id = me and n.seen_at is null and n.created_at > now() - interval '30 days'
  ) then
    return 0;
  end if;
  return coalesce(public.notification_badge(me), 0);
end;
$$;

comment on function public.my_unseen_notification_kinds() is
  'How many notification kinds the signed-in member has unseen in the last 30 days. See 20261208121000.';

revoke all on function public.my_unseen_notification_kinds() from public, anon;
grant execute on function public.my_unseen_notification_kinds() to authenticated;

notify pgrst, 'reload schema';
