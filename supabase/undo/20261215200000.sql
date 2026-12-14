-- Undo 20261215200000: the app reads the conversation, marks and counts on
-- its own again (an app from before this migration needs neither function).
drop function if exists public.chat_open_thread(uuid, boolean);
drop function if exists public.mentioned_members(public.chat_messages);
