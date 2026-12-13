-- Undo 20261212120000: restore chat_unread_count (20261212110000) and
-- my_badge_counts (20261105101000). Both give the same numbers as
-- 20261212120000, so this can be run under a live website.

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
     )
     -- The conversation on their screen now (20261212110000): its read mark
     -- is saved every VIEWING_EVERY, and the dot does not light for it between.
     and not exists (
       select 1 from private.chat_viewing v
        where v.thread_id = mine.thread_id and v.member_id = me.id and v.until > now()
     );
$$;

revoke all on function public.chat_unread_count() from public, anon;
grant execute on function public.chat_unread_count() to authenticated;

notify pgrst, 'reload schema';

create or replace function public.my_badge_counts()
returns table (chat_unread integer, unseen integer, unseen_outside_chat integer, icon_kinds integer)
language sql
stable
set search_path = ''
as $$
  select public.chat_unread_count(), u.unseen, u.unseen_outside_chat,
         public.my_unseen_notification_kinds()
    from private.my_unseen_counts() u;
$$;

comment on function public.my_badge_counts() is
  'The Chat dot, the bell, Me''s dot and the app icon in one call. See 20261104211000.';

revoke all on function public.my_badge_counts() from public, anon;
grant execute on function public.my_badge_counts() to authenticated;

notify pgrst, 'reload schema';
