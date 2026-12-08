-- Undo 20261208121000: restore chat_unread_count (20261104204000),
-- private.my_unseen_within and private.my_unseen_counts (20261202230000),
-- and my_unseen_notification_kinds (20261028010000), and drop my_unseen_both.

create or replace function public.chat_unread_count()
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::int
    from public.chat_thread_members mine
    join public.chat_threads t on t.id = mine.thread_id
   where mine.member_id = (select auth.uid())
     and exists (
       select 1 from public.chat_messages n
        where n.thread_id = mine.thread_id
          and n.created_at > mine.last_read_at
          and n.author_id is distinct from (select auth.uid())
     )
     and not (t.kind = 'direct' and exists (
       select 1 from public.chat_thread_members o
        where o.thread_id = t.id
          and o.member_id = any ((select public.my_blocked_member_ids())::uuid[])
     ))
     and not exists (
       select 1 from public.chat_thread_mutes q
        where q.thread_id = mine.thread_id and q.member_id = (select auth.uid())
     );
$$;

comment on function public.chat_unread_count() is
  'How many conversations have unread messages for the signed-in member.';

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
    select auth.uid() as id, public.is_admin() as admin
  ),
  my_threads as materialized (
    select x.thread_id from public.chat_thread_members x where x.member_id = (select id from me)
  ),
  newest as materialized (
    select n.id, n.created_at
      from public.notifications n
     where n.member_id = (select id from me)
       and public.is_member()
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
           n.actor_id, m.removed_at as message_removed, tp.room_id, tp.author_id as topic_author,
           p.removed_at as post_removed, ix.id as ix_id, ix.introduced_by, ox.id as other_id,
           ox.status as other_status
      from newest w
      join public.notifications n on n.id = w.id
      left join public.chat_messages m on m.id = n.message_id
      left join public.chat_topics tp on tp.id = n.topic_id
      left join public.chat_posts p on p.id = n.post_id
      left join public.introductions ix on ix.id = n.introduction_id
      -- The other person, looked up only for an introduction (not a scan of members).
      left join lateral (
        select o.id, o.status from public.members o
         where o.id = case when ix.first_id = n.member_id then ix.second_id else ix.first_id end
         offset 0
      ) ox on ix.id is not null
  ),
  -- Each room and organization asked once, not once a row.
  rooms as materialized (
    select r.room_id, public.chat_room_is_readable(r.room_id) as readable
      from (select distinct room_id from recent where room_id is not null) r
  ),
  orgs as materialized (
    select o.organization_id, public.speaks_for(o.organization_id) as speaks
      from (select distinct organization_id from recent
             where kind in ('invite_request', 'join_request') and organization_id is not null) o
  ),
  listed as materialized (
    select n.id, n.created_at, n.seen_at
      from recent n
      left join rooms r on r.room_id = n.room_id
      left join orgs o on o.organization_id = n.organization_id
     where case
         when n.kind in ('direct', 'group', 'group_add') then exists (
           select 1 from my_threads x where x.thread_id = n.thread_id
         )
         when n.kind in ('reply', 'reply_participant') then coalesce(r.readable, false)
         when n.kind = 'like' then n.post_removed is null and coalesce(r.readable, false)
         when n.kind = 'reaction' and n.thread_id is not null then n.message_removed is null and exists (
           select 1 from my_threads x where x.thread_id = n.thread_id
         )
         when n.kind = 'reaction' then n.post_removed is null and coalesce(r.readable, false)
         when n.kind = 'mention' then n.post_removed is null and coalesce(r.readable, false)
         when n.kind in ('report', 'blocks_weekly') then (select admin from me)
         when n.kind = 'invite_request' then coalesce(o.speaks, false)
         when n.kind = 'join_request' then coalesce(o.speaks, false) or (select admin from me)
         when n.kind = 'introduction' and n.detail = 'opened' then n.introduced_by = (select id from me) or exists (
           select 1 from my_threads x where x.thread_id = n.thread_id
         )
         when n.kind = 'introduction' then n.ix_id is not null and n.other_status = 'active'
         else true
       end
       and not exists (
         select 1 from public.member_blocks b
          where (b.blocker_id = (select id from me) and b.blocked_id in (n.actor_id, n.topic_author, n.other_id))
           or (b.blocked_id = (select id from me) and b.blocker_id in (n.actor_id, n.topic_author, n.other_id)
               and not (select admin from me))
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
  'The unseen among the newest 100 shown, from the member''s newest rows. See 20261202230000.';

revoke all on function private.my_unseen_within(boolean, integer) from public, anon, authenticated;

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
  pass record;
begin
  unseen := 0;
  unseen_outside_chat := 0;

  if not exists (
    select 1 from public.notifications n
     where n.member_id = me and n.seen_at is null and n.created_at > now() - interval '30 days'
  ) then
    return;
  end if;

  select * into pass from private.my_unseen_within(false, newest_rows);
  -- The list is not full and there is more behind it that could be unseen.
  if pass.candidates = newest_rows and pass.shown < 100 and exists (
    select 1 from public.notifications n
     where n.member_id = me and n.seen_at is null
       and n.created_at > now() - interval '30 days' and n.created_at <= pass.oldest
  ) then
    select * into pass from private.my_unseen_within(false, null);
  end if;
  unseen := pass.unseen;

  if not exists (
    select 1 from public.notifications n
     where n.member_id = me and n.seen_at is null and n.created_at > now() - interval '30 days'
       and not (n.kind in ('direct', 'group', 'group_add')
                or (n.kind = 'reaction' and n.thread_id is not null))
  ) then
    return;
  end if;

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
end;
$$;

comment on function private.my_unseen_counts() is
  'The bell and Me''s dot from the member''s newest rows. See 20261202230000.';

revoke all on function private.my_unseen_counts() from public, anon;
grant execute on function private.my_unseen_counts() to authenticated;

drop function if exists private.my_unseen_both(integer);

create or replace function public.my_unseen_notification_kinds()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(public.notification_badge(auth.uid()), 0);
$$;

comment on function public.my_unseen_notification_kinds() is
  'The icon badge count for the signed-in member. See 20261028010000.';

revoke all on function public.my_unseen_notification_kinds() from public, anon;
grant execute on function public.my_unseen_notification_kinds() to authenticated;

notify pgrst, 'reload schema';
