create index chat_unread_by_member on private.chat_unread_facts(member_id,thread_id) where unread>0;
drop index private.chat_counters_by_member;

create or replace trigger chat_messages_check_reply
  before insert on public.chat_messages for each row
  execute function public.chat_check_message_reply();

create or replace trigger chat_messages_check_shared
  before insert or update of shared_post_id on public.chat_messages for each row
  execute function public.chat_check_shared_post();

create or replace trigger chat_messages_link_preview
  after insert or update of body on public.chat_messages for each row
  execute function public.link_preview_enqueue();
