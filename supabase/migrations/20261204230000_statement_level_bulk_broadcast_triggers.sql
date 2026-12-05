-- ============================================================================
-- Statement-level bulk broadcast triggers for notifications & chat_thread_members
-- ============================================================================
-- 20261204210000 attached FOR EACH ROW triggers on public.notifications and
-- public.chat_thread_members. A bulk UPDATE (for example marking 50
-- notifications seen, or notifications_read_with_chat marking a thread's
-- notifications read, or inserting 10 group members at once) fired
-- realtime.send() once per affected row — even when an UPDATE changed no
-- column values.
--
-- Replace both with FOR EACH STATEMENT triggers using transition tables
-- (separate INSERT and UPDATE triggers because PostgreSQL requires a single
-- event per trigger when REFERENCING transition tables, and does not allow
-- OLD/NEW column references in a statement trigger's WHEN clause; the UPDATE
-- triggers instead filter `n is distinct from o` against the OLD transition
-- table so no-op updates emit zero broadcasts). Each statement emits at most
-- one broadcast per (recipient member, table).
--
-- Probe: supabase/tests/perf-b-broadcast-privacy.sql
-- Undo:  supabase/undo/20261204230000.sql
-- ============================================================================

-- ----------------------------------------- 1. notifications statement triggers
create or replace function private.live_update_notifications_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  payload jsonb;
begin
  if not exists (select 1 from new_rows) then
    return null;
  end if;

  for r in
    select distinct on (m.id)
           m.id as recipient_id,
           n.id as row_id,
           n.kind,
           n.member_id
      from new_rows n
      join public.members m on m.id = n.member_id and m.status = 'active'
      left join public.chat_topics t on t.id = n.topic_id
      left join public.chat_rooms rm on rm.id = t.room_id
     where private.live_member_sees_actor(m.id, m.is_admin, n.actor_id)
       and not (n.kind in ('report', 'blocks_weekly') and not m.is_admin)
       and (
         t.id is null
         or (
           (rm.opened_at is not null or m.is_admin)
           and private.live_member_sees_actor(m.id, m.is_admin, t.author_id)
         )
       )
     order by m.id, n.created_at desc, n.id desc
  loop
    payload := jsonb_build_object(
      'k', 'row',
      'table', 'notifications',
      'op', 'INSERT',
      'record', jsonb_build_object(
        'id', r.row_id,
        'kind', r.kind,
        'member_id', r.member_id
      )
    );
    perform realtime.send(payload, 'INSERT', 'member:' || r.recipient_id::text, true);
  end loop;

  return null;
end;
$$;

revoke all on function private.live_update_notifications_insert() from public, anon, authenticated;

create or replace function private.live_update_notifications_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  payload jsonb;
begin
  if not exists (select 1 from new_rows) then
    return null;
  end if;

  for r in
    select distinct on (m.id)
           m.id as recipient_id,
           n.id as row_id,
           n.kind,
           n.member_id
      from new_rows n
      join old_rows o on o.id = n.id
      join public.members m on m.id = n.member_id and m.status = 'active'
      left join public.chat_topics t on t.id = n.topic_id
      left join public.chat_rooms rm on rm.id = t.room_id
     where n is distinct from o
       and private.live_member_sees_actor(m.id, m.is_admin, n.actor_id)
       and not (n.kind in ('report', 'blocks_weekly') and not m.is_admin)
       and (
         t.id is null
         or (
           (rm.opened_at is not null or m.is_admin)
           and private.live_member_sees_actor(m.id, m.is_admin, t.author_id)
         )
       )
     order by m.id, n.created_at desc, n.id desc
  loop
    payload := jsonb_build_object(
      'k', 'row',
      'table', 'notifications',
      'op', 'UPDATE',
      'record', jsonb_build_object(
        'id', r.row_id,
        'kind', r.kind,
        'member_id', r.member_id
      )
    );
    perform realtime.send(payload, 'UPDATE', 'member:' || r.recipient_id::text, true);
  end loop;

  return null;
end;
$$;

revoke all on function private.live_update_notifications_update() from public, anon, authenticated;

drop trigger if exists z_live_update_notifications on public.notifications;
drop trigger if exists z_live_update_notifications_insert on public.notifications;
drop trigger if exists z_live_update_notifications_update on public.notifications;

create trigger z_live_update_notifications_insert
  after insert on public.notifications
  referencing new table as new_rows
  for each statement execute function private.live_update_notifications_insert();

create trigger z_live_update_notifications_update
  after update on public.notifications
  referencing old table as old_rows new table as new_rows
  for each statement execute function private.live_update_notifications_update();

-- ----------------------------------------- 2. chat_thread_members statement triggers
create or replace function private.live_update_chat_thread_members_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  payload jsonb;
begin
  if not exists (select 1 from new_rows) then
    return null;
  end if;

  for r in
    with thread_sizes as (
      select tm.thread_id, t.kind, count(*)::integer as cnt
        from (select distinct thread_id from new_rows) d
        join public.chat_threads t on t.id = d.thread_id
        join public.chat_thread_members tm on tm.thread_id = d.thread_id
       group by tm.thread_id, t.kind
    ),
    targets as (
      -- Always notify the member themselves (if active) for badges & chat list.
      select 0 as priority,
             m.id as recipient_id,
             n.thread_id,
             n.member_id
        from new_rows n
        join public.members m on m.id = n.member_id and m.status = 'active'
      union all
      -- Fan out to other members ONLY for direct chats or groups <= 10.
      select 1 as priority,
             m.id as recipient_id,
             n.thread_id,
             n.member_id
        from new_rows n
        join thread_sizes ts on ts.thread_id = n.thread_id and (ts.kind = 'direct' or ts.cnt <= 10)
        join public.chat_thread_members tm on tm.thread_id = n.thread_id and tm.member_id <> n.member_id
        join public.members m on m.id = tm.member_id and m.status = 'active'
       where private.live_member_sees_actor(m.id, m.is_admin, n.member_id)
    )
    select distinct on (recipient_id)
           recipient_id,
           thread_id,
           member_id
      from targets
     order by recipient_id, priority, thread_id, member_id
  loop
    payload := jsonb_build_object(
      'k', 'row',
      'table', 'chat_thread_members',
      'op', 'INSERT',
      'record', jsonb_build_object(
        'thread_id', r.thread_id,
        'member_id', r.member_id
      )
    );
    perform realtime.send(payload, 'INSERT', 'member:' || r.recipient_id::text, true);
  end loop;

  return null;
end;
$$;

revoke all on function private.live_update_chat_thread_members_insert() from public, anon, authenticated;

create or replace function private.live_update_chat_thread_members_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  payload jsonb;
begin
  if not exists (select 1 from new_rows) then
    return null;
  end if;

  for r in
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
      -- Always notify the member themselves (if active) for badges & chat list.
      select 0 as priority,
             m.id as recipient_id,
             c.thread_id,
             c.member_id
        from changed c
        join public.members m on m.id = c.member_id and m.status = 'active'
      union all
      -- Fan out read receipts to other members ONLY for direct chats or groups <= 10.
      select 1 as priority,
             m.id as recipient_id,
             c.thread_id,
             c.member_id
        from changed c
        join thread_sizes ts on ts.thread_id = c.thread_id and (ts.kind = 'direct' or ts.cnt <= 10)
        join public.chat_thread_members tm on tm.thread_id = c.thread_id and tm.member_id <> c.member_id
        join public.members m on m.id = tm.member_id and m.status = 'active'
       where private.live_member_sees_actor(m.id, m.is_admin, c.member_id)
    )
    select distinct on (recipient_id)
           recipient_id,
           thread_id,
           member_id
      from targets
     order by recipient_id, priority, thread_id, member_id
  loop
    payload := jsonb_build_object(
      'k', 'row',
      'table', 'chat_thread_members',
      'op', 'UPDATE',
      'record', jsonb_build_object(
        'thread_id', r.thread_id,
        'member_id', r.member_id
      )
    );
    perform realtime.send(payload, 'UPDATE', 'member:' || r.recipient_id::text, true);
  end loop;

  return null;
end;
$$;

revoke all on function private.live_update_chat_thread_members_update() from public, anon, authenticated;

drop trigger if exists z_live_update_chat_thread_members on public.chat_thread_members;
drop trigger if exists z_live_update_chat_thread_members_insert on public.chat_thread_members;
drop trigger if exists z_live_update_chat_thread_members_update on public.chat_thread_members;

create trigger z_live_update_chat_thread_members_insert
  after insert on public.chat_thread_members
  referencing new table as new_rows
  for each statement execute function private.live_update_chat_thread_members_insert();

create trigger z_live_update_chat_thread_members_update
  after update on public.chat_thread_members
  referencing old table as old_rows new table as new_rows
  for each statement execute function private.live_update_chat_thread_members_update();

notify pgrst, 'reload schema';
