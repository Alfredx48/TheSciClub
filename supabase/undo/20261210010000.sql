-- Undo 20261210010000_live_chat_by_member_broadcast.sql:
-- Remove full per-member Broadcast triggers/helpers and restore 20261208131000's
-- badge/notification Broadcast policy, functions, and triggers.

drop trigger if exists z_live_update_members_paused on public.members;
drop trigger if exists z_live_update_member_blocks on public.member_blocks;
drop trigger if exists z_live_update_notifications_insert on public.notifications;
drop trigger if exists z_live_update_notifications_update on public.notifications;
drop trigger if exists z_live_update_chat_messages on public.chat_messages;
drop trigger if exists z_live_update_chat_message_reactions on public.chat_message_reactions;
drop trigger if exists z_live_update_chat_important_messages on public.chat_important_messages;
drop trigger if exists z_live_update_chat_important_acks on public.chat_important_acks;
drop trigger if exists z_live_update_chat_thread_members_insert on public.chat_thread_members;
drop trigger if exists z_live_update_chat_thread_members_update on public.chat_thread_members;
drop trigger if exists z_live_update_chat_posts on public.chat_posts;
drop trigger if exists z_live_update_chat_post_reactions on public.chat_post_reactions;
drop trigger if exists z_live_update_event_check_ins on public.event_check_ins;

drop function if exists private.live_update_notifications_insert();
drop function if exists private.live_update_notifications_update();
drop function if exists private.live_update_chat_thread_members_insert();
drop function if exists private.live_update_chat_thread_members_update();
drop function if exists private.live_update_send();
drop function if exists private.live_update_member_blocks();
drop function if exists private.live_update_member_paused();
drop function if exists public.chat_send_typing(uuid, text);
drop function if exists public.chat_unwatch_topic(uuid);
drop function if exists public.chat_watch_topic(uuid);
drop table if exists private.chat_topic_watchers;
drop function if exists private.live_broadcast_to_members(uuid[], text, jsonb);
drop function if exists private.live_member_sees_actor(uuid, boolean, uuid);
drop policy if exists "a member joins their own private live-update channel" on realtime.messages;
drop function if exists private.live_update_may_join(text);

-- Restore 20261208131000 exactly
drop policy if exists "a member hears their own badge and notification channel" on realtime.messages;
create policy "a member hears their own badge and notification channel"
  on realtime.messages for select
  to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and case
      when realtime.topic() ~ '^member:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        then public.is_member()
             and substr(realtime.topic(), 8)::uuid = (select auth.uid())
      else false
    end
  );

create or replace function private.broadcast_member_notification_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object(
      'op', 'INSERT',
      'id', new.id,
      'kind', new.kind,
      'count', new.count
    ),
    'notification',
    'member:' || new.member_id::text,
    true
  );
  return null;
end;
$$;

comment on function private.broadcast_member_notification_insert() is
  'Broadcast a minimal notification insert signal to member:<member_id>. See 20261208131000.';

revoke all on function private.broadcast_member_notification_insert() from public, anon, authenticated;

create or replace function private.broadcast_member_notification_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object('op', 'UPDATE'),
    'notification',
    'member:' || m.member_id::text,
    true
  )
  from (
    select distinct n.member_id
      from new_rows n
      join old_rows o on o.id = n.id
     where n.count is distinct from o.count
        or n.seen_at is distinct from o.seen_at
        or n.read_at is distinct from o.read_at
        or n.created_at is distinct from o.created_at
  ) m;
  return null;
end;
$$;

comment on function private.broadcast_member_notification_update() is
  'Broadcast one coalesced notification update signal per member to member:<member_id>. See 20261208131000.';

revoke all on function private.broadcast_member_notification_update() from public, anon, authenticated;

create or replace function private.broadcast_member_thread_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object(
      'op', tg_op,
      'thread_id', new.thread_id
    ),
    'thread_member',
    'member:' || new.member_id::text,
    true
  );
  return null;
end;
$$;

comment on function private.broadcast_member_thread_change() is
  'Broadcast a minimal conversation-membership or read-position signal to member:<member_id>. See 20261208131000.';

revoke all on function private.broadcast_member_thread_change() from public, anon, authenticated;

drop trigger if exists notifications_broadcast_insert on public.notifications;
create trigger notifications_broadcast_insert
  after insert on public.notifications
  for each row
  execute function private.broadcast_member_notification_insert();

drop trigger if exists notifications_broadcast_update on public.notifications;
create trigger notifications_broadcast_update
  after update on public.notifications
  referencing new table as new_rows old table as old_rows
  for each statement
  execute function private.broadcast_member_notification_update();

drop trigger if exists chat_thread_members_broadcast_insert on public.chat_thread_members;
create trigger chat_thread_members_broadcast_insert
  after insert on public.chat_thread_members
  for each row
  execute function private.broadcast_member_thread_change();

drop trigger if exists chat_thread_members_broadcast_update on public.chat_thread_members;
create trigger chat_thread_members_broadcast_update
  after update of last_read_at on public.chat_thread_members
  for each row
  when (new.last_read_at is distinct from old.last_read_at)
  execute function private.broadcast_member_thread_change();

notify pgrst, 'reload schema';
