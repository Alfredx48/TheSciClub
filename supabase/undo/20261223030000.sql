create or replace function public.notifications_forget()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.notifications n
   where n.created_at < now() - interval '30 days'
     and private.notification_waiting_since(n) is null;
$$;
drop function public.chat_send_once(uuid,uuid,uuid,text,text[],uuid,uuid);
drop table private.chat_send_keys;
