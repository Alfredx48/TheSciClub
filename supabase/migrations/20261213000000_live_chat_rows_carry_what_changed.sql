-- ============================================================================
-- Live chat rows carry what changed
-- ============================================================================
-- A conversation's live frames on member:<uid> (20261210010000) said only which
-- row changed, so every frame made the screen read it back: a new message was
-- one read of chat_messages, a reaction one read of chat_message_reactions, and
-- a read receipt re-read the whole roster, because the frame had no time in it.
-- In a busy group that is several reads a message on every open screen.
--
-- The frames now carry the row itself, sent to exactly the recipients they
-- were sent to before (active members of the conversation who may see the
-- author, with the administrator exception; never inside a direct chat with a
-- block), so the screen applies it as it came:
--   - chat_messages: the columns the app selects. A removed message's words
--     are blanked by chat_remove_message before the frame is built.
--   - chat_message_reactions: who reacted, with what (null: taken back), when.
--   - chat_thread_members ('thread_member'): last_read_at, and joined_at on
--     insert. The update's function is the same as 20261212100000 made it;
--     it is set again here so this file stands on its own. Fan-out is unchanged: the reader's own channel, plus the other
--     members of a direct chat or a group of 10 or fewer.
--
-- Only the payloads change: recipients, events, triggers and the join policy
-- are as 20261210010000 left them. Older apps read the ids they always did.
--
-- Probe: supabase/tests/perf-b-broadcast-privacy.sql
-- Undo:  supabase/undo/20261213000000.sql
-- ============================================================================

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
      -- The row as its recipients may read it (the columns the app selects), so
      -- the screen applies it instead of reading it back. A removed message's
      -- words are already blanked by chat_remove_message.
      'record', jsonb_build_object(
        'id', new.id,
        'thread_id', new.thread_id,
        'author_id', new.author_id,
        'body', new.body,
        'attachments', new.attachments,
        'created_at', new.created_at,
        'removed_at', new.removed_at,
        'removed_by_admin', new.removed_by_admin,
        'edited_at', new.edited_at,
        'reply_to', new.reply_to,
        'notice', new.notice,
        'link_preview', new.link_preview,
        'shared_post_id', new.shared_post_id,
        'subject_id', new.subject_id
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
      -- Who reacted and with what (null: taken back), so it is applied as it
      -- came. Sent only to those who see both the reactor and the author.
      'record', jsonb_build_object(
        'target_id', new.target_id,
        'thread_id', new.thread_id,
        'member_id', new.member_id,
        'emoji', new.emoji,
        'reacted_at', new.reacted_at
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
             n.member_id,
             n.joined_at,
             n.last_read_at
        from new_rows n
        join public.members m on m.id = n.member_id and m.status = 'active'
      union all
      select 1 as priority,
             m.id as recipient_id,
             n.thread_id,
             n.member_id,
             n.joined_at,
             n.last_read_at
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
             member_id,
             joined_at,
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
             'op', 'INSERT',
             'thread_id', p.thread_id,
             'k', 'row',
             'table', 'chat_thread_members',
             'record', jsonb_build_object(
               'thread_id', p.thread_id,
               'member_id', p.member_id,
               'joined_at', p.joined_at,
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
