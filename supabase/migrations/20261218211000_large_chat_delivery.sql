-- Only enable after checking the maximum access-token lifetime and session
-- refresh timestamps. Null disables filtering. This is a routing hint only.
-- Durable bell rows, pushes, edits, removals and controls remain unchanged.
create table private.chat_delivery_config (
  singleton boolean primary key default true check (singleton),
  token_window interval check (token_window >= interval '70 minutes')
);
revoke all on private.chat_delivery_config from public, anon, authenticated, service_role;
insert into private.chat_delivery_config default values;

create function private.chat_delivery_targets(p_thread uuid) returns uuid[]
language plpgsql stable security definer set search_path = '' as $$
declare
  horizon interval;
begin
  select token_window into horizon from private.chat_delivery_config;
  if horizon is null or not exists (
    select 1 from public.chat_thread_members tm where tm.thread_id=p_thread offset 100
  ) then
    return null;
  end if;
  return array(
    select tm.member_id from public.chat_thread_members tm
     where tm.thread_id=p_thread and (
       exists (select 1 from auth.sessions s where s.user_id=tm.member_id
         and greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'UTC')
             >= now() - horizon)
       or exists (select 1 from private.chat_viewing v where v.thread_id=p_thread
         and v.member_id=tm.member_id and v.until>now())
     )
  );
exception when others then
  raise warning 'Chat routing unavailable (%)', sqlstate;
  return null;
end;
$$;
revoke all on function private.chat_delivery_targets(uuid) from public, anon, authenticated, service_role;

-- Keep installed permissions, settings and unrelated branches.
do $patch$
declare
  src text;
  target text;
begin
  src := pg_get_functiondef('private.live_update_send()'::regprocedure);
  target := $old$  v_kind text;$old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_send definition';
  end if;
  src := replace(src, target, $new$  v_kind text;
  v_online uuid[];$new$);
  target := $old$  when 'chat_messages' then$old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_send definition';
  end if;
  src := replace(src, target, $new$  when 'chat_messages' then
    if tg_op = 'INSERT' then
      v_online := private.chat_delivery_targets(new.thread_id);
    end if;$new$);
  target := $old$     where tm.thread_id = new.thread_id
       and (new.author_id$old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_send definition';
  end if;
  src := replace(src, target, $new$     where tm.thread_id = new.thread_id
       and (v_online is null or tm.member_id = any(v_online))
       and (new.author_id$new$);
  execute src;
  src := pg_get_functiondef('private.live_update_notifications_insert()'::regprocedure);
  target := $old$    with picked as ($old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_notifications_insert definition';
  end if;
  src := replace(src, target, $new$    with routing as materialized (
      select ids.thread_id, private.chat_delivery_targets(ids.thread_id) as targets
        from (select distinct thread_id from new_rows
               where kind = 'group' and message_id is not null and thread_id is not null) ids
    ), routed as materialized (
      select n.* from new_rows n
        left join routing r on r.thread_id=n.thread_id
       where r.targets is null or n.kind <> 'group' or n.message_id is null
          or n.member_id = any(r.targets)
    ), picked as ($new$);
  target := $old$        from new_rows n
$old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_notifications_insert definition';
  end if;
  src := replace(src, target, $new$        from routed n
$new$);
  execute src;
  src := pg_get_functiondef('private.live_update_notifications_update()'::regprocedure);
  target := $old$    with picked as ($old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_notifications_update definition';
  end if;
  src := replace(src, target, $new$    with routing as materialized (
      select ids.thread_id, private.chat_delivery_targets(ids.thread_id) as targets
        from (select distinct thread_id from new_rows
               where kind = 'group' and message_id is not null and thread_id is not null) ids
    ), routed as materialized (
      select n.* from new_rows n join old_rows prev on prev.id=n.id
        left join routing r on r.thread_id=n.thread_id
       where r.targets is null or n.kind <> 'group' or n.message_id is null or n.message_id is not distinct from prev.message_id
          or n.member_id = any(r.targets)
    ), picked as ($new$);
  target := $old$        from new_rows n
$old$;
  if array_length(string_to_array(src, target), 1) is distinct from 2 then
    raise exception 'Unexpected live_update_notifications_update definition';
  end if;
  src := replace(src, target, $new$        from routed n
$new$);
  execute src;
end;
$patch$;
