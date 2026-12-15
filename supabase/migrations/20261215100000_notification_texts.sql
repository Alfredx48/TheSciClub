-- ============================================================================
-- Notifications by text, for members the club cannot email
-- ============================================================================
-- The owner, 2026-12-15: "I replied to a question for [a member] yesterday
-- and she never received an email. I think it is because she just signed up
-- with her phone number. Could we send notifications over text in these
-- cases?" A member who joins by phone is asked straight away whether the club
-- may text them (sms_consents, 20261129100000); until now nothing sent texts,
-- and notification emails need an email address, so such a member heard
-- nothing but push.
--
-- A member with no email the club can use (none, or not proven) who said yes
-- to texts and has not stopped them now gets by text what the others get by
-- email (20261202160000, 20261213140000): the same notifications, the same
-- times in their own time zone, the same two-a-day limit and the same morning
-- roundup, each notification told once. The two never overlap: a member with
-- a usable email keeps email. Their email settings (email_messages,
-- email_roundup, email_event_reminders) are their text settings too.
--
-- private.notification_texts_due is notification_emails_due with only the
-- recipients changed. notification_texts words and records them as
-- notification_emails does, in the same tables and under the same lock, and
-- returns the number from sms_consents. push-notify sends them through the
-- Twilio Messaging Service (TWILIO_MESSAGING_SERVICE_SID); while that is not
-- set it does not ask, so nothing is recorded as told.
--
-- A number that replied STOP: Twilio refuses to send to it (error 21610);
-- push-notify then calls sms_stopped, which marks the consent stopped by
-- 'stop_reply', so nothing more is due to it.
--
-- Older apps and the deployed push-notify are unaffected: they never call
-- the new functions.
--
-- Undo: supabase/undo/20261215100000.sql
-- ============================================================================

create or replace function private.notification_texts_due(p_now timestamptz default now())
returns table (member_id uuid, which text, ids uuid[])
language sql
stable
security definer
set search_path = ''
as $$
  with pending as materialized (
    select n.id, n.member_id, n.thread_id, n.kind, n.created_at, e.through
      from public.notifications n
      left join private.notification_emailed e on e.notification_id = n.id
     where n.read_at is null
       and n.kind in ('direct', 'group', 'mention', 'important', 'event_changed',
                      'reply', 'reply_participant', 'group_add')
       -- To whoever marked a message Important, who has not acknowledged: not news.
       and not (n.kind = 'important' and n.detail is not distinct from 'waiting')
       and (e.through is null or n.created_at > e.through)
       and not exists (
         select 1 from public.chat_thread_mutes x
          where x.thread_id = n.thread_id and x.member_id = n.member_id
       )
  ),
  recipients as materialized (
    select m.id, m.email_messages, m.email_event_reminders, m.email_roundup
      from (select distinct member_id from pending) p
      join public.members m on m.id = p.member_id
     where m.status = 'active'
  ),
  r as materialized (
    select m.*,
           exists (select 1 from public.push_subscriptions s where s.member_id = m.id) as pushed,
           private.member_timezone(m.id) as tz
      from recipients m
     -- No email the club can use, and a yes to texts not taken back.
     where (private.confirmed_email(m.id) is null or private.email_unproven(m.id))
       and exists (select 1 from public.sms_consents s
                    where s.member_id = m.id and s.opted_out_at is null)
  ),
  c as (
    select r.id, r.email_messages, r.email_event_reminders, r.email_roundup, r.pushed, r.tz,
           p_now at time zone r.tz as local_now,
           n.id as nid, n.kind,
           -- When it first needed telling: a conversation's first message
           -- since it was read or last emailed; anything else, its row.
           case when n.kind in ('direct', 'group') then (
             select min(cm.created_at)
               from public.chat_messages cm
               join public.chat_thread_members tm
                 on tm.thread_id = cm.thread_id and tm.member_id = r.id
              where cm.thread_id = n.thread_id
                and cm.created_at > greatest(tm.last_read_at, tm.joined_at,
                                             coalesce(n.through, '-infinity'))
                and cm.author_id is distinct from r.id
                and cm.removed_at is null
           ) else n.created_at end as since
      from r
      join pending n on n.member_id = r.id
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

revoke all on function private.notification_texts_due(timestamptz) from public, anon, authenticated;

-- For push-notify: each text due, worded from the member's own bell, and
-- recorded, so a second run sends nothing. As notification_emails.
create or replace function public.notification_texts(p_secret text, p_key jsonb)
returns table (phone text, name text, which text, items jsonb)
language plpgsql
security definer
set search_path = ''
as $$
declare
  due record;
  told jsonb;
  claims text := current_setting('request.jwt.claims', true);
  claim_sub text := current_setting('request.jwt.claim.sub', true);
  asked_at timestamptz := coalesce((p_key ->> 'at')::timestamptz, now());
begin
  if p_secret is null or p_secret is distinct from (
    select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'
  ) then
    raise exception 'Not the notification trigger.' using errcode = '42501';
  end if;

  -- The emails' lock: the two share what was told and sent.
  perform pg_advisory_xact_lock(hashtext('notification_emails'));

  for due in select * from private.notification_texts_due(asked_at) loop
    perform set_config('request.jwt.claims',
                       jsonb_build_object('sub', due.member_id, 'role', 'authenticated')::text, true);
    perform set_config('request.jwt.claim.sub', due.member_id::text, true);
    select jsonb_agg(jsonb_build_object(
             'kind', x.kind, 'count', x.count, 'actor', x.actor_name, 'place', x.place,
             'detail', x.detail, 'url', x.url, 'at', x.created_at) order by x.created_at desc)
      into told
      from public.my_notifications(null, 100) x
     where x.id = any(due.ids);
    perform set_config('request.jwt.claims', coalesce(claims, ''), true);
    perform set_config('request.jwt.claim.sub', coalesce(claim_sub, ''), true);

    insert into private.notification_emailed as e (notification_id, through)
    select n.id, n.created_at from public.notifications n where n.id = any(due.ids)
    on conflict (notification_id) do update set through = excluded.through;

    if told is not null then
      insert into private.notification_emails_sent (member_id, which, sent_at)
      values (due.member_id, due.which, asked_at);
      phone := (select c.phone from public.sms_consents c
                 where c.member_id = due.member_id and c.opted_out_at is null);
      name := (select m.display_name from public.members m where m.id = due.member_id);
      which := due.which;
      items := told;
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function public.notification_texts(text, jsonb) from public, anon, authenticated;
grant execute on function public.notification_texts(text, jsonb) to service_role;

-- Twilio refused a number because it replied STOP: no more texts to it.
create or replace function public.sms_stopped(p_secret text, p_phone text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_secret is null or p_secret is distinct from (
    select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'
  ) then
    raise exception 'Not the notification trigger.' using errcode = '42501';
  end if;
  update public.sms_consents
     set opted_out_at = now(), opted_out_by = 'stop_reply'
   where phone = p_phone and opted_out_at is null;
end;
$$;

revoke all on function public.sms_stopped(text, text) from public, anon, authenticated;
grant execute on function public.sms_stopped(text, text) to service_role;

-- Every five minutes, and only when an email or a text is due.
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
  ) or exists (
    select 1 from private.notification_texts_due() d
      join public.notifications n on n.id = any(d.ids)
     where n.created_at > now() - interval '3 days'
  ) then
    perform public.push_notify_send('notification_email', jsonb_build_object('at', now()));
  end if;
end;
$$;

revoke all on function public.notification_emails_send() from public, anon, authenticated;
