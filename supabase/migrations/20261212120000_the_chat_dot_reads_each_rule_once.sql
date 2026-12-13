-- ============================================================================
-- The Chat dot reads each rule once, and the badges ask the bell only when
-- something is unseen
-- ============================================================================
-- my_badge_counts() is asked by every open phone whenever something changes
-- for its member. Its largest part was chat_unread_count() (20261208121000):
-- for a member in 400 conversations who had blocked 15 people it read about
-- 14,000 buffers a call, and on some plans over 300,000.
--
--   1. The rule "a direct conversation with somebody I blocked does not
--      count" was asked again for every conversation: every person I blocked
--      against every conversation I am in (5,600 index probes in the example).
--      It is now one list, made once: the direct conversations the people I
--      blocked are in.
--   2. My muted conversations and the authors hidden from me (those I
--      blocked and, for a member who is not an administrator, those who
--      blocked me) are lists made once too, not a lookup for each
--      conversation or each message.
--   3. "Something new from somebody else" walks the conversation's messages
--      from last_read_at in chat_messages_thread_time_idx and stops at the
--      first. Written as EXISTS, the planner sometimes read every unread
--      message of every conversation instead (a bitmap scan cannot stop).
--
-- my_badge_counts() asked whether anything is unseen twice (in
-- private.my_unseen_counts() and my_unseen_notification_kinds()) and ran three
-- functions for a member with nothing unseen. It now asks once, and for such a
-- member counts only the Chat dot.
--
-- Same numbers for everyone, the same rules: who is signed in and active,
-- blocks both ways (an administrator still hears from those who blocked
-- them), mutes, direct conversations with a blocked person, and the bell's
-- and icon's rules unchanged (private.my_unseen_counts() and
-- notification_badge() are called as before). Signed-out visitors are still
-- refused.
--
-- Probe: supabase/tests/badge-counts-cheaper.sql (now also against the Chat
-- dot as 20261208121000 wrote it). Undo: supabase/undo/20261212120000.sql.
-- ============================================================================

create or replace function public.chat_unread_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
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
    join public.chat_thread_members mine on mine.member_id = me.id
   where mine.thread_id <> all (l.muted)
     and not exists (
       select from private.chat_viewing v
        where v.thread_id = mine.thread_id and v.member_id = me.id
          and v.until > clock_timestamp()
     )
     and mine.thread_id <> all (l.blocked_direct)
     -- Something new from somebody else: the first such message, read in
     -- (thread_id, created_at) order, is enough.
     and (select true
            from public.chat_messages n
           where n.thread_id = mine.thread_id
             and n.created_at > mine.last_read_at
             and n.author_id is distinct from me.id
             and (n.author_id is null or n.author_id <> all (l.hidden_authors))
           order by n.created_at
           limit 1);
$$;

comment on function public.chat_unread_count() is
  'How many unmuted conversations have unread messages for the signed-in member. See 20261212120000.';

revoke all on function public.chat_unread_count() from public, anon;
grant execute on function public.chat_unread_count() to authenticated;

-- The same four numbers. SECURITY DEFINER so the "anything unseen" question
-- is asked exactly as private.my_unseen_counts() and
-- my_unseen_notification_kinds() ask it, without the notifications policy.
create or replace function public.my_badge_counts()
returns table (chat_unread integer, unseen integer, unseen_outside_chat integer, icon_kinds integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me constant uuid := auth.uid();
begin
  chat_unread := public.chat_unread_count();
  unseen := 0;
  unseen_outside_chat := 0;
  icon_kinds := 0;

  if me is not null and exists (
    select 1 from public.notifications n
     where n.member_id = me and n.seen_at is null and n.created_at > now() - interval '30 days'
  ) then
    select u.unseen, u.unseen_outside_chat
      into unseen, unseen_outside_chat
      from private.my_unseen_counts() u;
    icon_kinds := coalesce(public.notification_badge(me), 0);
  end if;

  return next;
end;
$$;

comment on function public.my_badge_counts() is
  'The Chat dot, the bell, Me''s dot and the icon''s kinds in one request. See 20261212120000.';

revoke all on function public.my_badge_counts() from public, anon;
grant execute on function public.my_badge_counts() to authenticated;

-- Reassert the original 20261028010000 grant boundary on installations
-- where grants may have drifted. Push and badge routines run as the owner.
revoke execute on function public.notification_badge(uuid) from public, anon, authenticated;

notify pgrst, 'reload schema';
