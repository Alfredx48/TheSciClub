-- Keep send tokens out of public messages. Apply before updating the app.
-- Undo after reverting the client with supabase/undo/20261223030000.sql.
create table private.chat_send_keys (
  author_id uuid not null references auth.users(id) on delete cascade,
  send_key uuid not null,
  created_at timestamptz not null default now(),
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  primary key(author_id, send_key),
  unique(message_id)
);
create index chat_send_keys_created on private.chat_send_keys(created_at);
alter table private.chat_send_keys enable row level security;
revoke all on private.chat_send_keys from public, anon, authenticated;
grant select, insert on private.chat_send_keys to authenticated;
create policy read_own_send on private.chat_send_keys for select to authenticated
 using (author_id = (select auth.uid()));
create policy record_own_send on private.chat_send_keys for insert to authenticated
 with check (author_id = (select auth.uid()) and exists (
   select from public.chat_messages m where m.id=message_id and m.author_id=(select auth.uid())
 ));

-- Serialize only identical attempts. Both the insert and the replay read
-- use the caller's existing message policies and column permissions.
create function public.chat_send_once(
  sender uuid, conversation uuid, token uuid, words text,
  photos text[], reply uuid, shared uuid
) returns setof public.chat_messages
language plpgsql security invoker set search_path='' as $$
declare
  saved uuid;
begin
  if sender is null or sender is distinct from auth.uid() or token is null then
    raise insufficient_privilege using message='Sign in again to send this message.';
  end if;
  if not pg_try_advisory_xact_lock(hashtextextended(sender::text || token::text, 4214)) then
    raise lock_not_available using message='This message is still being saved.';
  end if;
  select message_id into saved from private.chat_send_keys
    where author_id=sender and send_key=token;
  if found then
    if not exists(select from public.chat_messages m where m.id=saved
      and m.author_id=sender and m.thread_id=conversation and m.body=words
      and m.attachments=photos and m.reply_to is not distinct from reply
      and m.shared_post_id is not distinct from shared and m.removed_at is null) then
      raise invalid_parameter_value using message='Check the conversation before sending again.';
    end if;
    return query select m.* from public.chat_messages m
      where m.id=saved and m.author_id=sender and m.thread_id=conversation;
    return;
  end if;
  insert into public.chat_messages(author_id,thread_id,body,attachments,reply_to,shared_post_id)
    values(sender,conversation,words,photos,reply,shared) returning id into saved;
  insert into private.chat_send_keys(author_id,send_key,message_id) values(sender,token,saved);
  return query select m.* from public.chat_messages m where m.id=saved;
end;
$$;
revoke all on function public.chat_send_once(uuid,uuid,uuid,text,text[],uuid,uuid) from public,anon;
grant execute on function public.chat_send_once(uuid,uuid,uuid,text,text[],uuid,uuid) to authenticated;

-- Reuse daily maintenance. The client stops replaying after one day.
create or replace function public.notifications_forget()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from private.chat_send_keys where created_at < now() - interval '2 days';
  delete from public.notifications n
   where n.created_at < now() - interval '30 days'
     and private.notification_waiting_since(n) is null;
$$;
