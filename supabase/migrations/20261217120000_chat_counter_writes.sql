-- A partial index on unread > 0 forces every increment to rewrite both
-- indexes. A stable member key permits heap-only updates on the same page.
create index chat_counters_by_member on private.chat_unread_facts(member_id,thread_id);
drop index private.chat_unread_by_member;

create or replace trigger chat_messages_check_reply
  before insert on public.chat_messages for each row
  when (new.reply_to is not null)
  execute function public.chat_check_message_reply();

create or replace trigger chat_messages_check_shared
  before insert or update of shared_post_id on public.chat_messages for each row
  when (new.shared_post_id is not null)
  execute function public.chat_check_shared_post();

create or replace trigger chat_messages_link_preview
  after insert or update of body on public.chat_messages for each row
  when (new.removed_at is null and new.body ~* '(https?://|www\.)')
  execute function public.link_preview_enqueue();
