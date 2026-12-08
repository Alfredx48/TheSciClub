-- Undo 20261208020000_background_jobs_storage_and_initplans.sql

do $$
declare
  job record;
begin
  for job in
    select j.jobid, s.schedule
      from (values
        ('notification-emails', '1-59/5 * * * *'),
        ('watch-the-app',       '4-59/5 * * * *')
      ) as s (jobname, schedule)
      join cron.job j on j.jobname = s.jobname
  loop
    perform cron.alter_job(job.jobid, schedule := job.schedule);
  end loop;
end;
$$;

drop index if exists private.uptime_checks_asked_at_idx;
drop index if exists public.events_photo_path_idx;
drop index if exists public.events_more_photos_idx;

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
          where n.member_id = m.id and n.read_at is null
            and n.kind in ('direct', 'group', 'mention', 'important', 'event_changed',
                           'reply', 'reply_participant', 'group_add')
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
  if exists (
    select 1 from private.notification_emails_due() d
      join public.notifications n on n.id = any(d.ids)
     where n.created_at > now() - interval '3 days'
  ) then
    perform public.push_notify_send('notification_email', jsonb_build_object('at', now()));
  end if;
end;
$$;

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

  delete from public.request_log where at < now() - interval '7 days';
  delete from public.screen_opens where at < now() - interval '7 days';
  delete from public.request_log_5min where bucket < now() - interval '90 days';
  delete from public.query_stats where at < now() - interval '30 days';
  delete from private.request_log_keys
   where day < (now() at time zone 'America/Los_Angeles')::date;
end;
$$;

create or replace function public.event_photo_is_mine_to_see(object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select object_name not like 'events/%'
    or exists (
      select 1 from public.events e
       where e.id::text = split_part(object_name, '/', 2)
         and (e.photo_path = object_name
              or e.more_photos @> jsonb_build_array(jsonb_build_object('path', object_name)))
         and public.can_see_event(e.id)
    )
    or exists (
      select 1 from public.events e
       where (e.photo_path = object_name
              or e.more_photos @> jsonb_build_array(jsonb_build_object('path', object_name)))
         and public.can_see_event(e.id)
    )
    or not exists (
      select 1 from public.events e
       where e.photo_path = object_name
          or e.more_photos @> jsonb_build_array(jsonb_build_object('path', object_name))
    );
$$;

alter policy "a signed-in account reads the photographs it may see" on storage.objects
  using (((bucket_id = 'photos'::text) AND (((select public.is_member()) AND public.event_photo_is_mine_to_see(name)) OR ((storage.foldername(name))[1] = 'organizations'::text) OR ((storage.foldername(name))[1] = ((select auth.uid()))::text) OR public.photo_is_my_claimable(name))));

drop policy if exists "the seller sets their own listing's price" on public.chat_listing_prices;
create policy "the seller sets their own listing's price"
  on public.chat_listing_prices
  for insert to authenticated
  with check (
    public.is_active_member()
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = auth.uid()
         and t.room_id = 'for-sale'
    )
  );

drop policy if exists "the seller changes their own listing's price" on public.chat_listing_prices;
create policy "the seller changes their own listing's price"
  on public.chat_listing_prices
  for update to authenticated
  using (
    public.is_active_member()
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = auth.uid()
         and t.room_id = 'for-sale'
    )
  )
  with check (
    public.is_active_member()
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = auth.uid()
         and t.room_id = 'for-sale'
    )
  );

drop policy if exists "the seller takes their own listing's price off" on public.chat_listing_prices;
create policy "the seller takes their own listing's price off"
  on public.chat_listing_prices
  for delete to authenticated
  using (
    public.is_active_member()
    and exists (
      select 1 from public.chat_topics t
       where t.id = chat_listing_prices.topic_id
         and t.author_id = auth.uid()
    )
  );

drop policy if exists "members read their own mention-only" on public.chat_thread_mention_only;
create policy "members read their own mention-only" on public.chat_thread_mention_only
  for select using (member_id = auth.uid());

drop policy if exists "members set their own mention-only" on public.chat_thread_mention_only;
create policy "members set their own mention-only" on public.chat_thread_mention_only
  for insert with check (member_id = auth.uid() and public.is_thread_member(thread_id));

drop policy if exists "members clear their own mention-only" on public.chat_thread_mention_only;
create policy "members clear their own mention-only" on public.chat_thread_mention_only
  for delete using (member_id = auth.uid());

notify pgrst, 'reload schema';
