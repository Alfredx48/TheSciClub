-- ============================================================================
-- A read mark's live update carries the time it was read through
-- ============================================================================
-- "Chats seem to be incredibly inefficient. The chat tab slowed to a crawl
-- yesterday when only four of us started hammering the chat at the same time."
-- (the owner, 2026-12-12)
--
-- 20261210010000 sends each conversation member a thread_member frame when a
-- member's read mark moves, with the thread and member ids only. The open
-- conversation's read receipts (src/lib/chat/read-receipts.ts) need the time,
-- so without it every phone re-read the conversation's whole member list for
-- every read mark: in a group of four, sixteen reads for each message.
--
-- The frame now carries last_read_at as well, and the app applies it as it
-- comes. Only that field is added; nothing else about who hears it changes
-- (active members, two-way blocks with the administrator exception, read
-- receipts live only in pairs and groups of up to ten). Apps that do not know
-- the field ignore it, as before.
--
-- Undo: supabase/undo/20261212100000.sql (20261210010000's function again).
-- ============================================================================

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
      select n.thread_id, n.member_id, n.last_read_at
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
             c.member_id,
             c.last_read_at
        from changed c
        join public.members m on m.id = c.member_id and m.status = 'active'
      union all
      select 1 as priority,
             m.id as recipient_id,
             c.thread_id,
             c.member_id,
             c.last_read_at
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
             member_id,
             last_read_at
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
               'member_id', p.member_id,
               'last_read_at', p.last_read_at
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

notify pgrst, 'reload schema';
