-- Undo 20261204231000_set_based_broadcast_and_typing_cap.sql
-- Restores the realtime.send() loop implementations from 20261204210000 and
-- 20261204230000 and removes the > 25 typing cap.

create or replace function public.chat_send_typing(p_thread uuid, p_said text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  v_kind text;
  r record;
  payload jsonb;
begin
  if me is null or p_thread is null or p_said not in ('typing', 'stopped') then
    return;
  end if;
  if not public.is_active_member() or not public.is_thread_member(p_thread) then
    return;
  end if;

  select t.kind into v_kind from public.chat_threads t where t.id = p_thread;
  if v_kind is null then
    return;
  end if;

  payload := jsonb_build_object(
    'k', 'typing',
    'thread_id', p_thread,
    'member', me,
    'said', p_said
  );

  for r in
    select m.id
      from public.chat_thread_members tm
      join public.members m on m.id = tm.member_id and m.status = 'active'
     where tm.thread_id = p_thread
       and m.id <> me
       and private.live_member_sees_actor(m.id, m.is_admin, me)
       and not (
         v_kind = 'direct' and exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = m.id and b.blocked_id = me)
               or (b.blocker_id = me and b.blocked_id = m.id)
         )
       )
  loop
    perform realtime.send(payload, 'typing', 'member:' || r.id::text, true);
  end loop;
end;
$$;

revoke all on function public.chat_send_typing(uuid, text) from public, anon;
grant execute on function public.chat_send_typing(uuid, text) to authenticated;

create or replace function private.live_update_member_blocks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  a uuid := coalesce(new.blocker_id, old.blocker_id);
  b uuid := coalesce(new.blocked_id, old.blocked_id);
  r record;
  payload jsonb := jsonb_build_object('k', 'blocks');
begin
  for r in
    select m.id from public.members m
     where m.id in (a, b) and m.status = 'active'
  loop
    perform realtime.send(payload, 'control', 'member:' || r.id::text, true);
  end loop;
  return null;
end;
$$;

revoke all on function private.live_update_member_blocks() from public, anon, authenticated;

create or replace function private.live_update_send()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_kind text;
  v_cnt integer;
  v_room text;
  v_opened timestamptz;
  v_topic_author uuid;
  v_post_author uuid;
  v_post_removed timestamptz;
  v_msg_author uuid;
  v_msg_removed timestamptz;
  v_actor uuid;
  v_target_member uuid;
  payload jsonb;
begin
  case tg_table_name
  when 'notifications' then
    select m.id, m.is_admin into r
      from public.members m
     where m.id = new.member_id and m.status = 'active';
    if not found then
      return null;
    end if;
    if not private.live_member_sees_actor(r.id, r.is_admin, new.actor_id) then
      return null;
    end if;
    if new.kind in ('report', 'blocks_weekly') and not r.is_admin then
      return null;
    end if;
    if new.topic_id is not null then
      select t.room_id, t.author_id, rm.opened_at
        into v_room, v_topic_author, v_opened
        from public.chat_topics t
        join public.chat_rooms rm on rm.id = t.room_id
       where t.id = new.topic_id;
      if found then
        if v_opened is null and not r.is_admin then
          return null;
        end if;
        if not private.live_member_sees_actor(r.id, r.is_admin, v_topic_author) then
          return null;
        end if;
      end if;
    end if;
    payload := jsonb_build_object(
      'k', 'row',
      'table', 'notifications',
      'op', tg_op,
      'record', jsonb_build_object(
        'id', new.id,
        'kind', new.kind,
        'member_id', new.member_id
      )
    );
    perform realtime.send(payload, tg_op, 'member:' || r.id::text, true);

  when 'chat_messages' then
    select t.kind into v_kind from public.chat_threads t where t.id = new.thread_id;
    if v_kind is null then
      return null;
    end if;
    payload := jsonb_build_object(
      'k', 'row',
      'table', 'chat_messages',
      'op', tg_op,
      'record', jsonb_build_object(
        'id', new.id,
        'thread_id', new.thread_id
      )
    );
    for r in
      select m.id
        from public.chat_thread_members tm
        join public.members m on m.id = tm.member_id and m.status = 'active'
       where tm.thread_id = new.thread_id
         and private.live_member_sees_actor(m.id, m.is_admin, new.author_id)
         and not (
           v_kind = 'direct' and exists (
             select 1
               from public.chat_thread_members other
               join public.member_blocks b
                 on (b.blocker_id = m.id and b.blocked_id = other.member_id)
                 or (b.blocker_id = other.member_id and b.blocked_id = m.id and not m.is_admin)
              where other.thread_id = new.thread_id
                and other.member_id <> m.id
           )
         )
    loop
      perform realtime.send(payload, tg_op, 'member:' || r.id::text, true);
    end loop;

  when 'chat_message_reactions' then
    select t.kind, msg.author_id, msg.removed_at
      into v_kind, v_msg_author, v_msg_removed
      from public.chat_threads t
      join public.chat_messages msg on msg.id = new.target_id and msg.thread_id = t.id
     where t.id = new.thread_id;
    if v_kind is null or v_msg_removed is not null then
      return null;
    end if;
    payload := jsonb_build_object(
      'k', 'row',
      'table', 'chat_message_reactions',
      'op', tg_op,
      'record', jsonb_build_object(
        'target_id', new.target_id,
        'thread_id', new.thread_id
      )
    );
    for r in
      select m.id
        from public.chat_thread_members tm
        join public.members m on m.id = tm.member_id and m.status = 'active'
       where tm.thread_id = new.thread_id
         and private.live_member_sees_actor(m.id, m.is_admin, new.member_id)
         and private.live_member_sees_actor(m.id, m.is_admin, v_msg_author)
         and not (
           v_kind = 'direct' and exists (
             select 1
               from public.chat_thread_members other
               join public.member_blocks b
                 on (b.blocker_id = m.id and b.blocked_id = other.member_id)
                 or (b.blocker_id = other.member_id and b.blocked_id = m.id and not m.is_admin)
              where other.thread_id = new.thread_id
                and other.member_id <> m.id
           )
         )
    loop
      perform realtime.send(payload, tg_op, 'member:' || r.id::text, true);
    end loop;

  when 'chat_important_messages' then
    select t.kind into v_kind from public.chat_threads t where t.id = new.thread_id;
    if v_kind is null then
      return null;
    end if;
    payload := jsonb_build_object(
      'k', 'row',
      'table', 'chat_important_messages',
      'op', tg_op,
      'record', jsonb_build_object(
        'message_id', new.message_id,
        'thread_id', new.thread_id
      )
    );
    for r in
      select m.id
        from public.chat_thread_members tm
        join public.members m on m.id = tm.member_id and m.status = 'active'
       where tm.thread_id = new.thread_id
    loop
      perform realtime.send(payload, tg_op, 'member:' || r.id::text, true);
    end loop;

  when 'chat_important_acks' then
    payload := jsonb_build_object(
      'k', 'row',
      'table', 'chat_important_acks',
      'op', tg_op,
      'record', jsonb_build_object(
        'message_id', new.message_id,
        'thread_id', new.thread_id
      )
    );
    for r in
      select m.id
        from public.chat_thread_members tm
        join public.members m on m.id = tm.member_id and m.status = 'active'
       where tm.thread_id = new.thread_id
         and private.live_member_sees_actor(m.id, m.is_admin, new.member_id)
    loop
      perform realtime.send(payload, tg_op, 'member:' || r.id::text, true);
    end loop;

  when 'chat_thread_members' then
    payload := jsonb_build_object(
      'k', 'row',
      'table', 'chat_thread_members',
      'op', tg_op,
      'record', jsonb_build_object(
        'thread_id', new.thread_id,
        'member_id', new.member_id
      )
    );
    if exists (select 1 from public.members m where m.id = new.member_id and m.status = 'active') then
      perform realtime.send(payload, tg_op, 'member:' || new.member_id::text, true);
    end if;
    select t.kind into v_kind from public.chat_threads t where t.id = new.thread_id;
    select count(*)::integer into v_cnt
      from public.chat_thread_members tm
     where tm.thread_id = new.thread_id;
    if v_kind = 'direct' or v_cnt <= 10 then
      for r in
        select m.id
          from public.chat_thread_members tm
          join public.members m on m.id = tm.member_id and m.status = 'active'
         where tm.thread_id = new.thread_id
           and m.id <> new.member_id
           and private.live_member_sees_actor(m.id, m.is_admin, new.member_id)
      loop
        perform realtime.send(payload, tg_op, 'member:' || r.id::text, true);
      end loop;
    end if;

  when 'chat_posts' then
    select t.room_id, t.author_id, rm.opened_at
      into v_room, v_topic_author, v_opened
      from public.chat_topics t
      join public.chat_rooms rm on rm.id = t.room_id
     where t.id = new.topic_id;
    if not found then
      return null;
    end if;
    v_actor := coalesce(
      new.author_id,
      (select a.member_id from private.chat_anonymous_posts a where a.post_id = new.id)
    );
    payload := jsonb_build_object(
      'k', 'row',
      'table', 'chat_posts',
      'op', tg_op,
      'record', jsonb_build_object(
        'id', new.id,
        'topic_id', new.topic_id
      )
    );
    for r in
      select m.id
        from private.chat_topic_watchers w
        join public.members m on m.id = w.member_id and m.status = 'active'
       where w.topic_id = new.topic_id
         and w.expires_at > now()
         and (v_opened is not null or m.is_admin)
         and private.live_member_sees_actor(m.id, m.is_admin, v_actor)
         and private.live_member_sees_actor(m.id, m.is_admin, v_topic_author)
    loop
      perform realtime.send(payload, tg_op, 'member:' || r.id::text, true);
    end loop;

  when 'chat_post_reactions' then
    select t.room_id, t.author_id, rm.opened_at, p.author_id, p.removed_at
      into v_room, v_topic_author, v_opened, v_post_author, v_post_removed
      from public.chat_posts p
      join public.chat_topics t on t.id = p.topic_id
      join public.chat_rooms rm on rm.id = t.room_id
     where p.id = new.target_id;
    if not found or v_post_removed is not null then
      return null;
    end if;
    v_actor := coalesce(
      v_post_author,
      (select a.member_id from private.chat_anonymous_posts a where a.post_id = new.target_id)
    );
    payload := jsonb_build_object(
      'k', 'row',
      'table', 'chat_post_reactions',
      'op', tg_op,
      'record', jsonb_build_object(
        'target_id', new.target_id,
        'topic_id', new.topic_id
      )
    );
    for r in
      select m.id
        from private.chat_topic_watchers w
        join public.members m on m.id = w.member_id and m.status = 'active'
       where w.topic_id = new.topic_id
         and w.expires_at > now()
         and (v_opened is not null or m.is_admin)
         and private.live_member_sees_actor(m.id, m.is_admin, new.member_id)
         and private.live_member_sees_actor(m.id, m.is_admin, v_actor)
         and private.live_member_sees_actor(m.id, m.is_admin, v_topic_author)
    loop
      perform realtime.send(payload, tg_op, 'member:' || r.id::text, true);
    end loop;

  when 'club_partners' then
    v_target_member := coalesce(new.member_id, old.member_id);
    if v_target_member is not null and exists (
      select 1 from public.members m where m.id = v_target_member and m.status = 'active'
    ) then
      payload := jsonb_build_object(
        'k', 'row',
        'table', 'club_partners',
        'op', tg_op,
        'record', jsonb_build_object('member_id', v_target_member)
      );
      perform realtime.send(payload, tg_op, 'member:' || v_target_member::text, true);
    end if;

  when 'event_check_ins' then
    payload := jsonb_build_object(
      'k', 'row',
      'table', 'event_check_ins',
      'op', tg_op,
      'record', jsonb_build_object(
        'event_id', new.event_id,
        'member_id', new.member_id
      )
    );
    for r in
      select distinct m.id
        from public.members m
        join public.events e on e.id = new.event_id
       where m.status = 'active'
         and (
           m.id = new.member_id
           or m.is_admin
           or (
             e.feed_id is null
             and e.organization_id is not null
             and exists (
               select 1
                 from public.organization_representatives rep
                 join public.organizations o on o.id = rep.organization_id and o.removed_at is null
                where rep.organization_id = e.organization_id
                  and rep.member_id = m.id
             )
           )
           or (
             e.feed_id is null
             and e.organization_id is null
             and e.added_by = m.id
           )
         )
    loop
      perform realtime.send(payload, tg_op, 'member:' || r.id::text, true);
    end loop;
  end case;

  return null;
end;
$$;

revoke all on function private.live_update_send() from public, anon, authenticated;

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
           m.id as recipient_id, n.id as row_id, n.kind, n.member_id
      from new_rows n
      join public.members m on m.id = n.member_id and m.status = 'active'
      left join public.chat_topics t on t.id = n.topic_id
      left join public.chat_rooms rm on rm.id = t.room_id
     where private.live_member_sees_actor(m.id, m.is_admin, n.actor_id)
       and not (n.kind in ('report', 'blocks_weekly') and not m.is_admin)
       and (t.id is null or ((rm.opened_at is not null or m.is_admin) and private.live_member_sees_actor(m.id, m.is_admin, t.author_id)))
     order by m.id, n.created_at desc, n.id desc
  loop
    payload := jsonb_build_object(
      'k', 'row', 'table', 'notifications', 'op', 'INSERT',
      'record', jsonb_build_object('id', r.row_id, 'kind', r.kind, 'member_id', r.member_id)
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
           m.id as recipient_id, n.id as row_id, n.kind, n.member_id
      from new_rows n
      join old_rows o on o.id = n.id
      join public.members m on m.id = n.member_id and m.status = 'active'
      left join public.chat_topics t on t.id = n.topic_id
      left join public.chat_rooms rm on rm.id = t.room_id
     where n is distinct from o
       and private.live_member_sees_actor(m.id, m.is_admin, n.actor_id)
       and not (n.kind in ('report', 'blocks_weekly') and not m.is_admin)
       and (t.id is null or ((rm.opened_at is not null or m.is_admin) and private.live_member_sees_actor(m.id, m.is_admin, t.author_id)))
     order by m.id, n.created_at desc, n.id desc
  loop
    payload := jsonb_build_object(
      'k', 'row', 'table', 'notifications', 'op', 'UPDATE',
      'record', jsonb_build_object('id', r.row_id, 'kind', r.kind, 'member_id', r.member_id)
    );
    perform realtime.send(payload, 'UPDATE', 'member:' || r.recipient_id::text, true);
  end loop;
  return null;
end;
$$;

revoke all on function private.live_update_notifications_update() from public, anon, authenticated;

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
      select 0 as priority, m.id as recipient_id, n.thread_id, n.member_id
        from new_rows n join public.members m on m.id = n.member_id and m.status = 'active'
      union all
      select 1 as priority, m.id as recipient_id, n.thread_id, n.member_id
        from new_rows n
        join thread_sizes ts on ts.thread_id = n.thread_id and (ts.kind = 'direct' or ts.cnt <= 10)
        join public.chat_thread_members tm on tm.thread_id = n.thread_id and tm.member_id <> n.member_id
        join public.members m on m.id = tm.member_id and m.status = 'active'
       where private.live_member_sees_actor(m.id, m.is_admin, n.member_id)
    )
    select distinct on (recipient_id) recipient_id, thread_id, member_id
      from targets order by recipient_id, priority, thread_id, member_id
  loop
    payload := jsonb_build_object(
      'k', 'row', 'table', 'chat_thread_members', 'op', 'INSERT',
      'record', jsonb_build_object('thread_id', r.thread_id, 'member_id', r.member_id)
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
        from new_rows n join old_rows o on o.thread_id = n.thread_id and o.member_id = n.member_id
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
      select 0 as priority, m.id as recipient_id, c.thread_id, c.member_id
        from changed c join public.members m on m.id = c.member_id and m.status = 'active'
      union all
      select 1 as priority, m.id as recipient_id, c.thread_id, c.member_id
        from changed c
        join thread_sizes ts on ts.thread_id = c.thread_id and (ts.kind = 'direct' or ts.cnt <= 10)
        join public.chat_thread_members tm on tm.thread_id = c.thread_id and tm.member_id <> c.member_id
        join public.members m on m.id = tm.member_id and m.status = 'active'
       where private.live_member_sees_actor(m.id, m.is_admin, c.member_id)
    )
    select distinct on (recipient_id) recipient_id, thread_id, member_id
      from targets order by recipient_id, priority, thread_id, member_id
  loop
    payload := jsonb_build_object(
      'k', 'row', 'table', 'chat_thread_members', 'op', 'UPDATE',
      'record', jsonb_build_object('thread_id', r.thread_id, 'member_id', r.member_id)
    );
    perform realtime.send(payload, 'UPDATE', 'member:' || r.recipient_id::text, true);
  end loop;
  return null;
end;
$$;

revoke all on function private.live_update_chat_thread_members_update() from public, anon, authenticated;

drop function if exists private.live_broadcast_to_members(uuid[], text, jsonb);

notify pgrst, 'reload schema';
