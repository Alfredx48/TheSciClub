-- ============================================================================
-- Per-member Broadcast live updates (perf-b, beside postgres_changes)
-- ============================================================================
-- One private Broadcast channel per signed-in active member: member:<uid>.
-- Every trigger selects recipients in SQL before calling realtime.send:
--   - active members only (status = 'active')
--   - neither side of a block (preserving the admin exception in
--     private.my_hidden_member_ids())
--   - only members RLS lets read the row
-- Payloads carry ids only (no message/post text); the client reads rows back
-- through RLS.
--
-- Privacy-critical control frames:
--   - Pausing a member (members.status -> <> 'active') clears their open-topic
--     watcher rows and sends {"k":"paused"} to member:<uid>.
--   - Blocking/unblocking (member_blocks INSERT/DELETE) sends {"k":"blocks"}
--     to both member:<blocker_id> and member:<blocked_id>.
--   - Typing moves onto member:<uid> via public.chat_send_typing(uuid, text)
--     with the same active-member and two-way block recipient rules.
--   - Open topics use private.chat_topic_watchers (explicitly registered while
--     the topic screen is open), never "read in the last 30 minutes".
--   - Live read receipts fan out only for direct chats and groups of <= 10.
--
-- All existing tables remain in the supabase_realtime publication and the
-- existing typing:<thread_id> policies remain in place so older store apps
-- using postgres_changes continue working undisturbed.
--
-- Probe: supabase/tests/perf-b-broadcast-privacy.sql
-- Undo:  supabase/undo/20261204210000.sql
-- ============================================================================

-- ----------------------------------------- 1. channel join policy (member:<uid>)
create or replace function private.live_update_may_join(topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if topic is null or me is null or not public.is_active_member() then
    return false;
  end if;
  return topic = ('member:' || me::text);
end;
$$;

revoke all on function private.live_update_may_join(text) from public, anon;
grant execute on function private.live_update_may_join(text) to authenticated;

drop policy if exists "a member joins their own private live-update channel" on realtime.messages;
create policy "a member joins their own private live-update channel"
  on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'broadcast'
    and private.live_update_may_join((select realtime.topic()))
  );

-- ----------------------------------------- 2. recipient visibility helper
-- Matches private.my_hidden_member_ids() exactly:
--   - blocked either way => false
--   - except an administrator still reads a member who blocked them
--   - null actor (system message) => true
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
    or not exists (
      select 1 from public.member_blocks b
       where (b.blocker_id = viewer_id and b.blocked_id = actor_id)
          or (b.blocked_id = viewer_id and b.blocker_id = actor_id and not viewer_is_admin)
    );
$$;

revoke all on function private.live_member_sees_actor(uuid, boolean, uuid)
  from public, anon, authenticated;

-- ----------------------------------------- 3. open-topic watchers
create table if not exists private.chat_topic_watchers (
  topic_id uuid not null references public.chat_topics(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  expires_at timestamptz not null,
  primary key (topic_id, member_id)
);

create index if not exists chat_topic_watchers_member_idx
  on private.chat_topic_watchers (member_id);

create index if not exists chat_topic_watchers_expires_idx
  on private.chat_topic_watchers (expires_at);

create or replace function public.chat_watch_topic(p_topic uuid)
returns void
language plpgsql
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

  -- Prune expired watchers for this topic opportunistically.
  delete from private.chat_topic_watchers
   where topic_id = p_topic and expires_at <= now();

  insert into private.chat_topic_watchers (topic_id, member_id, expires_at)
  values (p_topic, me, now() + interval '3 minutes')
  on conflict (topic_id, member_id) do update
    set expires_at = excluded.expires_at;
end;
$$;

revoke all on function public.chat_watch_topic(uuid) from public, anon;
grant execute on function public.chat_watch_topic(uuid) to authenticated;

create or replace function public.chat_unwatch_topic(p_topic uuid)
returns void
language plpgsql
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

-- ----------------------------------------- 4. per-member typing RPC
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

-- ----------------------------------------- 5. pause & block control triggers
create or replace function private.live_update_member_paused()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'active' and new.status <> 'active' then
    delete from private.chat_topic_watchers where member_id = new.id;
    perform realtime.send(
      jsonb_build_object('k', 'paused'),
      'control',
      'member:' || new.id::text,
      true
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

-- ----------------------------------------- 6. per-member row broadcast triggers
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

    -- Check actor block & kind visibility before sending.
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
    -- Always notify the member themselves (if active) for badges and chat list.
    if exists (select 1 from public.members m where m.id = new.member_id and m.status = 'active') then
      perform realtime.send(payload, tg_op, 'member:' || new.member_id::text, true);
    end if;

    -- Live read receipts fan out to other members ONLY for direct chats or groups <= 10.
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

    -- Resolve anonymous post's real author (this trigger is prefixed z_ so it
    -- runs AFTER chat_posts_anonymous_writer).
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

-- Triggers prefixed with z_live_update_ so chat_posts runs AFTER
-- chat_posts_anonymous_writer has populated private.chat_anonymous_posts.
drop trigger if exists z_live_update_members_paused on public.members;
create trigger z_live_update_members_paused
  after update of status on public.members
  for each row execute function private.live_update_member_paused();

drop trigger if exists z_live_update_member_blocks on public.member_blocks;
create trigger z_live_update_member_blocks
  after insert or delete on public.member_blocks
  for each row execute function private.live_update_member_blocks();

drop trigger if exists z_live_update_notifications on public.notifications;
create trigger z_live_update_notifications
  after insert or update on public.notifications
  for each row execute function private.live_update_send();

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
create trigger z_live_update_chat_thread_members
  after insert or update on public.chat_thread_members
  for each row execute function private.live_update_send();

drop trigger if exists z_live_update_chat_posts on public.chat_posts;
create trigger z_live_update_chat_posts
  after insert or update on public.chat_posts
  for each row execute function private.live_update_send();

drop trigger if exists z_live_update_chat_post_reactions on public.chat_post_reactions;
create trigger z_live_update_chat_post_reactions
  after insert or update on public.chat_post_reactions
  for each row execute function private.live_update_send();

drop trigger if exists z_live_update_club_partners on public.club_partners;
create trigger z_live_update_club_partners
  after insert or update or delete on public.club_partners
  for each row execute function private.live_update_send();

drop trigger if exists z_live_update_event_check_ins on public.event_check_ins;
create trigger z_live_update_event_check_ins
  after insert or update on public.event_check_ins
  for each row execute function private.live_update_send();

notify pgrst, 'reload schema';
