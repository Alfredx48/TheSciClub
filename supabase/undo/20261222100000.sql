-- Undo 20261222100000_a_block_goes_by_the_name_shown.sql: the seven functions as they were.

CREATE OR REPLACE FUNCTION private.my_hidden_anonymous_topic_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(a.topic_id), '{}'::uuid[])
    from private.chat_anonymous_topics a
   where a.member_id = any (private.my_hidden_member_ids());
$function$;

CREATE OR REPLACE FUNCTION private.my_hidden_anonymous_post_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(array_agg(a.post_id), '{}'::uuid[])
    from private.chat_anonymous_posts a
   where a.member_id = any (private.my_hidden_member_ids());
$function$;

CREATE OR REPLACE FUNCTION private.live_update_send()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
declare
  v_kind text;
  v_online uuid[];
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
    if tg_op = 'INSERT' then
      v_online := private.chat_delivery_targets(new.thread_id);
    end if;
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
       and (v_online is null or tm.member_id = any(v_online))
       and (new.author_id is null or new.author_id = m.id or not exists (
         select 1 from public.member_blocks blocked
          where (blocked.blocker_id = m.id and blocked.blocked_id = new.author_id)
             or (blocked.blocker_id = new.author_id and blocked.blocked_id = m.id and not m.is_admin)
       ))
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
$function$;

CREATE OR REPLACE FUNCTION public.notifications_record(p_event text, p_key jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET plan_cache_mode TO 'force_generic_plan'
AS $function$
declare
  key_id uuid;
  owed boolean;
begin
  if p_event in ('message', 'post', 'report', 'member_joined', 'grant_open') then
    key_id := (p_key ->> 'id')::uuid;
  end if;

  -- A message on its own: planning the whole list below cost more than the
  -- write. Same rows, same bell. pushed_at/pushed_message say who gets a push:
  -- not someone whose read position moved in the last 30 s (in the
  -- conversation now), and at most one per 2 minutes while it stays unread.
  -- Reading makes a new row, so the next message pushes again.
  if p_event = 'message' then
    if private.queue_repeat_bells(key_id) then
      return;
    end if;
    with up as (
      insert into public.notifications as n (
        member_id, kind, tag, actor_id, thread_id, message_id, pushed_at, pushed_message
      )
      select tm.member_id, t.kind, 'thread:' || t.id::text, m.author_id, t.id, m.id,
             w.at, case when w.at is not null then m.id end
        from public.chat_messages m
        join public.chat_threads t on t.id = m.thread_id
        join public.chat_thread_members tm
          on tm.thread_id = t.id and tm.member_id is distinct from m.author_id
        join public.members r on r.id = tm.member_id and r.status = 'active'
        cross join lateral (
          select case when tm.last_read_at > clock_timestamp() - interval '30 seconds'
                      then null
                      -- Only mentions (20261113150000): a push only when it names them.
                      when exists (
                        select 1 from public.chat_thread_mention_only q
                         where q.thread_id = t.id and q.member_id = tm.member_id
                      ) and not private.message_names(m.body, tm.member_id)
                      then null
                      else clock_timestamp() end as at
        ) w
       where m.id = key_id and m.removed_at is null
         -- Looking at the conversation now (20261212110000): no bell row, so
         -- no push and no dot, for a message already on their screen.
         and not exists (
           select 1 from private.chat_viewing v
            where v.thread_id = t.id and v.member_id = r.id and v.until > clock_timestamp()
         )
         and not exists (
           select 1 from public.chat_thread_mutes x where x.thread_id = t.id and x.member_id = r.id
         )
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id = m.author_id)
               or (b.blocker_id = m.author_id and b.blocked_id = r.id and not r.is_admin)
         )
      on conflict (member_id, tag) where read_at is null
      do update set
        created_at = clock_timestamp(),
        count = n.count + 1,
        actor_id = excluded.actor_id,
        message_id = excluded.message_id,
        post_id = excluded.post_id,
        detail = excluded.detail,
        grant_id = excluded.grant_id,
        seen_at = null,
        pushed_at = case
          when excluded.pushed_at is not null
           and (n.pushed_at is null or n.pushed_at <= excluded.pushed_at - interval '2 minutes')
          then excluded.pushed_at else n.pushed_at end,
        pushed_message = case
          when excluded.pushed_at is not null
           and (n.pushed_at is null or n.pushed_at <= excluded.pushed_at - interval '2 minutes')
          then excluded.pushed_message else n.pushed_message end
      returning n.member_id, n.pushed_message
    )
    select exists (
      select 1 from up join public.push_subscriptions s on s.member_id = up.member_id
       where up.pushed_message = key_id
    ) into owed;
    -- push_notify_send skips the request when nobody is owed one.
    perform set_config('sciclub.message_push', case when owed then 'yes' else 'no' end, true);
    return;
  end if;

  -- A reply on its own (20261208120000): avoids planning the remaining event
  -- branches on every chat_posts insert and reuses the writer/starter IDs
  -- already resolved in p for the both-ways block check.
  if p_event = 'post' then
    insert into public.notifications as n (
      member_id, kind, tag, actor_id, thread_id, message_id, topic_id, post_id,
      event_id, organization_id, report_id, joined_id, detail, grant_id
    )
    select owed.member_id, owed.kind, 'topic:' || p.topic_id::text, p.shown_id,
           null::uuid, null::uuid, p.topic_id, p.id,
           null::uuid, null::uuid, null::uuid, null::uuid, null::text, null::uuid
      from (
        select p.id, coalesce(p.author_id, private.chat_post_writer(p.id)) as author_id, p.author_id as shown_id,
               p.topic_id, coalesce(tp.author_id, private.chat_topic_starter(tp.id)) as starter_id, tp.room_id, rm.opened_at
          from public.chat_posts p
          join public.chat_topics tp on tp.id = p.topic_id
          join public.chat_rooms rm on rm.id = tp.room_id
         where p.id = key_id and p.removed_at is null
      ) p
      join lateral (
        select p.starter_id as member_id, 'reply'::text as kind
         where p.starter_id is not null and p.starter_id is distinct from p.author_id
        union
        select distinct o.author_id, 'reply_participant'::text
          from (select coalesce(q.author_id, private.chat_post_writer(q.id)) as author_id, q.topic_id, q.removed_at
                from public.chat_posts q) o
         where o.topic_id = p.topic_id and o.removed_at is null
           and o.author_id is not null
           and o.author_id is distinct from p.author_id
           and o.author_id is distinct from p.starter_id
      ) owed on true
      join public.members r on r.id = owed.member_id and r.status = 'active'
     where (p.opened_at is not null or r.is_admin)
       and not exists (
         select 1 from public.chat_topic_mutes x where x.topic_id = p.topic_id and x.member_id = r.id
       )
       and not exists (
         select 1 from public.chat_room_mutes x where x.room_id = p.room_id and x.member_id = r.id
       )
       -- Named in it: told by the mention instead.
       and not exists (
         select 1 from public.chat_post_mentions x where x.post_id = p.id and x.member_id = r.id
       )
       and not exists (
         select 1 from public.member_blocks b
          where (b.blocker_id = r.id or (b.blocked_id = r.id and not r.is_admin))
            and (case when b.blocker_id = r.id then b.blocked_id else b.blocker_id end) in (
              p.author_id,
              p.starter_id
            )
       )
    on conflict (member_id, tag) where read_at is null
    do update set
      created_at = clock_timestamp(),
      count = n.count + 1,
      actor_id = excluded.actor_id,
      message_id = excluded.message_id,
      post_id = excluded.post_id,
      detail = excluded.detail,
      grant_id = excluded.grant_id,
      seen_at = null;
    return;
  end if;

  insert into public.notifications as n (
    member_id, kind, tag, actor_id, thread_id, message_id, topic_id, post_id,
    event_id, organization_id, report_id, joined_id, detail, grant_id
  )
  select owed.member_id, owed.kind, owed.tag, owed.actor_id, owed.thread_id,
         owed.message_id, owed.topic_id, owed.post_id, owed.event_id,
         owed.organization_id, owed.report_id, owed.joined_id, owed.detail, owed.grant_id
    from (
      -- A like: the author of the post.
      -- First now, so it names the columns (message and post are recorded above).
      select p.author_id as member_id, 'like'::text as kind, 'like:' || p.id::text as tag, lk.member_id as actor_id,
             null::uuid as thread_id, null::uuid as message_id, tp.id as topic_id, p.id as post_id,
             null::uuid as event_id, null::uuid as organization_id, null::uuid as report_id,
             null::uuid as joined_id, null::text as detail, null::uuid as grant_id
        from public.chat_post_likes lk
        join (select q.id, q.topic_id, coalesce(q.author_id, private.chat_post_writer(q.id)) as author_id from public.chat_posts q
               where q.removed_at is null) p on p.id = lk.post_id
        join public.chat_topics tp on tp.id = p.topic_id
        join public.chat_rooms rm on rm.id = tp.room_id
        join public.members r on r.id = p.author_id and r.status = 'active'
       where p_event = 'like'
         and lk.post_id = (p_key ->> 'post_id')::uuid
         and lk.member_id = (p_key ->> 'member_id')::uuid
         and p.author_id is distinct from lk.member_id
         and (rm.opened_at is not null or r.is_admin)
         and not exists (
           select 1 from public.chat_topic_mutes x where x.topic_id = tp.id and x.member_id = r.id
         )
         and not exists (
           select 1 from public.chat_room_mutes x where x.room_id = tp.room_id and x.member_id = r.id
         )

      union all
      -- A reaction to a message: its author, still in the conversation.
      select m.author_id, 'reaction', 'reaction:' || m.id::text, x.member_id,
             t.id, m.id, null, null, null, null, null, null, 'message:' || x.emoji, null
        from public.chat_message_reactions x
        join public.chat_messages m
          on m.id = x.target_id and m.removed_at is null and m.notice is null
        join public.chat_threads t on t.id = m.thread_id
        join public.chat_thread_members tm on tm.thread_id = t.id and tm.member_id = m.author_id
        join public.members r on r.id = m.author_id and r.status = 'active'
       where p_event = 'reaction' and p_key ->> 'target' = 'message'
         and x.target_id = (p_key ->> 'id')::uuid
         and x.member_id = (p_key ->> 'member_id')::uuid
         and x.emoji is not null
         and m.author_id is distinct from x.member_id
         and not exists (
           select 1 from public.member_blocks b
            where b.blocker_id = x.member_id and b.blocked_id = r.id
         )
         and not exists (
           select 1 from public.chat_thread_mutes q where q.thread_id = t.id and q.member_id = r.id
         )

      union all
      -- A reaction to a post: its author, as a like.
      select p.author_id, 'reaction', 'reaction:' || p.id::text, x.member_id,
             null, null, tp.id, p.id, null, null, null, null, 'post:' || x.emoji, null
        from public.chat_post_reactions x
        join (select q.id, q.topic_id, coalesce(q.author_id, private.chat_post_writer(q.id)) as author_id from public.chat_posts q
               where q.removed_at is null) p on p.id = x.target_id
        join public.chat_topics tp on tp.id = p.topic_id
        join public.chat_rooms rm on rm.id = tp.room_id
        join public.members r on r.id = p.author_id and r.status = 'active'
       where p_event = 'reaction' and p_key ->> 'target' = 'post'
         and x.target_id = (p_key ->> 'id')::uuid
         and x.member_id = (p_key ->> 'member_id')::uuid
         and x.emoji is not null
         and p.author_id is distinct from x.member_id
         and (rm.opened_at is not null or r.is_admin)
         and not exists (
           select 1 from public.member_blocks b
            where b.blocker_id = x.member_id and b.blocked_id = r.id
         )
         and not exists (
           select 1 from public.chat_topic_mutes q where q.topic_id = tp.id and q.member_id = r.id
         )
         and not exists (
           select 1 from public.chat_room_mutes q where q.room_id = tp.room_id and q.member_id = r.id
         )

      union all
      -- A mention: each member the post named for the first time, as
      -- chat_post_mention_notify checked them.
      select r.id, 'mention', 'mention:' || p.id::text, p.author_id,
             null, null, tp.id, p.id, null, null, null, null, null, null
        from public.chat_post_mentions x
        join public.chat_posts p on p.id = x.post_id and p.removed_at is null
        join public.chat_topics tp on tp.id = p.topic_id
        join public.members r on r.id = x.member_id and r.status = 'active'
       where p_event = 'mention'
         and x.post_id = (p_key ->> 'id')::uuid
         and x.created_at = (p_key ->> 'at')::timestamptz
         and not exists (
           select 1 from public.chat_topic_mutes q where q.topic_id = tp.id and q.member_id = r.id
         )
         and not exists (
           select 1 from public.chat_room_mutes q where q.room_id = tp.room_id and q.member_id = r.id
         )

      union all
      -- Added to a group by somebody else.
      select tm.member_id, 'group_add', 'group_add:' || t.id::text, (p_key ->> 'by')::uuid,
             t.id, null, null, null, null, null, null, null, null, null
        from public.chat_threads t
        join public.chat_thread_members tm
          on tm.thread_id = t.id and tm.member_id = (p_key ->> 'member_id')::uuid
        join public.members r on r.id = tm.member_id and r.status = 'active'
       where p_event = 'group_add'
         and t.id = (p_key ->> 'thread_id')::uuid
         and t.kind = 'group' and t.event_id is null
         and (p_key ->> 'by') is not null
         and (p_key ->> 'by')::uuid <> tm.member_id

      union all
      -- A report: administrators other than the reporter.
      select r.id, 'report', 'report:' || rep.id::text, null,
             null, null, null, null, null, null, rep.id, null, null, null
        from public.chat_reports rep
        join public.members r
          on r.is_admin and r.status = 'active' and r.id is distinct from rep.reporter_id
       where p_event = 'report' and rep.id = key_id and rep.kind <> 'block'

      union all
      -- Somebody joined on an invite: whoever vouched for them. From an
      -- administrator's QR code, detail says so: 'qr:' and the event, if any.
      select r.id, 'invite_joined', 'joined:' || joined.id::text, joined.id,
             null, null, null, null, null, null, null, joined.id,
             case when i.qr_code_id is not null then 'qr:' || coalesce(q.event_name, '') end, null
        from public.members joined
        join public.invites i on i.id = joined.invite_id
        left join public.qr_codes q on q.id = i.qr_code_id
        join public.members r
          on r.id = i.invited_by_member_id and r.status = 'active' and r.id <> joined.id
       where p_event = 'member_joined' and joined.id = key_id

      union all
      -- Tomorrow's events, to everybody going.
      select r.id, 'event_reminder', 'event:' || e.id::text, null,
             null, null, null, null, e.id, null, null, null,
             lower(to_char(e.start_time at time zone coalesce(e.timezone, f.timezone, 'America/Los_Angeles'), 'FMHH12:MIam')),
             null
        from public.events e
        left join public.data_feeds f on f.id = e.feed_id
        join public.event_rsvps rv on rv.event_id = e.id and rv.status = 'going'
        join public.members r on r.id = rv.member_id and r.status = 'active'
       where p_event = 'daily'
         -- A timed event's is 24 hours before (push_event_reminders).
         and e.all_day
         and (e.start_time at time zone coalesce(e.timezone, f.timezone, 'America/Los_Angeles'))::date
             = (now() at time zone coalesce(e.timezone, f.timezone, 'America/Los_Angeles'))::date + 1

      union all
      -- New events from an organization a member follows, counted.
      select r.id, 'org_events', 'org:' || o.id::text, null,
             null, null, null, null, null, o.id, null, null, count(*)::text, null
        from public.organization_follows fo
        join public.organizations o on o.id = fo.organization_id
        join public.events e
          on e.organization_id = o.id
         and e.created_at > now() - interval '24 hours'
         and e.start_time > now()
        join public.members r on r.id = fo.member_id and r.status = 'active'
       where p_event = 'daily'
       group by r.id, o.id

      union all
      -- A grant's applications opening: everybody following its organization.
      -- detail is the day this cycle closes.
      select r.id, 'grant_open', 'grant:' || g.id::text, null,
             null, null, null, null, null, g.organization_id, null, null,
             to_char(c.cycle_closes, 'YYYY-MM-DD'), g.id
        from public.organization_grant_windows gw
        join public.organization_grants g on g.id = gw.grant_id
        join public.organizations o on o.id = g.organization_id and o.removed_at is null
        cross join lateral public.grant_window_cycle(
          gw.opens_on, gw.closes_on, gw.yearly, (now() at time zone 'America/Los_Angeles')::date
        ) c
        join public.organization_follows fo on fo.organization_id = g.organization_id
        join public.members r on r.id = fo.member_id and r.status = 'active'
       where p_event = 'grant_open' and gw.id = key_id

      union all
      -- A reminder to finish Your details or the profile (20261022040000):
      -- whoever profile_reminders_notify picked today. detail is the step.
      select pr.member_id, 'profile_reminder', 'profile:' || pr.step, null,
             null, null, null, null, null, null, null, null, pr.step, null
        from public.profile_reminders pr
        join public.members r on r.id = pr.member_id and r.status = 'active'
       where p_event = 'profile_reminder' and pr.sent_on = (p_key ->> 'day')::date
    ) owed
   -- Nothing across a block, either way, from the member or their topic
   -- (20261022080000, both ways since 20261104203000).
   where not exists (
     select 1 from public.member_blocks b
      where (b.blocker_id = owed.member_id or (b.blocked_id = owed.member_id and not exists (
               select 1 from public.members a where a.id = owed.member_id and a.is_admin)))
        and (case when b.blocker_id = owed.member_id then b.blocked_id else b.blocker_id end) in (
          owed.actor_id,
          private.chat_post_writer(owed.post_id),
          private.chat_topic_starter(owed.topic_id)
        )
   )
  on conflict (member_id, tag) where read_at is null
  do update set
    created_at = clock_timestamp(),
    count = n.count + 1,
    actor_id = excluded.actor_id,
    message_id = excluded.message_id,
    post_id = excluded.post_id,
    detail = excluded.detail,
    grant_id = excluded.grant_id,
    seen_at = null;
end;
$function$;

CREATE OR REPLACE FUNCTION private.push_owed_every(p_secret text, p_event text, p_key jsonb)
 RETURNS TABLE(endpoint text, p256dh text, auth text, kind text, actor_name text, body text, photo_count integer, subject text, detail text, url text, tag text, badge integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  key_id uuid;
begin
  if p_secret is null or p_secret is distinct from (
    select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'
  ) then
    raise exception 'Not the notification trigger.' using errcode = '42501';
  end if;

  if p_event in ('message', 'post', 'report', 'member_joined', 'grant_open', 'invite_request') then
    key_id := (p_key ->> 'id')::uuid;
  end if;

  if p_event = 'message' then
    -- Opens on the message itself (?message=), which the conversation
    -- scrolls to: a later look at the notification should not land on
    -- whatever was said since. Only those notifications_record marked for
    -- this message (20261105160000); detail is how many are unread, if more
    -- than one.
    return query
      select s.endpoint, s.p256dh, s.auth,
             t.kind, a.display_name, m.body, cardinality(m.attachments),
             -- A group's name, or its event's title (as the bell's place).
             case when t.kind = 'group' then
               coalesce(t.name, (select e.title from public.events e where e.id = t.event_id))
             end,
             case when n.count > 1 then n.count::text end,
             '/chat/t/' || t.id::text || '?message=' || m.id::text, 'thread:' || t.id::text,
             public.notification_badge(r.id)
        from public.chat_messages m
        join public.chat_threads t on t.id = m.thread_id
        join public.chat_thread_members tm
          on tm.thread_id = t.id and tm.member_id is distinct from m.author_id
        join public.members r on r.id = tm.member_id and r.status = 'active'
        join public.notifications n
          on n.member_id = r.id and n.tag = 'thread:' || t.id::text
         and n.read_at is null and n.pushed_message = m.id
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = m.author_id
       where m.id = key_id
         and m.removed_at is null
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id = m.author_id)
               or (b.blocker_id = m.author_id and b.blocked_id = r.id and not r.is_admin)
         )
         and not exists (
           select 1 from public.chat_thread_mutes x where x.thread_id = t.id and x.member_id = r.id
         );

  elsif p_event = 'post' then
    -- The starter ('reply'), and everybody else who has posted in the topic
    -- ('reply_participant'). Since 20261003000000 with the reply's words and
    -- its photograph count, as a message has; still no room and no topic.
    return query
      with p as (
        select p.id, coalesce(p.author_id, private.chat_post_writer(p.id)) as author_id, p.anonymous, p.by_asker, p.body, p.attachments,
               tp.id as topic_id, coalesce(tp.author_id, private.chat_topic_starter(tp.id)) as starter_id,
               tp.room_id, rm.opened_at
          from public.chat_posts p
          join public.chat_topics tp on tp.id = p.topic_id
          join public.chat_rooms rm on rm.id = tp.room_id
         where p.id = key_id and p.removed_at is null
      ),
      owed as (
        select p.starter_id as member_id, 'reply'::text as kind from p
         where p.starter_id is not null and p.starter_id is distinct from p.author_id
        union
        select distinct o.author_id, 'reply_participant'::text
          from p
          join (select coalesce(q.author_id, private.chat_post_writer(q.id)) as author_id, q.topic_id, q.removed_at
                  from public.chat_posts q) o on o.topic_id = p.topic_id and o.removed_at is null
         where o.author_id is not null
           and o.author_id is distinct from p.author_id
           and o.author_id is distinct from p.starter_id
      )
      select s.endpoint, s.p256dh, s.auth,
             owed.kind, private.chat_byline(p.anonymous, p.by_asker, a.display_name), p.body, coalesce(cardinality(p.attachments), 0),
             null::text, null::text,
             '/chat/rooms/' || p.room_id || '/topics/' || p.topic_id::text || '?post=' || p.id::text,
             'topic:' || p.topic_id::text,
             public.notification_badge(r.id)
        from p
        join owed on true
        join public.members r on r.id = owed.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = p.author_id
       where (p.opened_at is not null or r.is_admin)
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id in (p.author_id, p.starter_id))
               or (b.blocker_id in (p.author_id, p.starter_id) and b.blocked_id = r.id and not r.is_admin)
         )
         and not exists (
           select 1 from public.chat_topic_mutes x where x.topic_id = p.topic_id and x.member_id = r.id
         )
         and not exists (
           select 1 from public.chat_room_mutes x where x.room_id = p.room_id and x.member_id = r.id
         )
         -- Named in it: the mention says so instead, unless its push is off.
         and not exists (
           select 1 from public.chat_post_mentions x
            where x.post_id = p.id and x.member_id = r.id
              and not exists (
                select 1 from public.push_muted_kinds q where q.member_id = r.id and q.kind = 'mention'
              )
         )
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = owed.kind
         );

  elsif p_event = 'like' then
    -- The author of the liked post, once, with the start of their own post.
    -- Not the liker (the policy refuses liking your own, and this says so
    -- too), not somebody paused, not a post taken back or a like already
    -- undone by the time this runs, not a closed room to a member who can no
    -- longer read it, and not through a topic's or room's mute or the switch
    -- on Me. `detail` says whether it was the topic's opening post.
    return query
      with l as (
        select lk.member_id as liker_id, p.id as post_id, coalesce(p.author_id, private.chat_post_writer(p.id)) as author_id, p.body,
               p.attachments, tp.id as topic_id, tp.room_id, rm.opened_at,
               p.id = (select f.id from public.chat_posts f
                        where f.topic_id = tp.id
                        order by f.created_at, f.id limit 1) as is_opening
          from public.chat_post_likes lk
          join public.chat_posts p on p.id = lk.post_id and p.removed_at is null
          join public.chat_topics tp on tp.id = p.topic_id
          join public.chat_rooms rm on rm.id = tp.room_id
         where lk.post_id = (p_key ->> 'post_id')::uuid
           and lk.member_id = (p_key ->> 'member_id')::uuid
      )
      select s.endpoint, s.p256dh, s.auth,
             'like'::text, a.display_name, l.body, coalesce(cardinality(l.attachments), 0),
             null::text, case when l.is_opening then 'topic' else 'post' end,
             '/chat/rooms/' || l.room_id || '/topics/' || l.topic_id::text || '?post=' || l.post_id::text,
             'like:' || l.post_id::text,
             public.notification_badge(r.id)
        from l
        join public.members r on r.id = l.author_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = l.liker_id
       where l.author_id is distinct from l.liker_id
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id or (b.blocked_id = r.id and not r.is_admin))
              and (case when b.blocker_id = r.id then b.blocked_id else b.blocker_id end) in (
                l.liker_id,
                private.chat_topic_starter(l.topic_id)
              )
         )
         and (l.opened_at is not null or r.is_admin)
         and not exists (
           select 1 from public.chat_topic_mutes x where x.topic_id = l.topic_id and x.member_id = r.id
         )
         and not exists (
           select 1 from public.chat_room_mutes x where x.room_id = l.room_id and x.member_id = r.id
         )
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'like'
         )
         -- Only the first like or reaction on it pushes: decided when it
         -- happened, in public.push_owed (20261114100000).
         ;

  elsif p_event = 'reaction' and p_key ->> 'target' = 'message' then
    -- The message's author, with their own words; the emoji is as it is now,
    -- so one cleared before this runs sends nothing.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'reaction'::text, a.display_name, m.body, coalesce(cardinality(m.attachments), 0),
             null::text, 'message:' || x.emoji,
             '/chat/t/' || t.id::text || '?message=' || m.id::text,
             'reaction:' || m.id::text,
             public.notification_badge(r.id)
        from public.chat_message_reactions x
        join public.chat_messages m
          on m.id = x.target_id and m.removed_at is null and m.notice is null
        join public.chat_threads t on t.id = m.thread_id
        join public.chat_thread_members tm on tm.thread_id = t.id and tm.member_id = m.author_id
        join public.members r on r.id = m.author_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = x.member_id
       where x.target_id = (p_key ->> 'id')::uuid
         and x.member_id = (p_key ->> 'member_id')::uuid
         and x.emoji is not null
         and m.author_id is distinct from x.member_id
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id = x.member_id)
               or (b.blocker_id = x.member_id and b.blocked_id = r.id)
         )
         and not exists (
           select 1 from public.chat_thread_mutes q where q.thread_id = t.id and q.member_id = r.id
         )
         and not exists (
           select 1 from public.push_muted_kinds q where q.member_id = r.id and q.kind = 'reaction'
         )
         -- Only the first like or reaction on it pushes: decided when it
         -- happened, in public.push_owed (20261114100000).
         ;

  elsif p_event = 'reaction' and p_key ->> 'target' = 'post' then
    -- The post's author, as a like: 'topic:' for the topic's opening post.
    return query
      with l as (
        select x.member_id as reactor_id, x.emoji, p.id as post_id, coalesce(p.author_id, private.chat_post_writer(p.id)) as author_id, p.body,
               p.attachments, tp.id as topic_id, coalesce(tp.author_id, private.chat_topic_starter(tp.id)) as starter_id, tp.room_id, rm.opened_at,
               p.id = (select f.id from public.chat_posts f
                        where f.topic_id = tp.id
                        order by f.created_at, f.id limit 1) as is_opening
          from public.chat_post_reactions x
          join public.chat_posts p on p.id = x.target_id and p.removed_at is null
          join public.chat_topics tp on tp.id = p.topic_id
          join public.chat_rooms rm on rm.id = tp.room_id
         where x.target_id = (p_key ->> 'id')::uuid
           and x.member_id = (p_key ->> 'member_id')::uuid
           and x.emoji is not null
      )
      select s.endpoint, s.p256dh, s.auth,
             'reaction'::text, a.display_name, l.body, coalesce(cardinality(l.attachments), 0),
             null::text, case when l.is_opening then 'topic:' else 'post:' end || l.emoji,
             '/chat/rooms/' || l.room_id || '/topics/' || l.topic_id::text || '?post=' || l.post_id::text,
             'reaction:' || l.post_id::text,
             public.notification_badge(r.id)
        from l
        join public.members r on r.id = l.author_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = l.reactor_id
       where l.author_id is distinct from l.reactor_id
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id in (l.reactor_id, l.starter_id))
               or (b.blocker_id = l.reactor_id and b.blocked_id = r.id)
               or (b.blocker_id = l.starter_id and b.blocked_id = r.id and not r.is_admin)
         )
         and (l.opened_at is not null or r.is_admin)
         and not exists (
           select 1 from public.chat_topic_mutes q where q.topic_id = l.topic_id and q.member_id = r.id
         )
         and not exists (
           select 1 from public.chat_room_mutes q where q.room_id = l.room_id and q.member_id = r.id
         )
         and not exists (
           select 1 from public.push_muted_kinds q where q.member_id = r.id and q.kind = 'reaction'
         )
         -- Only the first like or reaction on it pushes: decided when it
         -- happened, in public.push_owed (20261114100000).
         ;

  elsif p_event = 'mention' then
    -- Each member the post named for the first time, checked again: 'topic'
    -- for a topic's opening post, as a like.
    return query
      with l as (
        select p.id as post_id, coalesce(p.author_id, private.chat_post_writer(p.id)) as author_id, p.anonymous, p.by_asker, p.body, p.attachments,
               tp.id as topic_id, coalesce(tp.author_id, private.chat_topic_starter(tp.id)) as starter_id, tp.room_id, rm.opened_at,
               p.organization_author_id,
               p.id = (select f.id from public.chat_posts f
                        where f.topic_id = tp.id
                        order by f.created_at, f.id limit 1) as is_opening
          from public.chat_posts p
          join public.chat_topics tp on tp.id = p.topic_id
          join public.chat_rooms rm on rm.id = tp.room_id
         where p.id = (p_key ->> 'id')::uuid and p.removed_at is null
      )
      select s.endpoint, s.p256dh, s.auth,
             'mention'::text,
             -- An organization's post is named for it (20261201160000).
             coalesce((select o.name from public.organizations o where o.id = l.organization_author_id),
                      private.chat_byline(l.anonymous, l.by_asker, a.display_name)), l.body, coalesce(cardinality(l.attachments), 0),
             null::text, case when l.is_opening then 'topic' else 'post' end,
             '/chat/rooms/' || l.room_id || '/topics/' || l.topic_id::text || '?post=' || l.post_id::text,
             'mention:' || l.post_id::text,
             public.notification_badge(r.id)
        from l
        join public.chat_post_mentions x
          on x.post_id = l.post_id and x.created_at = (p_key ->> 'at')::timestamptz
        join public.members r on r.id = x.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = l.author_id
       where r.id is distinct from l.author_id
         and (l.opened_at is not null or r.is_admin)
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id in (l.author_id, l.starter_id))
               or (b.blocker_id = l.author_id and b.blocked_id = r.id)
               or (b.blocker_id = l.starter_id and b.blocked_id = r.id and not r.is_admin)
         )
         and not exists (
           select 1 from public.chat_topic_mutes q where q.topic_id = l.topic_id and q.member_id = r.id
         )
         and not exists (
           select 1 from public.chat_room_mutes q where q.room_id = l.room_id and q.member_id = r.id
         )
         and not exists (
           select 1 from public.push_muted_kinds q where q.member_id = r.id and q.kind = 'mention'
         );

  elsif p_event = 'group_add' then
    return query
      select s.endpoint, s.p256dh, s.auth,
             'group_add'::text, a.display_name, null::text, 0,
             null::text, null::text,
             '/chat/t/' || t.id::text, 'thread:' || t.id::text,
             public.notification_badge(r.id)
        from public.chat_threads t
        join public.chat_thread_members tm
          on tm.thread_id = t.id and tm.member_id = (p_key ->> 'member_id')::uuid
        join public.members r on r.id = tm.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = (p_key ->> 'by')::uuid
       where t.id = (p_key ->> 'thread_id')::uuid
         and t.kind = 'group'
         and t.event_id is null
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id = (p_key ->> 'by')::uuid)
               or (b.blocker_id = (p_key ->> 'by')::uuid and b.blocked_id = r.id and not r.is_admin)
         )
         and (p_key ->> 'by') is not null
         and (p_key ->> 'by')::uuid <> tm.member_id
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'group_add'
         );

  elsif p_event = 'report' then
    -- Administrators, and not whoever made the report. Nothing about it
    -- reaches the lock screen but that it exists.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'report'::text, null::text, null::text, 0,
             null::text, null::text,
             '/admin?tab=reports', 'report:' || rep.id::text,
             public.notification_badge(r.id)
        from public.chat_reports rep
        join public.members r
          on r.is_admin and r.status = 'active' and r.id is distinct from rep.reporter_id
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where rep.id = key_id
         and rep.kind <> 'block'
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'report'
         );

  elsif p_event = 'member_joined' then
    return query
      select s.endpoint, s.p256dh, s.auth,
             'invite_joined'::text, joined.display_name, null::text, 0,
             null::text, null::text,
             -- From a QR code or link: who joined (20261028970000).
             case when i.qr_code_id is not null then '/peers/' || joined.id::text else '/invites' end,
             'joined:' || joined.id::text,
             public.notification_badge(r.id)
        from public.members joined
        join public.invites i on i.id = joined.invite_id
        join public.members r
          on r.id = i.invited_by_member_id and r.status = 'active' and r.id <> joined.id
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where joined.id = key_id
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'invite_joined'
         );

  -- 20261028980000: 24 hours before (quiet hours kept), and ten minutes before.
  elsif p_event = 'day_before' then
    return query
      select s.endpoint, s.p256dh, s.auth,
             'event_reminder'::text, null::text, null::text, 0,
             e.title,
             lower(to_char(e.start_time at time zone coalesce(e.timezone, f.timezone, 'America/Los_Angeles'), 'FMHH12:MIam')),
             '/events/' || e.id::text, 'event:' || e.id::text,
             public.notification_badge(r.id)
        from public.event_day_before_sent sent
        join public.events e on e.id = sent.event_id
        left join public.data_feeds f on f.id = e.feed_id
        join public.members r on r.id = sent.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where sent.batch = (p_key ->> 'batch')::timestamptz
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'event_reminder'
         );

  elsif p_event = 'starting' then
    return query
      select s.endpoint, s.p256dh, s.auth,
             'event_starting'::text, null::text, null::text, 0,
             e.title,
             lower(to_char(e.start_time at time zone coalesce(e.timezone, f.timezone, 'America/Los_Angeles'), 'FMHH12:MIam')),
             '/events/' || e.id::text, 'starting:' || e.id::text,
             public.notification_badge(r.id)
        from public.event_starting_sent sent
        join public.events e on e.id = sent.event_id
        left join public.data_feeds f on f.id = e.feed_id
        join public.members r on r.id = sent.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where sent.batch = (p_key ->> 'batch')::timestamptz
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'event_starting'
         );

  elsif p_event = 'invite_request' then
    -- Somebody asked an org admin for an invite (20261029030000).
    return query
      select s.endpoint, s.p256dh, s.auth,
             'invite_request'::text, null::text, null::text, 0,
             o.name,
             q.name,
             '/invites#requests', 'invite_request:' || o.id::text,
             public.notification_badge(r.id)
        from public.invite_requests q
        join public.organizations o on o.id = q.organization_id
        join public.members r on r.status = 'active' and (r.id = q.admin_id or r.id in (
          select d.member_id from private.invite_request_desk d
            join public.organization_representatives dr
              on dr.member_id = d.member_id and dr.organization_id = q.organization_id))
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where q.id = (p_key ->> 'id')::uuid
         and q.status = 'open'
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'invite_request'
         );

  elsif p_event = 'event_followup' then
    -- The morning after the event (20261031070000).
    return query
      select s.endpoint, s.p256dh, s.auth,
             'event_followup'::text, null::text, null::text, 0,
             e.title,
             null::text,
             '/events/' || e.id::text || '/review', 'followup:' || e.id::text,
             public.notification_badge(r.id)
        from public.event_followups_sent sent
        join public.events e on e.id = sent.event_id
        join public.members r on r.id = sent.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where sent.batch = (p_key ->> 'batch')::timestamptz
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'event_followup'
         );

  elsif p_event = 'check_in_reminder' then
    -- Thirty minutes after the event (20261031050000). Not once they have
    -- checked in after all.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'check_in_reminder'::text, null::text, null::text, 0,
             e.title,
             null::text,
             '/events/' || e.id::text || '/check-in', 'check_in:' || e.id::text,
             public.notification_badge(r.id)
        from public.event_check_in_reminders_sent sent
        join public.events e on e.id = sent.event_id
        join public.members r on r.id = sent.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where sent.batch = (p_key ->> 'batch')::timestamptz
         and not exists (
           select 1 from public.event_check_ins c
            where c.event_id = e.id and c.member_id = r.id
         )
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'check_in_reminder'
         );

  elsif p_event = 'calendar_invite' then
    -- What became of a calendar invitation (20261101000000): the row its
    -- trigger recorded, to whoever sent it. detail says which.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'calendar_invite'::text, null::text, null::text, 0,
             ci.payload ->> 'title',
             n.detail,
             case when n.detail in ('held', 'choose') then '/events/invites'
                  when ci.event_id is not null then '/events/' || ci.event_id::text
                  else '/events' end,
             n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.calendar_invites ci on ci.id = n.calendar_invite_id
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where n.kind = 'calendar_invite'
         and n.calendar_invite_id = (p_key ->> 'id')::uuid
         and n.read_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'calendar_invite'
         );

  elsif p_event = 'organization_request' then
    -- A member asked to add an organization, or was answered (20261101010000):
    -- the rows the request's functions recorded. detail says which.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'organization_request'::text, a.display_name, null::text, 0,
             q.draft ->> 'name',
             n.detail,
             case when n.detail = 'asked' then '/admin?tab=organizations'
                  when q.organization_id is not null
                    then '/events/organizations/' || q.organization_id::text
                  else '/events?segment=orgs' end,
             n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.organization_requests q on q.id = n.organization_request_id
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = n.actor_id
       where n.kind = 'organization_request'
         and n.organization_request_id = (p_key ->> 'id')::uuid
         and n.detail = p_key ->> 'step'
         and n.read_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'organization_request'
         );

  elsif p_event = 'join_request' then
    -- Somebody asked to join (20261031030000): the rows the trigger recorded.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'join_request'::text, a.display_name, null::text, 0,
             o.name,
             n.count::text,
             '/events/organizations/' || o.id::text, n.tag,
             public.notification_badge(r.id)
        from public.organization_join_requests q
        join public.organizations o on o.id = q.organization_id
        join public.members a on a.id = q.member_id
        join public.notifications n
          on n.kind = 'join_request'
         and n.organization_id = q.organization_id
         and n.actor_id = q.member_id
         and n.read_at is null
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where q.organization_id = (p_key ->> 'organization_id')::uuid
         and q.member_id = (p_key ->> 'member_id')::uuid
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'join_request'
         );

  elsif p_event = 'introduction' then
    -- A partner introduced them, or both said yes (20261029100000): the rows
    -- make_introduction and answer_introduction recorded.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'introduction'::text, a.display_name, left(ix.note, 160), 0,
             case when n.detail = 'opened' then t.name else ox.display_name end,
             n.detail,
             case when n.detail = 'opened'
                       and not exists (select 1 from public.chat_thread_members x
                                        where x.thread_id = n.thread_id and x.member_id = r.id)
                    then '/partner'
                  when n.detail = 'opened' then '/chat/t/' || n.thread_id::text
                  else '/introductions/' || ix.id::text end,
             n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.introductions ix on ix.id = n.introduction_id
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = n.actor_id
        left join public.members ox
          on ox.id = case when ix.first_id = r.id then ix.second_id else ix.first_id end
        left join public.chat_threads t on t.id = n.thread_id
       where n.kind = 'introduction'
         and n.introduction_id = (p_key ->> 'id')::uuid
         and n.detail = p_key ->> 'step'
         and n.read_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'introduction'
         )
         and not exists (
           select 1 from public.member_blocks b
            where (b.blocker_id = r.id and b.blocked_id in (n.actor_id, ox.id))
               or (b.blocker_id in (n.actor_id, ox.id) and b.blocked_id = r.id and not r.is_admin)
         );

  elsif p_event = 'family_link' then
    -- Asked to link as family, or the answer was yes (20261107100000).
    -- subject is what the actor is to the recipient.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'family_link'::text, a.display_name, null::text, 0,
             case when fl.asker_id = r.id then fl.relation else private.family_inverse(fl.relation) end,
             n.detail,
             '/peers/' || n.actor_id::text,
             n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.family_links fl on fl.id = n.family_link_id
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = n.actor_id
       where n.kind = 'family_link'
         and n.family_link_id = (p_key ->> 'id')::uuid
         and n.detail = p_key ->> 'step'
         and n.read_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'family_link'
         )
         and not private.blocked_between(r.id, n.actor_id);

  elsif p_event = 'daily' then
    -- Tomorrow, in each event's own zone.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'event_reminder'::text, null::text, null::text, 0,
             e.title,
             lower(to_char(e.start_time at time zone coalesce(e.timezone, f.timezone, 'America/Los_Angeles'), 'FMHH12:MIam')),
             '/events/' || e.id::text, 'event:' || e.id::text,
             public.notification_badge(r.id)
        from public.events e
        left join public.data_feeds f on f.id = e.feed_id
        join public.event_rsvps rv on rv.event_id = e.id and rv.status = 'going'
        join public.members r on r.id = rv.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where e.all_day
         and (e.start_time at time zone coalesce(e.timezone, f.timezone, 'America/Los_Angeles'))::date
             = (now() at time zone coalesce(e.timezone, f.timezone, 'America/Los_Angeles'))::date + 1
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'event_reminder'
         );

    -- New in the last day from organizations a member follows, one per
    -- organization, counted.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'org_events'::text, null::text, null::text, 0,
             o.name,
             count(*)::text,
             '/events/organizations/' || o.id::text, 'org:' || o.id::text,
             public.notification_badge(s.member_id)
        from public.organization_follows fo
        join public.organizations o on o.id = fo.organization_id
        join public.events e
          on e.organization_id = o.id
         and e.created_at > now() - interval '24 hours'
         and e.start_time > now()
        join public.members r on r.id = fo.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'org_events'
         )
       group by s.endpoint, s.p256dh, s.auth, o.id, o.name;

  elsif p_event = 'grant_open' then
    -- A grant's applications opened: everybody following its organization.
    -- body is the grant's name, detail the day this cycle closes.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'grant_open'::text, null::text, g.name, 0,
             o.name,
             to_char(c.cycle_closes, 'FMMon FMDD'),
             '/events/organizations/' || o.id::text, 'grant:' || g.id::text,
             public.notification_badge(r.id)
        from public.organization_grant_windows gw
        join public.organization_grants g on g.id = gw.grant_id
        join public.organizations o on o.id = g.organization_id and o.removed_at is null
        cross join lateral public.grant_window_cycle(
          gw.opens_on, gw.closes_on, gw.yearly, (now() at time zone 'America/Los_Angeles')::date
        ) c
        join public.organization_follows fo on fo.organization_id = g.organization_id
        join public.members r on r.id = fo.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where gw.id = key_id
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'grant_open'
         );

  elsif p_event = 'profile_reminder' then
    -- Today's reminders to finish Your details or the profile. detail is the
    -- step; the address opens it.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'profile_reminder'::text, null::text, null::text, 0,
             null::text, pr.step,
             case pr.step when 'details' then '/profile/details' else '/profile?resume' end,
             'profile:' || pr.step,
             public.notification_badge(r.id)
        from public.profile_reminders pr
        join public.members r on r.id = pr.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where pr.sent_on = (p_key ->> 'day')::date
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'profile_reminder'
         );

  elsif p_event = 'blocks_weekly' then
    -- The week's count of blocks: the rows blocks_weekly_notify recorded, to
    -- administrators who have not switched off New reports. Names nobody.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'blocks_weekly'::text, null::text, null::text, 0,
             null::text, n.detail,
             '/admin?tab=reports#blocks', n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.members r on r.id = n.member_id and r.is_admin and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where n.kind = 'blocks_weekly'
         and n.tag = 'blocks:' || (p_key ->> 'day')
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'report'
         );
  elsif p_event = 'event_notice' then
    -- An org admin told them of an event (20261103000000): the rows that send wrote.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'event_notice'::text, o.name, null::text, 0,
             e.title,
             n.detail,
             '/events/' || e.id::text, n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.events e on e.id = n.event_id
        join public.organizations o on o.id = n.organization_id
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
       where n.kind = 'event_notice'
         and n.event_id = (p_key ->> 'event_id')::uuid
         and n.created_at = (p_key ->> 'batch')::timestamptz
         and n.read_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'event_notice'
         );
  elsif p_event = 'checked_in' then
    -- An organizer ticked them as there (20261113120000): subject the event,
    -- detail the organization it made them a member of, if any.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'checked_in'::text, a.display_name, null::text, 0,
             e.title,
             n.detail,
             '/events/' || e.id::text, n.tag,
             public.notification_badge(r.id)
        from public.notifications n
        join public.events e on e.id = n.event_id
        join public.members r on r.id = n.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = n.actor_id
       where n.kind = 'checked_in'
         and n.event_id = (p_key ->> 'event_id')::uuid
         and n.member_id = (p_key ->> 'member_id')::uuid
         and n.read_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'checked_in'
         )
         and not private.blocked_between(r.id, n.actor_id);

  elsif p_event = 'important' and p_key ? 'waiting' then
    -- Whoever marked a message Important, told how many have not
    -- acknowledged after their three pushes (20261113140000).
    return query
      select s.endpoint, s.p256dh, s.auth,
             'important'::text, a.display_name, m.body, cardinality(m.attachments),
             coalesce(t.name, (select e.title from public.events e where e.id = t.event_id)),
             'waiting:' || n.count::text,
             '/chat/t/' || t.id::text || '?message=' || m.id::text,
             'important_waiting:' || m.id::text,
             public.notification_badge(r.id)
        from private.important_waiting_told w
        join public.chat_important_messages im on im.message_id = w.message_id
        join public.chat_messages m on m.id = im.message_id
        join public.chat_threads t on t.id = im.thread_id
        join public.members r on r.id = im.marked_by and r.status = 'active'
        join public.notifications n
          on n.member_id = r.id and n.tag = 'important_waiting:' || m.id::text and n.read_at is null
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = m.author_id
       where w.batch = (p_key ->> 'waiting')::timestamptz
         and im.unmarked_at is null
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'important'
         );

  elsif p_event = 'important' then
    -- A message marked Important (20261113140000), first or again: to each
    -- member in that run who has not acknowledged it. Through a muted group,
    -- not past a block. detail 'reminder' after the first.
    return query
      select s.endpoint, s.p256dh, s.auth,
             'important'::text, a.display_name, m.body, cardinality(m.attachments),
             coalesce(t.name, (select e.title from public.events e where e.id = t.event_id)),
             case when (
               select count(*) from private.important_pushes q
                where q.message_id = p.message_id and q.member_id = p.member_id
             ) > 1 then 'reminder' end,
             '/chat/t/' || t.id::text || '?message=' || m.id::text,
             'important:' || m.id::text,
             public.notification_badge(r.id)
        from private.important_pushes p
        join public.chat_important_messages im on im.message_id = p.message_id and im.unmarked_at is null
        join public.chat_messages m on m.id = p.message_id and m.removed_at is null
        join public.chat_threads t on t.id = im.thread_id
        join public.chat_thread_members tm on tm.thread_id = t.id and tm.member_id = p.member_id
        join public.members r on r.id = p.member_id and r.status = 'active'
        join public.push_subscriptions s on s.member_id = r.id and not private.push_paused(s.member_id)
        left join public.members a on a.id = m.author_id
       where p.batch = (p_key ->> 'batch')::timestamptz
         and not exists (
           select 1 from public.chat_important_acks k
            where k.message_id = p.message_id and k.member_id = p.member_id
         )
         and not exists (
           select 1 from public.push_muted_kinds x where x.member_id = r.id and x.kind = 'important'
         )
         and not private.blocked_between(r.id, m.author_id);
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.chat_post_mention_notify()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  who uuid := coalesce(new.author_id, private.chat_post_writer(new.id));
  run_at timestamptz := clock_timestamp();
  names text[];
  recorded integer;
begin
  if new.removed_at is not null or who is null
     or (tg_op = 'UPDATE' and new.body is not distinct from old.body) then
    return null;
  end if;
  names := private.mentioned_usernames(new.body);
  if cardinality(names) = 0 then
    return null;
  end if;

  insert into public.chat_post_mentions (post_id, member_id, created_at)
  select new.id, r.id, run_at
    from public.members r
    join public.chat_topics tp on tp.id = new.topic_id
    join public.chat_rooms rm on rm.id = tp.room_id
   where r.username = any (names::extensions.citext[])
     and r.status = 'active'
     and r.id <> who
     and (rm.opened_at is not null or r.is_admin)
     and not exists (
       select 1 from public.member_blocks b
        where (b.blocker_id = r.id and b.blocked_id in (who, private.chat_topic_starter(tp.id)))
           or (b.blocker_id = who and b.blocked_id = r.id)
           or (b.blocker_id = private.chat_topic_starter(tp.id) and b.blocked_id = r.id and not r.is_admin)
     )
  on conflict do nothing;
  get diagnostics recorded = row_count;

  if recorded > 0 then
    perform public.push_notify_send('mention', jsonb_build_object('id', new.id, 'at', run_at));
  end if;
  return null;
exception when others then
  raise warning 'chat_post_mention_notify: %', sqlerrm;
  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reviews_for(p_event uuid DEFAULT NULL::uuid, p_organization uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id uuid, event_id uuid, event_title text, organization_name text, rating smallint, body text, photos jsonb, anonymous boolean, only_organization boolean, author_id uuid, author_name text, author_has_profile boolean, author_photo text, org_reply text, created_at timestamp with time zone, mine boolean, can_reply boolean, rated_at timestamp with time zone, edited_at timestamp with time zone, history jsonb)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select r.id, r.event_id, e.title, o.name, r.rating, r.body, r.photos,
         r.anonymous, r.only_organization,
         case when r.anonymous then null else r.author_id end,
         case when r.anonymous then null else coalesce(a.display_name, 'Deleted member') end,
         coalesce(not r.anonymous and a.status = 'active' and a.show_in_browse, false),
         case when r.anonymous then null else a.photo_path end,
         r.org_reply, r.created_at,
         r.author_id = auth.uid(),
         o.id is not null and (public.speaks_for(o.id) or public.is_admin()),
         r.rated_at, r.edited_at,
         -- Earlier versions, newest first. One said only to the organization, or
         -- said anonymously before the name went on, stays with whoever could read it then.
         coalesce((
           select jsonb_agg(jsonb_build_object(
                    'rating', h.rating, 'body', h.body, 'written_at', h.written_at)
                  order by h.written_at desc)
             from public.review_edits h
            where h.review_id = r.id
              and (
                r.author_id = auth.uid()
                or public.is_admin()
                or (
                  (not h.only_organization or (o.id is not null and public.speaks_for(o.id)))
                  and (not h.anonymous or r.anonymous)
                )
              )
         ), '[]'::jsonb)
    from public.reviews r
    left join public.events e on e.id = r.event_id
    left join public.organizations o on o.id = coalesce(r.organization_id, e.organization_id)
    left join public.members a on a.id = r.author_id
   where public.is_member()
     and r.removed_at is null
     and (
       (p_event is not null and (
         r.event_id = p_event
         or e.series_id = (select x.series_id from public.events x where x.id = p_event)
       ))
       or (p_organization is not null and o.id = p_organization)
     )
     and (
       not r.only_organization
       or public.is_admin()
       or (o.id is not null and public.speaks_for(o.id))
       or r.author_id = auth.uid()
     )
     and (r.author_id is null or not public.members_blocked(auth.uid(), r.author_id))
   order by r.rated_at desc, r.id
   limit 200;
$function$;
