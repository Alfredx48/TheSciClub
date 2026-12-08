-- ============================================================================
-- Lighter background jobs, faster storage photo checks, and RLS initplans
-- ============================================================================
-- 1. notification-emails: every 15 minutes (was every 5, averaging 405 ms),
--    with an early exit when no unread un-emailed notification exists in the
--    last 3 days, and filtering out already-emailed notifications before
--    computing time zones in private.notification_emails_due.
-- 2. watch-the-app: every 15 minutes (was every 5, averaging 293 ms), with an
--    index on private.uptime_checks(asked_at desc) to remove full table scans.
-- 3. request_log raw retention: 3 days (was 7 days); 5-minute rollups stay 90
--    days and query_stats stays 30 days.
-- 4. storage.objects & event_photo_is_mine_to_see: index events(photo_path)
--    and events(more_photos) and compare e.id as uuid instead of e.id::text so
--    events_pkey is used instead of sequential scans.
-- 5. Fix the 6 remaining auth_rls_initplan policies on chat_listing_prices and
--    chat_thread_mention_only by wrapping auth.uid() in (select auth.uid()).
--
-- Probe: supabase/tests/perf-a-sql-equivalence.sql,
--        scripts/check-photo-policy.mjs, scripts/check-chat-photo-policy.mjs
-- Undo:  supabase/undo/20261208020000.sql
-- ============================================================================

-- ----------------------------------------- 1. notification-emails & watch-app
do $$
declare
  job record;
begin
  for job in
    select j.jobid, s.schedule
      from (values
        ('notification-emails', '1-59/15 * * * *'),
        ('watch-the-app',       '4-59/15 * * * *')
      ) as s (jobname, schedule)
      join cron.job j on j.jobname = s.jobname
  loop
    perform cron.alter_job(job.jobid, schedule := job.schedule);
  end loop;
end;
$$;

create index if not exists uptime_checks_asked_at_idx
  on private.uptime_checks (asked_at desc);

create or replace function private.notification_emails_due(p_now timestamptz default now())
returns table (member_id uuid, which text, ids uuid[])
language sql
stable
security definer
set search_path = ''
as $$
  with r as (
    select m.id, m.email_messages, m.email_event_reminders, m.email_roundup,
           exists (select 1 from public.push_subscriptions s where s.member_id = m.id) as pushed,
           private.member_timezone(m.id) as tz
      from public.members m
     where m.status = 'active'
       and exists (
         select 1 from public.notifications n
           left join private.notification_emailed e on e.notification_id = n.id
          where n.member_id = m.id and n.read_at is null
            and n.kind in ('direct', 'group', 'mention', 'important', 'event_changed',
                           'reply', 'reply_participant', 'group_add')
            and not (n.kind = 'important' and n.detail is not distinct from 'waiting')
            and (e.through is null or n.created_at > e.through)
       )
       and private.confirmed_email(m.id) is not null
       and not private.email_unproven(m.id)
  ),
  c as (
    select r.id, r.email_messages, r.email_event_reminders, r.email_roundup, r.pushed, r.tz,
           p_now at time zone r.tz as local_now,
           n.id as nid, n.kind,
           case when n.kind in ('direct', 'group') then (
             select min(cm.created_at)
               from public.chat_messages cm
               join public.chat_thread_members tm
                 on tm.thread_id = cm.thread_id and tm.member_id = r.id
              where cm.thread_id = n.thread_id
                and cm.created_at > greatest(tm.last_read_at, tm.joined_at,
                                             coalesce(e.through, '-infinity'))
                and cm.author_id is distinct from r.id
                and cm.removed_at is null
           ) else n.created_at end as since
      from r
      join public.notifications n on n.member_id = r.id
      left join private.notification_emailed e on e.notification_id = n.id
     where n.read_at is null
       and n.kind in ('direct', 'group', 'mention', 'important', 'event_changed',
                      'reply', 'reply_participant', 'group_add')
       and not (n.kind = 'important' and n.detail is not distinct from 'waiting')
       and (e.through is null or n.created_at > e.through)
       and not exists (
         select 1 from public.chat_thread_mutes x
          where x.thread_id = n.thread_id and x.member_id = r.id
       )
  ),
  roundup as (
    select c.id as member_id, array_agg(c.nid) as ids
      from c
     where c.email_roundup
       and c.since is not null
       and c.local_now::time >= '08:00' and c.local_now::time < '12:00'
       and not exists (
         select 1 from private.notification_emails_sent s
          where s.member_id = c.id and s.which = 'roundup'
            and (s.sent_at at time zone c.tz)::date = c.local_now::date
       )
       and case
         when c.pushed then
           (c.kind in ('direct', 'mention', 'reply') and c.since <= p_now - interval '12 hours')
           or (c.kind = 'important' and c.since <= p_now - interval '24 hours')
         else c.kind <> 'event_changed' or c.email_event_reminders
       end
     group by c.id
  ),
  instant as (
    select c.id as member_id, array_agg(c.nid) as ids
      from c
     where not c.pushed
       and c.id not in (select roundup.member_id from roundup)
       and c.local_now::time >= '08:00' and c.local_now::time < '21:00'
       and c.since is not null and c.since <= p_now - interval '10 minutes'
       and ((c.kind in ('direct', 'group', 'mention', 'important') and c.email_messages)
            or (c.kind = 'event_changed' and c.email_event_reminders))
     group by c.id, c.tz
    having bool_or(c.kind in ('important', 'event_changed'))
        or (select count(*) from private.notification_emails_sent s
             where s.member_id = c.id and s.which = 'instant'
               and (s.sent_at at time zone c.tz)::date = (p_now at time zone c.tz)::date) < 2
  )
  select roundup.member_id, 'roundup', roundup.ids from roundup
  union all
  select instant.member_id, 'instant', instant.ids from instant;
$$;

create or replace function public.notification_emails_send()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Early exit: skip time-zone/email checks when nothing unread awaits email.
  if not exists (
    select 1
      from public.notifications n
      left join private.notification_emailed e on e.notification_id = n.id
     where n.read_at is null
       and n.created_at > now() - interval '3 days'
       and n.kind in ('direct', 'group', 'mention', 'important', 'event_changed',
                      'reply', 'reply_participant', 'group_add')
       and not (n.kind = 'important' and n.detail is not distinct from 'waiting')
       and (e.through is null or n.created_at > e.through)
  ) then
    return;
  end if;

  if exists (
    select 1 from private.notification_emails_due() d
      join public.notifications n on n.id = any(d.ids)
     where n.created_at > now() - interval '3 days'
  ) then
    perform public.push_notify_send('notification_email', jsonb_build_object('at', now()));
  end if;
end;
$$;

-- ----------------------------------------- 2. request_log 3-day raw retention
create or replace function private.tidy_request_logs()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.request_log_5min (bucket, endpoint, requests, p50_ms, p90_ms, max_ms, errors)
  select to_timestamp(floor(extract(epoch from r.at) / 300) * 300),
         r.endpoint,
         count(*),
         (percentile_cont(0.5) within group (order by r.ms))::integer,
         (percentile_cont(0.9) within group (order by r.ms))::integer,
         max(r.ms),
         count(*) filter (where r.status >= 500 or r.status = 0)
    from public.request_log r
   where r.at < to_timestamp(floor(extract(epoch from now()) / 300) * 300)
     and r.at > now() - interval '3 hours'
   group by 1, 2
  on conflict (bucket, endpoint) do update
    set requests = excluded.requests, p50_ms = excluded.p50_ms, p90_ms = excluded.p90_ms,
        max_ms = excluded.max_ms, errors = excluded.errors;

  delete from public.request_log where at < now() - interval '3 days';
  delete from public.screen_opens where at < now() - interval '7 days';
  delete from public.request_log_5min where bucket < now() - interval '90 days';
  delete from public.query_stats where at < now() - interval '30 days';
  delete from private.request_log_keys
   where day < (now() at time zone 'America/Los_Angeles')::date;
end;
$$;

-- ------------------------------------------- 3. storage photo indexes & helper
create index if not exists events_photo_path_idx
  on public.events (photo_path)
  where photo_path is not null;

create index if not exists events_more_photos_idx
  on public.events using gin (more_photos jsonb_path_ops)
  where more_photos is not null and more_photos <> '[]'::jsonb;

create or replace function public.event_photo_is_mine_to_see(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  part text;
  ev_id uuid;
  needle jsonb;
begin
  if object_name not like 'events/%' then
    return true;
  end if;

  needle := jsonb_build_array(jsonb_build_object('path', object_name));
  part := split_part(object_name, '/', 2);

  -- Fast PK lookup when the folder is an event UUID (avoids e.id::text seq scan).
  if part ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
    ev_id := part::uuid;
    if exists (
      select 1 from public.events e
       where e.id = ev_id
         and (e.photo_path = object_name or e.more_photos @> needle)
         and public.can_see_event(e.id)
    ) then
      return true;
    end if;
  end if;

  if exists (
    select 1 from public.events e
     where e.photo_path = object_name
       and public.can_see_event(e.id)
  ) or exists (
    select 1 from public.events e
     where e.more_photos @> needle
       and public.can_see_event(e.id)
  ) then
    return true;
  end if;

  return not exists (
    select 1 from public.events e where e.photo_path = object_name
  ) and not exists (
    select 1 from public.events e where e.more_photos @> needle
  );
end;
$$;

-- Short-circuit non-event photos inline so signing member avatars does not
-- enter event_photo_is_mine_to_see(name) on every object.
alter policy "a signed-in account reads the photographs it may see" on storage.objects
  using (
    bucket_id = 'photos'::text
    and (
      ((select public.is_member())
        and (name not like 'events/%' or public.event_photo_is_mine_to_see(name)))
      or (storage.foldername(name))[1] = 'organizations'::text
      or (storage.foldername(name))[1] = ((select auth.uid()))::text
      or public.photo_is_my_claimable(name)
    )
  );

-- ------------------------------------ 4. fix 6 auth_rls_initplan policies
drop policy if exists "the seller sets their own listing's price" on public.chat_listing_prices;
create policy "the seller sets their own listing's price"
  on public.chat_listing_prices
  for insert to authenticated
  with check (
    (select public.is_active_member())
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = (select auth.uid())
         and t.room_id = 'for-sale'
    )
  );

drop policy if exists "the seller changes their own listing's price" on public.chat_listing_prices;
create policy "the seller changes their own listing's price"
  on public.chat_listing_prices
  for update to authenticated
  using (
    (select public.is_active_member())
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = (select auth.uid())
         and t.room_id = 'for-sale'
    )
  )
  with check (
    (select public.is_active_member())
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = (select auth.uid())
         and t.room_id = 'for-sale'
    )
  );

drop policy if exists "the seller takes their own listing's price off" on public.chat_listing_prices;
create policy "the seller takes their own listing's price off"
  on public.chat_listing_prices
  for delete to authenticated
  using (
    (select public.is_active_member())
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = (select auth.uid())
    )
  );

drop policy if exists "members read their own mention-only" on public.chat_thread_mention_only;
create policy "members read their own mention-only" on public.chat_thread_mention_only
  for select using (member_id = (select auth.uid()));

drop policy if exists "members set their own mention-only" on public.chat_thread_mention_only;
create policy "members set their own mention-only" on public.chat_thread_mention_only
  for insert with check (member_id = (select auth.uid()) and public.is_thread_member(thread_id));

drop policy if exists "members clear their own mention-only" on public.chat_thread_mention_only;
create policy "members clear their own mention-only" on public.chat_thread_mention_only
  for delete using (member_id = (select auth.uid()));

notify pgrst, 'reload schema';
