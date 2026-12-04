-- Undo 20261204155000: back to the check that refuses taking a reaction off.
alter table public.chat_post_reactions
  drop constraint chat_post_reactions_emoji_check,
  add constraint chat_post_reactions_emoji_check check (public.is_reaction_emoji(emoji)) not valid;
alter table public.chat_message_reactions
  drop constraint chat_message_reactions_emoji_check,
  add constraint chat_message_reactions_emoji_check check (public.is_reaction_emoji(emoji)) not valid;
