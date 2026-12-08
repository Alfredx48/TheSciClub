-- Undo 20261208131000: remove member:<id> broadcast triggers, functions, and
-- realtime.messages SELECT policy.

drop trigger if exists chat_thread_members_broadcast_update on public.chat_thread_members;
drop trigger if exists chat_thread_members_broadcast_insert on public.chat_thread_members;
drop trigger if exists notifications_broadcast_update on public.notifications;
drop trigger if exists notifications_broadcast_insert on public.notifications;

drop function if exists private.broadcast_member_thread_change();
drop function if exists private.broadcast_member_notification_update();
drop function if exists private.broadcast_member_notification_insert();

drop policy if exists "a member hears their own badge and notification channel" on realtime.messages;
