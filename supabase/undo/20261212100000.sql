-- Undo 20261212100000: the read mark's live update without its time again
-- (20261210010000's function, unchanged).

create or replace function private.live_update_chat_thread_members_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from new_rows) then
    return null;
  end if;

  begin
    with changed as materialized (
      select n.thread_id, n.member_id
        from new_rows n
        join old_rows o on o.thread_id = n.thread_id and o.member_id = n.member_id
       where n is distinct from o
    ),
    thread_sizes as (
      select tm.thread_id, t.kind, count(*)::integer as cnt
        from (select distinct thread_id from changed) d
        join public.chat_threads t on t.id = d.thread_id
        join public.chat_thread_members tm on tm.thread_id = d.thread_id
       group by tm.thread_id, t.kind
    ),
    targets as (
      select 0 as priority,
             m.id as recipient_id,
             c.thread_id,
             c.member_id
        from changed c
        join public.members m on m.id = c.member_id and m.status = 'active'
      union all
      select 1 as priority,
             m.id as recipient_id,
             c.thread_id,
             c.member_id
        from changed c
        join thread_sizes ts on ts.thread_id = c.thread_id and (ts.kind = 'direct' or ts.cnt <= 10)
        join public.chat_thread_members tm on tm.thread_id = c.thread_id and tm.member_id <> c.member_id
        join public.members m on m.id = tm.member_id and m.status = 'active'
       where private.live_member_sees_actor(m.id, m.is_admin, c.member_id)
    ),
    picked as (
      select distinct on (recipient_id)
             recipient_id,
             thread_id,
             member_id
        from targets
       order by recipient_id, priority, thread_id, member_id
    ),
    prepared as (
      select p.*, gen_random_uuid() as gen_id
        from picked p
    )
    insert into realtime.messages (id, payload, event, topic, private, extension)
    select p.gen_id,
           jsonb_build_object(
             'id', p.gen_id,
             'op', 'UPDATE',
             'thread_id', p.thread_id,
             'k', 'row',
             'table', 'chat_thread_members',
             'record', jsonb_build_object(
               'thread_id', p.thread_id,
               'member_id', p.member_id
             )
           ),
           'thread_member',
           'member:' || p.recipient_id::text,
           true,
           'broadcast'
      from prepared p;
  exception when others then
    raise warning 'WarnSendingBroadcastMessage: %', sqlerrm;
  end;

  return null;
end;
$$;

revoke all on function private.live_update_chat_thread_members_update() from public, anon, authenticated;
