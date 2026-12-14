-- Undo 20261213100000_a_topic_opens_in_one_call_with_its_numbers.sql:
-- drops the two functions it added. Apps that ask for chat_topic_open fall
-- back to chat_topic_for, chat_post_scores and chat_post_view_counts.

drop function if exists public.chat_topic_open(uuid);
drop function if exists public.chat_post_numbers(uuid[]);
