-- Undo 20261204230000_statement_level_bulk_broadcast_triggers.sql

drop trigger if exists z_live_update_notifications_insert on public.notifications;
drop trigger if exists z_live_update_notifications_update on public.notifications;
drop trigger if exists z_live_update_chat_thread_members_insert on public.chat_thread_members;
drop trigger if exists z_live_update_chat_thread_members_update on public.chat_thread_members;

drop function if exists private.live_update_notifications_insert();
drop function if exists private.live_update_notifications_update();
drop function if exists private.live_update_chat_thread_members_insert();
drop function if exists private.live_update_chat_thread_members_update();

create trigger z_live_update_notifications
  after insert or update on public.notifications
  for each row execute function private.live_update_send();

create trigger z_live_update_chat_thread_members
  after insert or update on public.chat_thread_members
  for each row execute function private.live_update_send();

notify pgrst, 'reload schema';
