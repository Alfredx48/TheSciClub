-- Undo 20261225010000_reading_and_posting_in_a_topic_do_not_deadlock.sql: the
-- row trigger as it was. Reading and posting in one topic can deadlock again.

drop trigger chat_topic_reads_read_notifications_added on public.chat_topic_reads;
drop trigger chat_topic_reads_read_notifications_changed on public.chat_topic_reads;
drop function private.notifications_read_with_topic();
drop function private.notifications_clear(uuid[]);

create trigger chat_topic_reads_read_notifications
  after insert or update on public.chat_topic_reads
  for each row execute function public.notifications_read_with_chat();
