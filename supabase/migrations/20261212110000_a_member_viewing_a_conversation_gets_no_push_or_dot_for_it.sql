-- ============================================================================
-- A member viewing a conversation gets no push, bell row or dot for it
-- ============================================================================
-- "Maybe we can also delay the notification dot. If people are actively in a
-- chat session, we could delay the notification or not even send it."
-- "Go ahead and build it and push these changes to staging"
-- (the owner, 2026-12-12)
--
-- Until now the club guessed who had a conversation open from their read
-- mark: moved in the last 30 seconds (notifications_record), with the message
-- push waiting 3 seconds for it (push-notify). Read marks are now saved only
-- every so often (src/lib/chat/threads.ts), said phone to phone in between,
-- so the guess no longer holds. Instead an open conversation says so:
--
--   - private.chat_viewing: one row per member and conversation they have
--     open and in front, good for 45 seconds. The app renews it every 30 s
--     and takes it away on leaving or hiding. A phone that dies without
--     saying goodbye is forgotten within 45 seconds.
--   - public.chat_viewing(thread, viewing, read_through): renews or takes
--     away the row, and moves the read mark when given one, in one request.
--   - notifications_record: no bell row for a member viewing the conversation
--     the message is in. With no row nobody is owed a push, and
--     push_notify_send already skips the push service then (20261105160000).
--     The 30-second read-mark rule stays for apps from before this change.
--   - chat_unread_count: the conversation being viewed does not light the
--     dot while its read mark waits to be saved.
--
-- Nothing is renamed or dropped. Apps that never call chat_viewing work as
-- before.
--
-- Undo: supabase/undo/20261212110000.sql.
-- ============================================================================

create table if not exists private.chat_viewing (
  thread_id uuid not null references public.chat_threads (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  until timestamptz not null,
  primary key (thread_id, member_id)
);
create index if not exists chat_viewing_member_idx on private.chat_viewing (member_id);
revoke all on private.chat_viewing from public, anon, authenticated;

create or replace function public.chat_viewing(
  p_thread uuid,
  p_viewing boolean,
  p_read_through uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null or p_thread is null
     or not public.is_active_member() or not public.is_thread_member(p_thread) then
    return;
  end if;
  if p_read_through is not null then
    begin
      perform public.chat_mark_thread_read_through(p_thread, p_read_through);
    exception when sqlstate 'P0002' then
      null;  -- a message gone meanwhile: the viewing still counts
    end;
  end if;
  if coalesce(p_viewing, false) then
    insert into private.chat_viewing as v (thread_id, member_id, until)
    values (p_thread, me, clock_timestamp() + interval '45 seconds')
    on conflict (thread_id, member_id) do update set until = excluded.until;
  else
    delete from private.chat_viewing v where v.thread_id = p_thread and v.member_id = me;
  end if;
end;
$$;
revoke all on function public.chat_viewing(uuid, boolean, uuid) from public, anon;
grant execute on function public.chat_viewing(uuid, boolean, uuid) to authenticated;

-- ------------------------------------------ notifications_record (20261208120000)
CREATE OR REPLACE FUNCTION public.notifications_record(p_event text, p_key jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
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

revoke all on function public.notifications_record(text, jsonb) from public, anon, authenticated;

-- ------------------------------------------ chat_unread_count (20261208121000)
create or replace function public.chat_unread_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (
    select m.id, m.is_admin as admin
      from public.members m
     where m.id = auth.uid() and m.status = 'active'
  ),
  my_blocks as materialized (
    select b.blocker_id, b.blocked_id
      from public.member_blocks b
     where b.blocker_id = (select id from me)
        or (b.blocked_id = (select id from me) and not coalesce((select admin from me), false))
  )
  select count(*)::int
    from me
    join public.chat_thread_members mine on mine.member_id = me.id
   where exists (
       select 1 from public.chat_messages n
        where n.thread_id = mine.thread_id
          and n.created_at > mine.last_read_at
          and n.author_id is distinct from me.id
          and not exists (
            select 1 from my_blocks b
             where (b.blocker_id = me.id and b.blocked_id = n.author_id)
                or (b.blocked_id = me.id and b.blocker_id = n.author_id)
          )
     )
     and not exists (
       select 1 from public.chat_threads t
       join public.chat_thread_members o on o.thread_id = t.id
       join my_blocks b on b.blocker_id = me.id and b.blocked_id = o.member_id
        where t.id = mine.thread_id
          and t.kind = 'direct'
     )
     and not exists (
       select 1 from public.chat_thread_mutes q
        where q.thread_id = mine.thread_id and q.member_id = me.id
     )
     -- The conversation on their screen now (20261212110000): its read mark
     -- is saved every VIEWING_EVERY, and the dot does not light for it between.
     and not exists (
       select 1 from private.chat_viewing v
        where v.thread_id = mine.thread_id and v.member_id = me.id and v.until > now()
     );
$$;

revoke all on function public.chat_unread_count() from public, anon;
grant execute on function public.chat_unread_count() to authenticated;

notify pgrst, 'reload schema';
