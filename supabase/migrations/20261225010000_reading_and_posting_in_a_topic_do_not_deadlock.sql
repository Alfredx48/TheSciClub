-- ============================================================================
-- Reading and posting in the same topic take their locks in the same order
-- ============================================================================
-- Marking a topic read clears its notifications and then takes the topic's
-- views lock (20261212220000). A new post takes that lock first and then
-- writes the same members' notifications. The two could wait on each other,
-- and after a second Postgres stopped one of them: either the mark-read
-- failed, or the post was saved and nobody was notified of it.
--
-- Here a mark-read clears the notifications after it has the views lock, as a
-- post does. The row trigger becomes two statement triggers, because a row
-- trigger always runs before a statement's. Triggers run in the order of their
-- names, so these must sort after chat_topic_reads_post_views_* (the views
-- lock) and before chat_topic_reads_room_stats_* (as before).
--
-- The lock is not taken any earlier than it was. Taking it before the read
-- row is written would be a new opposite order: deleting a topic takes the
-- read rows first and the lock after.
--
-- What is cleared is the same: every unread notification the member had in the
-- topic when they marked it read. One for a post that was saved while the
-- mark-read waited for the lock stays unread. That is why the trigger function
-- is STABLE: it then sees the rows as they were when the statement began, not
-- as they are after the wait. A failure to clear is still a warning, never a
-- failed mark-read. public.notifications_read_with_chat stays for
-- conversations (chat_thread_members).
--
-- Undo: supabase/undo/20261225010000.sql.
-- ============================================================================

create function private.notifications_clear(p_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.notifications
     set read_at = clock_timestamp(), seen_at = coalesce(seen_at, clock_timestamp())
   where id = any (p_ids) and read_at is null;
exception when others then
  raise warning 'notifications_clear: %', sqlerrm;
end;
$$;
revoke all on function private.notifications_clear(uuid[]) from public, anon, authenticated;

-- STABLE on purpose, see above: do not make it volatile.
create function private.notifications_read_with_topic()
returns trigger
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  ids uuid[];
begin
  select array_agg(n.id) into ids
    from new_reads r
    cross join lateral (
      select x.id from public.notifications x
       where x.member_id = r.member_id and x.topic_id = r.topic_id and x.read_at is null
    ) n;
  if ids is not null then
    perform private.notifications_clear(ids);
  end if;
  return null;
end;
$$;
revoke all on function private.notifications_read_with_topic() from public, anon, authenticated;

drop trigger chat_topic_reads_read_notifications on public.chat_topic_reads;

create trigger chat_topic_reads_read_notifications_added
  after insert on public.chat_topic_reads
  referencing new table as new_reads
  for each statement execute function private.notifications_read_with_topic();

create trigger chat_topic_reads_read_notifications_changed
  after update on public.chat_topic_reads
  referencing new table as new_reads
  for each statement execute function private.notifications_read_with_topic();
