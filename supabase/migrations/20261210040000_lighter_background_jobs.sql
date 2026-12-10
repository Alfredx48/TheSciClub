-- ============================================================================
-- Lighter background jobs
-- ============================================================================
-- 1. notification-emails: every 15 minutes (was every 5, averaging 405 ms),
--    with an early exit when no unread un-emailed notification exists in the
--    last 3 days, and already-emailed notifications left out before any time
--    zone is worked out in private.notification_emails_due.
-- 2. watch-the-app: every 15 minutes (was every 5, averaging 293 ms), with an
--    index on private.uptime_checks(asked_at desc) to stop full table scans.
-- So an email that went about 10 minutes after the message can now take up to
-- 25, and a "the app is down" alert needs two checks 15 minutes apart.
--
-- Undo:  supabase/undo/20261210040000.sql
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

notify pgrst, 'reload schema';
