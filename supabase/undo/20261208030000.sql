-- Undo 20261208030000_live_updates_by_member_broadcast.sql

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
drop trigger if exists z_live_update_club_partners on public.club_partners;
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

notify pgrst, 'reload schema';
