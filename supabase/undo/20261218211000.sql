-- Keep installed permissions, settings and unrelated branches.
do $patch$
declare
  src text;
  target text;
begin
  src := pg_get_functiondef('private.live_update_send()'::regprocedure);
  target := $old$  v_kind text;
  v_online uuid[];$old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_send definition';
  end if;
  src := replace(src, target, $new$  v_kind text;$new$);
  target := $old$  when 'chat_messages' then
    if tg_op = 'INSERT' then
      v_online := private.chat_delivery_targets(new.thread_id);
    end if;$old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_send definition';
  end if;
  src := replace(src, target, $new$  when 'chat_messages' then$new$);
  target := $old$     where tm.thread_id = new.thread_id
       and (v_online is null or tm.member_id = any(v_online))
       and (new.author_id$old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_send definition';
  end if;
  src := replace(src, target, $new$     where tm.thread_id = new.thread_id
       and (new.author_id$new$);
  execute src;
  src := pg_get_functiondef('private.live_update_notifications_insert()'::regprocedure);
  target := $old$    with routing as materialized (
      select ids.thread_id, private.chat_delivery_targets(ids.thread_id) as targets
        from (select distinct thread_id from new_rows
               where kind = 'group' and message_id is not null and thread_id is not null) ids
    ), routed as materialized (
      select n.* from new_rows n
        left join routing r on r.thread_id=n.thread_id
       where r.targets is null or n.kind <> 'group' or n.message_id is null
          or n.member_id = any(r.targets)
    ), picked as ($old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_notifications_insert definition';
  end if;
  src := replace(src, target, $new$    with picked as ($new$);
  target := $old$        from routed n
$old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_notifications_insert definition';
  end if;
  src := replace(src, target, $new$        from new_rows n
$new$);
  execute src;
  src := pg_get_functiondef('private.live_update_notifications_update()'::regprocedure);
  target := $old$    with routing as materialized (
      select ids.thread_id, private.chat_delivery_targets(ids.thread_id) as targets
        from (select distinct thread_id from new_rows
               where kind = 'group' and message_id is not null and thread_id is not null) ids
    ), routed as materialized (
      select n.* from new_rows n join old_rows prev on prev.id=n.id
        left join routing r on r.thread_id=n.thread_id
       where r.targets is null or n.kind <> 'group' or n.message_id is null or n.message_id is not distinct from prev.message_id
          or n.member_id = any(r.targets)
    ), picked as ($old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_notifications_update definition';
  end if;
  src := replace(src, target, $new$    with picked as ($new$);
  target := $old$        from routed n
$old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_notifications_update definition';
  end if;
  src := replace(src, target, $new$        from new_rows n
$new$);
  execute src;
end;
$patch$;

drop function private.chat_delivery_targets(uuid);
drop table private.chat_delivery_config;
