-- ============================================================================
-- Per-member private Broadcast live updates for Chat, badges, and typing
-- ============================================================================
-- Expands staging's member:<uid> Broadcast channel (20261208131000) to carry
-- all live chat updates (conversations, open topics, read receipts, important
-- messages/acks, typing, event check-ins, and instant pause/block control
-- frames) over ONE private channel per active member with no duplicate
-- triggers or policies:
--   - Replaces 20261208131000's policy and four per-row/partial triggers on
--     notifications and chat_thread_members with a single SELECT-only policy
--     (private.live_update_may_join) and statement-level transition-table
--     triggers that enforce active membership, two-way blocks (with the admin
--     exception), closed rooms, admin-only notification kinds, and no-op /
--     pushed_at-only update suppression.
--   - Preserves event names 'notification' and 'thread_member' (with
--     backward-compatible top-level op/id/kind/count/thread_id fields plus
--     k/table/record) so already-running web/app builds from 20261208131000
--     keep receiving badge and conversation-list signals without interruption.
--   - Set-based `INSERT INTO realtime.messages (...) SELECT ...` (no PL/pgSQL
--     loops), matching realtime.send()'s columns and WarnSendingBroadcastMessage
--     exception handling so a missing daily partition never fails user writes.
--   - Live read receipts capped to direct chats and groups <= 10; live typing
--     via `public.chat_send_typing` capped to direct chats and groups <= 25.
--   - Open-topic watchers (`private.chat_topic_watchers`, 3-min TTL) so
--     `chat_posts` and `chat_post_reactions` fan out only to active watchers.
--   - Immediate pause (`{"k":"paused"}`) and two-way block (`{"k":"blocks"}`)
--     control frames.
--   - All tables stay in `supabase_realtime` and `typing:<thread>` policies
--     stay in place so older store apps continue working on postgres_changes.
--   - No trigger on `club_partners` (dropped from realtime in 20261208130000;
--     no production screen subscribes to it).
--
-- Probes: supabase/tests/perf-b-broadcast-privacy.sql,
--         supabase/tests/member-broadcast-privacy.sql
-- Undo:   supabase/undo/20261210010000.sql
-- ============================================================================

-- ----------------- 0. drop 20261208131000 triggers/functions/policy cleanly
drop trigger if exists chat_thread_members_broadcast_update on public.chat_thread_members;
drop trigger if exists chat_thread_members_broadcast_insert on public.chat_thread_members;
drop trigger if exists notifications_broadcast_update on public.notifications;
drop trigger if exists notifications_broadcast_insert on public.notifications;

drop function if exists private.broadcast_member_thread_change();
drop function if exists private.broadcast_member_notification_update();
drop function if exists private.broadcast_member_notification_insert();

drop policy if exists "a member hears their own badge and notification channel" on realtime.messages;

-- ----------------------------------------- 1. channel join policy (member:<uid>)
create or replace function private.live_update_may_join(topic text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select topic is not null
     and auth.uid() is not null
     and topic = ('member:' || auth.uid()::text)
     and public.is_active_member();
$$;

revoke all on function private.live_update_may_join(text) from public, anon;
grant execute on function private.live_update_may_join(text) to authenticated;

drop policy if exists "a member joins their own private live-update channel" on realtime.messages;
create policy "a member joins their own private live-update channel"
  on realtime.messages
  for select
  to authenticated
  using (
    extension = 'broadcast'
    and private.live_update_may_join((select realtime.topic()))
  );

-- ----------------------------------------- 2. shared block visibility helper
create or replace function private.live_member_sees_actor(
  viewer_id uuid,
  viewer_is_admin boolean,
  actor_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select actor_id is null
     or actor_id = viewer_id
     or not exists (
       select 1 from public.member_blocks b
        where (b.blocker_id = viewer_id and b.blocked_id = actor_id)
           or (b.blocker_id = actor_id and b.blocked_id = viewer_id and not viewer_is_admin)
     );
$$;

revoke all on function private.live_member_sees_actor(uuid, boolean, uuid) from public, anon, authenticated;

-- ----------------------------------------- 3. set-based broadcast helper
create or replace function private.live_broadcast_to_members(
  p_recipients uuid[],
  p_event text,
  p_payload jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_recipients is null or cardinality(p_recipients) = 0 then
    return;
  end if;

  with deduped as (
    select distinct m as member_id
      from unnest(p_recipients) as m
     where m is not null
  ),
  prepared as (
    select d.member_id, gen_random_uuid() as gen_id
      from deduped d
  )
  insert into realtime.messages (id, payload, event, topic, private, extension)
  select p.gen_id,
         case when p_payload ? 'id' then p_payload
              else jsonb_set(p_payload, '{id}', to_jsonb(p.gen_id))
         end,
         p_event,
         'member:' || p.member_id::text,
         true,
         'broadcast'
    from prepared p;
exception when others then
  raise warning 'WarnSendingBroadcastMessage: %', sqlerrm;
end;
$$;

revoke all on function private.live_broadcast_to_members(uuid[], text, jsonb) from public, anon, authenticated;

-- ----------------------------------------- 4. open-topic watchers (3-min TTL)
create table if not exists private.chat_topic_watchers (
  topic_id uuid not null references public.chat_topics (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  expires_at timestamptz not null,
  primary key (topic_id, member_id)
);

create index if not exists chat_topic_watchers_member_idx
  on private.chat_topic_watchers (member_id);

revoke all on private.chat_topic_watchers from public, anon, authenticated;

create or replace function public.chat_watch_topic(p_topic uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  v_room text;
begin
  if me is null or p_topic is null or not public.is_active_member() then
    return;
  end if;

  select t.room_id into v_room
    from public.chat_topics t
   where t.id = p_topic;
  if v_room is null or not public.chat_room_is_readable(v_room) then
    return;
  end if;

  insert into private.chat_topic_watchers (topic_id, member_id, expires_at)
  values (p_topic, me, now() + interval '3 minutes')
  on conflict (topic_id, member_id) do update
    set expires_at = excluded.expires_at;

  delete from private.chat_topic_watchers
   where member_id = me and expires_at < now();
end;
$$;

revoke all on function public.chat_watch_topic(uuid) from public, anon;
grant execute on function public.chat_watch_topic(uuid) to authenticated;

create or replace function public.chat_unwatch_topic(p_topic uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null or p_topic is null then
    return;
  end if;
  delete from private.chat_topic_watchers
   where topic_id = p_topic and member_id = me;
end;
$$;

revoke all on function public.chat_unwatch_topic(uuid) from public, anon;
grant execute on function public.chat_unwatch_topic(uuid) to authenticated;

-- ----------------------------------------- 5. per-member typing RPC (capped <= 25)
create or replace function public.chat_send_typing(p_thread uuid, p_said text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  v_kind text;
  v_cnt integer;
  v_recipients uuid[];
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

  if v_kind <> 'direct' then
    select count(*)::integer into v_cnt
      from public.chat_thread_members tm
     where tm.thread_id = p_thread;
    if v_cnt > 25 then
      return;
    end if;
  end if;

  payload := jsonb_build_object(
    'k', 'typing',
    'thread_id', p_thread,
    'member', me,
    'said', p_said
  );

  select array_agg(m.id) into v_recipients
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
     );

  perform private.live_broadcast_to_members(v_recipients, 'typing', payload);
end;
$$;

revoke all on function public.chat_send_typing(uuid, text) from public, anon;
grant execute on function public.chat_send_typing(uuid, text) to authenticated;

-- ----------------------------------------- 6. pause & block control triggers
create or replace function private.live_update_member_paused()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'active' and new.status <> 'active' then
    delete from private.chat_topic_watchers where member_id = new.id;
    perform private.live_broadcast_to_members(
      array[new.id],
      'control',
      jsonb_build_object('k', 'paused')
    );
  end if;
  return null;
end;
$$;

revoke all on function private.live_update_member_paused() from public, anon, authenticated;

create or replace function private.live_update_member_blocks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  a uuid := coalesce(new.blocker_id, old.blocker_id);
  b uuid := coalesce(new.blocked_id, old.blocked_id);
  v_recipients uuid[];
begin
  select array_agg(m.id) into v_recipients
    from public.members m
   where m.id in (a, b) and m.status = 'active';

  perform private.live_broadcast_to_members(v_recipients, 'control', jsonb_build_object('k', 'blocks'));
  return null;
end;
$$;

revoke all on function private.live_update_member_blocks() from public, anon, authenticated;

-- ----------------------------------------- 7. set-based row broadcast trigger
create or replace function private.live_update_send()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_room text;
  v_opened timestamptz;
  v_topic_author uuid;
  v_post_author uuid;
  v_post_removed timestamptz;
  v_msg_author uuid;
  v_msg_removed timestamptz;
  v_actor uuid;
  v_recipients uuid[];
  payload jsonb;
begin
  case tg_table_name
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
    select array_agg(m.id) into v_recipients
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
       );
    perform private.live_broadcast_to_members(v_recipients, tg_op, payload);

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
    select array_agg(m.id) into v_recipients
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
       );
    perform private.live_broadcast_to_members(v_recipients, tg_op, payload);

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
    select array_agg(m.id) into v_recipients
      from public.chat_thread_members tm
      join public.members m on m.id = tm.member_id and m.status = 'active'
     where tm.thread_id = new.thread_id;
    perform private.live_broadcast_to_members(v_recipients, tg_op, payload);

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
    select array_agg(m.id) into v_recipients
      from public.chat_thread_members tm
      join public.members m on m.id = tm.member_id and m.status = 'active'
     where tm.thread_id = new.thread_id
       and private.live_member_sees_actor(m.id, m.is_admin, new.member_id);
    perform private.live_broadcast_to_members(v_recipients, tg_op, payload);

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
    select array_agg(m.id) into v_recipients
      from private.chat_topic_watchers w
      join public.members m on m.id = w.member_id and m.status = 'active'
     where w.topic_id = new.topic_id
       and w.expires_at > now()
       and (v_opened is not null or m.is_admin)
       and private.live_member_sees_actor(m.id, m.is_admin, v_actor)
       and private.live_member_sees_actor(m.id, m.is_admin, v_topic_author);
    perform private.live_broadcast_to_members(v_recipients, tg_op, payload);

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
    select array_agg(m.id) into v_recipients
      from private.chat_topic_watchers w
      join public.members m on m.id = w.member_id and m.status = 'active'
     where w.topic_id = new.topic_id
       and w.expires_at > now()
       and (v_opened is not null or m.is_admin)
       and private.live_member_sees_actor(m.id, m.is_admin, new.member_id)
       and private.live_member_sees_actor(m.id, m.is_admin, v_actor)
       and private.live_member_sees_actor(m.id, m.is_admin, v_topic_author);
    perform private.live_broadcast_to_members(v_recipients, tg_op, payload);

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
    select array_agg(distinct m.id) into v_recipients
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
       );
    perform private.live_broadcast_to_members(v_recipients, tg_op, payload);
  end case;

  return null;
end;
$$;

revoke all on function private.live_update_send() from public, anon, authenticated;

-- ----------------------------------------- 8. statement-level bulk triggers
-- Keep event names 'notification' and 'thread_member' (from 20261208131000)
-- with backward-compatible top-level keys plus k/table/record so running apps
-- from 20261208131000 and new unified-bus apps both read the single frame.
create or replace function private.live_update_notifications_insert()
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
    with picked as (
      select distinct on (m.id)
             m.id as recipient_id,
             n.id as row_id,
             n.kind,
             n.count as row_count,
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
    ),
    prepared as (
      select p.*, gen_random_uuid() as gen_id
        from picked p
    )
    insert into realtime.messages (id, payload, event, topic, private, extension)
    select p.gen_id,
           jsonb_build_object(
             'id', p.row_id,
             'op', 'INSERT',
             'kind', p.kind,
             'count', p.row_count,
             'k', 'row',
             'table', 'notifications',
             'record', jsonb_build_object(
               'id', p.row_id,
               'kind', p.kind,
               'member_id', p.member_id
             )
           ),
           'notification',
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

revoke all on function private.live_update_notifications_insert() from public, anon, authenticated;

create or replace function private.live_update_notifications_update()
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
    with picked as (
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
       where (
           n.count is distinct from o.count
           or n.seen_at is distinct from o.seen_at
           or n.read_at is distinct from o.read_at
           or n.created_at is distinct from o.created_at
           or n.detail is distinct from o.detail
           or n.actor_id is distinct from o.actor_id
         )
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
             'k', 'row',
             'table', 'notifications',
             'record', jsonb_build_object(
               'id', p.row_id,
               'kind', p.kind,
               'member_id', p.member_id
             )
           ),
           'notification',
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

revoke all on function private.live_update_notifications_update() from public, anon, authenticated;

create or replace function private.live_update_chat_thread_members_insert()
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
    with thread_sizes as (
      select tm.thread_id, t.kind, count(*)::integer as cnt
        from (select distinct thread_id from new_rows) d
        join public.chat_threads t on t.id = d.thread_id
        join public.chat_thread_members tm on tm.thread_id = d.thread_id
       group by tm.thread_id, t.kind
    ),
    targets as (
      select 0 as priority,
             m.id as recipient_id,
             n.thread_id,
             n.member_id
        from new_rows n
        join public.members m on m.id = n.member_id and m.status = 'active'
      union all
      select 1 as priority,
             m.id as recipient_id,
             n.thread_id,
             n.member_id
        from new_rows n
        join thread_sizes ts on ts.thread_id = n.thread_id and (ts.kind = 'direct' or ts.cnt <= 10)
        join public.chat_thread_members tm on tm.thread_id = n.thread_id and tm.member_id <> n.member_id
        join public.members m on m.id = tm.member_id and m.status = 'active'
       where private.live_member_sees_actor(m.id, m.is_admin, n.member_id)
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
             'op', 'INSERT',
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

revoke all on function private.live_update_chat_thread_members_insert() from public, anon, authenticated;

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

-- ----------------------------------------- 9. attach triggers
-- Prefixed z_live_update_ so chat_posts runs AFTER chat_posts_anonymous_writer.
drop trigger if exists z_live_update_members_paused on public.members;
create trigger z_live_update_members_paused
  after update of status on public.members
  for each row execute function private.live_update_member_paused();

drop trigger if exists z_live_update_member_blocks on public.member_blocks;
create trigger z_live_update_member_blocks
  after insert or delete on public.member_blocks
  for each row execute function private.live_update_member_blocks();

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

drop trigger if exists z_live_update_chat_messages on public.chat_messages;
create trigger z_live_update_chat_messages
  after insert or update on public.chat_messages
  for each row execute function private.live_update_send();

drop trigger if exists z_live_update_chat_message_reactions on public.chat_message_reactions;
create trigger z_live_update_chat_message_reactions
  after insert or update on public.chat_message_reactions
  for each row execute function private.live_update_send();

drop trigger if exists z_live_update_chat_important_messages on public.chat_important_messages;
create trigger z_live_update_chat_important_messages
  after insert or update on public.chat_important_messages
  for each row execute function private.live_update_send();

drop trigger if exists z_live_update_chat_important_acks on public.chat_important_acks;
create trigger z_live_update_chat_important_acks
  after insert or update on public.chat_important_acks
  for each row execute function private.live_update_send();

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

drop trigger if exists z_live_update_chat_posts on public.chat_posts;
create trigger z_live_update_chat_posts
  after insert or update on public.chat_posts
  for each row execute function private.live_update_send();

drop trigger if exists z_live_update_chat_post_reactions on public.chat_post_reactions;
create trigger z_live_update_chat_post_reactions
  after insert or update on public.chat_post_reactions
  for each row execute function private.live_update_send();

drop trigger if exists z_live_update_event_check_ins on public.event_check_ins;
create trigger z_live_update_event_check_ins
  after insert or update on public.event_check_ins
  for each row execute function private.live_update_send();

notify pgrst, 'reload schema';
