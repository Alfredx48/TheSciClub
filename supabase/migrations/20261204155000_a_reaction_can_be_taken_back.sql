-- ============================================================================
-- A reaction can be taken back again
-- ============================================================================
-- 20261122020000 checked every reaction with is_reaction_emoji(emoji), which
-- is false, not null, for no emoji. Taking a reaction off sets the emoji to
-- null (the row stays so Realtime sends an UPDATE), so since then it has been
-- refused with "Your reaction was not saved." No emoji is allowed again; any
-- emoji still has to be one from the picker.
--
-- Undo: supabase/undo/20261204155000.sql. Probe: supabase/tests/chat-reactions.sql
-- (section that clears a reaction), which failed against 20261122020000.
-- ============================================================================

alter table public.chat_post_reactions
  drop constraint chat_post_reactions_emoji_check,
  add constraint chat_post_reactions_emoji_check
    check (emoji is null or public.is_reaction_emoji(emoji)) not valid;
alter table public.chat_message_reactions
  drop constraint chat_message_reactions_emoji_check,
  add constraint chat_message_reactions_emoji_check
    check (emoji is null or public.is_reaction_emoji(emoji)) not valid;
