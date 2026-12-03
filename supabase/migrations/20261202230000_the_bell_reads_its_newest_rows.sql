-- ============================================================================
-- The bell reads its newest rows, not thirty days of them
-- ============================================================================
-- my_badge_counts is asked by every phone that is open whenever something
-- changes for its member, and in the busiest five minutes of 2026-12-02 it
-- was the largest single share of the database's time: about a second a call.
-- The bell and Me's dot (private.my_unseen_counts, 20261105101000) read every
-- notification of the member's last 30 days, joined to its message, topic,
-- post and introduction, to count the unseen among the newest 100 shown.
--
-- The numbers are the same; less is read for them:
--
--   nothing unseen in the 30 days    both are 0 without reading a rule
--   otherwise                        the newest 300 rows, where the newest 100
--                                    shown almost always are
--   fewer than 100 shown among the   all 30 days, as before, and only if an
--   300, and more rows behind them   unseen row is older than the 300
--
-- Me's dot is counted the same way over the rows outside Chat, and not at all
-- when none of those is unseen. The rules are 20261105101000's, word for word,
-- now in private.my_unseen_within(outside, rows).
--
-- An index on a member's unseen rows answers "is anything unseen" and "is
-- anything unseen older than this" without reading the seen ones.
--
-- Probe: supabase/tests/badge-counts-cheaper.sql (the reference is the bell
-- before either change). Undo: supabase/undo/20261202230000.sql.
-- ============================================================================

create index if not exists notifications_member_unseen
  on public.notifications (member_id, created_at)
  where seen_at is null;

-- The unseen among the newest 100 shown, reading only the member's newest
-- `p_rows` rows (all of the 30 days when null), and how much that was:
-- `shown` of `candidates`, the oldest of them written at `oldest`.
-- `p_outside` reads only the rows outside Chat, for Me's dot.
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

notify pgrst, 'reload schema';
