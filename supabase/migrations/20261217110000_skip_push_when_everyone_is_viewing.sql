CREATE OR REPLACE FUNCTION public.push_notify_enqueue()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  actor uuid := auth.uid();
begin
  if tg_table_name = 'chat_messages' then
    if new.notice is null and exists (
      select 1 from public.chat_thread_members tm
       where tm.thread_id = new.thread_id
         and tm.member_id is distinct from new.author_id
         and not exists (
           select 1 from private.chat_viewing v
            where v.thread_id = tm.thread_id and v.member_id = tm.member_id
              and v.until > clock_timestamp()
         )
    ) then
      perform public.push_notify_send('message', jsonb_build_object('id', new.id));
    end if;
  elsif tg_table_name = 'chat_posts' then
    perform public.push_notify_send('post', jsonb_build_object('id', new.id));
  elsif tg_table_name = 'chat_thread_members' then
    if actor is not null and actor <> new.member_id then
      perform public.push_notify_send('group_add', jsonb_build_object(
        'thread_id', new.thread_id, 'member_id', new.member_id, 'by', actor));
    end if;
  elsif tg_table_name = 'chat_reports' then
    perform public.push_notify_send('report', jsonb_build_object('id', new.id));
  elsif tg_table_name = 'chat_post_likes' then
    perform public.push_notify_send('like', jsonb_build_object(
      'post_id', new.post_id, 'member_id', new.member_id));
  elsif tg_table_name = 'members' then
    if new.invite_id is not null then
      perform public.push_notify_send('member_joined', jsonb_build_object('id', new.id));
    end if;
  end if;
  return null;
exception when others then
  raise warning 'push_notify_enqueue: %', sqlerrm;
  return null;
end;
$function$;
