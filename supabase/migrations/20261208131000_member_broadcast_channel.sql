-- ============================================================================
-- Private Broadcast channel per member for badges, bell, and new conversations
-- ============================================================================
-- On live, ~70% of all database time was Realtime's WAL polling
-- (realtime.list_changes), kept running 24/7 because every signed-in tab's
-- AppNav held two postgres_changes subscriptions (notifications and
-- chat_thread_members — 78% of all live realtime.subscription rows).
--
-- Give each active member one private Realtime Broadcast channel:
--
--   member:<member_id>
--
-- fed by additive server triggers calling realtime.send(...) with minimal
-- metadata payloads (ids, op, kind, count — never message or post text):
--
--   * event 'notification'  on public.notifications INSERT (per row) and
--                           UPDATE (per statement, coalesced per member when
--                           count / seen_at / read_at / created_at changed)
--   * event 'thread_member' on public.chat_thread_members INSERT (per row) and
--                           UPDATE OF last_read_at (when last_read_at changed)
--
-- Privacy: realtime.messages gets a SELECT-only policy for authenticated active
-- members matching their own `member:<auth.uid()>` topic. Another member, a
-- suspended member, an anon client, or a malformed topic is refused. No INSERT
-- policy is granted on `member:*`, so no client can broadcast to any member's
-- channel; only these SECURITY DEFINER triggers publish to it.
--
-- Compatibility: public.notifications and public.chat_thread_members stay in
-- supabase_realtime so already-installed native iOS/Android builds keep working
-- until members update.
--
-- Probe: supabase/tests/member-broadcast-privacy.sql.
-- Undo: supabase/undo/20261208131000.sql.
-- ============================================================================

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
