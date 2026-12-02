-- ============================================================================
-- When the club emails a member about their notifications
-- ============================================================================
-- The owner, 2026-12-02: "If a user does not have notifications turned on we
-- should send them an email when they get a message. Cap the number of emails
-- to two a day and group the rest of the messages and send one group of
-- messages the next morning", then "send an email if a user has any
-- unanswered notifications, for example from replies, in the morning. Only
-- send one email per notification, do not keep sending emails daily", and,
-- of the proposal for both those with notifications on and off, "These rules
-- good. Let's implement"; each member's own time zone from where they live.
--
-- Notifications off means no push_subscriptions row: no browser and no
-- iPhone app the club can notify. A paused device still counts as on.
--
-- Right away (notifications off only), ten minutes after it, between 8 am
-- and 9 pm in the member's time:
--   message (direct, group), @mention, Important     members.email_messages
--   a change to an event they are going to           members.email_event_reminders
--   At most two a day for messages and mentions; an Important message or an
--   event's change goes regardless. What waits goes in the morning roundup.
--
-- The morning roundup, once a day between 8 am and noon in their time, only
-- when there is something (members.email_roundup):
--   notifications off: everything above not yet emailed, and replies to
--     their post, replies where they wrote, being added to a group;
--   notifications on: a message, @mention or reply to their post unread for
--     12 hours, and an Important message unread for 24.
--
-- Each notification is emailed once: notification_emailed keeps how far each
-- bell row was told, and a row is told again only when something new lands
-- on it (another message in the conversation). A row read in the app is not
-- emailed. Likes, reactions and everything else are never emailed here; what
-- waits on a member keeps its own email (20261119100000).
--
-- What the email says comes from my_notifications, asked as the member, so
-- every rule on what a member may see (blocks, removed posts, anonymous
-- writers, rooms) holds in their email as in their bell. Never the words of
-- a message or post: who, how many and where, with a link.
--
-- Time zone: from the member's state; in a state with two (Texas, Florida,
-- Tennessee, Kentucky, Indiana, Michigan, the Dakotas, Nebraska, Kansas,
-- Oregon, Idaho), from where their zip code or city is (zip_places,
-- city_places, placed nightly for the map). No state: California's.
--
-- Not the past: every notification unread when this is applied counts as
-- emailed.
--
-- Expand only: two columns, two tables and functions.
--
-- Probe: supabase/tests/when-the-club-emails-a-member.sql.
-- ============================================================================

-- ------------------------------------------------------------- the switches
alter table public.members
  add column if not exists email_messages boolean not null default true,
  add column if not exists email_roundup boolean not null default true;

comment on column public.members.email_messages is
  'Emailed right away about a message, mention or Important message while no device has notifications. On unless switched off on Me. See 20261202160000.';
comment on column public.members.email_roundup is
  'The morning roundup of unread notifications. On unless switched off on Me. See 20261202160000.';

-- ------------------------------------------------------------- time zones
create function private.state_timezone(p_state text, p_lat double precision, p_lon double precision)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_state = 'TX' then case when p_lon < -104.9 then 'America/Denver' else 'America/Chicago' end
    when p_state = 'FL' then case when p_lon < -85.0 then 'America/Chicago' else 'America/New_York' end
    when p_state = 'TN' then case when p_lon > -85.3 then 'America/New_York' else 'America/Chicago' end
    when p_state = 'KY' then case when p_lon < -86.0 then 'America/Chicago' else 'America/New_York' end
    when p_state = 'IN' then
      case when p_lon < -86.9 and (p_lat > 40.9 or p_lat < 38.6) then 'America/Chicago'
           else 'America/Indiana/Indianapolis' end
    when p_state = 'MI' then
      case when p_lon < -87.5 and p_lat > 45.0 then 'America/Chicago' else 'America/Detroit' end
    when p_state = 'ND' then
      case when p_lon < -101.5 and p_lat < 47.5 then 'America/Denver' else 'America/Chicago' end
    when p_state = 'SD' then case when p_lon < -100.6 then 'America/Denver' else 'America/Chicago' end
    when p_state = 'NE' then case when p_lon < -101.3 then 'America/Denver' else 'America/Chicago' end
    when p_state = 'KS' then case when p_lon < -101.5 then 'America/Denver' else 'America/Chicago' end
    when p_state = 'OR' then
      case when p_lon > -118.0 and p_lat < 44.5 then 'America/Boise' else 'America/Los_Angeles' end
    when p_state = 'ID' then case when p_lat > 45.5 then 'America/Los_Angeles' else 'America/Boise' end
    when p_state = 'AZ' then 'America/Phoenix'
    when p_state = 'HI' then 'Pacific/Honolulu'
    when p_state = 'AK' then 'America/Anchorage'
    when p_state = 'PR' then 'America/Puerto_Rico'
    when p_state = 'VI' then 'America/St_Thomas'
    when p_state = 'GU' then 'Pacific/Guam'
    when p_state in ('CO', 'MT', 'NM', 'UT', 'WY') then 'America/Denver'
    when p_state in ('AL', 'AR', 'IL', 'IA', 'LA', 'MN', 'MS', 'MO', 'OK', 'WI') then 'America/Chicago'
    when p_state in ('CT', 'DE', 'DC', 'GA', 'ME', 'MD', 'MA', 'NH', 'NJ', 'NY', 'NC', 'OH',
                     'PA', 'RI', 'SC', 'VT', 'VA', 'WV') then 'America/New_York'
    else 'America/Los_Angeles'
  end;
$$;

revoke all on function private.state_timezone(text, double precision, double precision)
  from public, anon, authenticated;

create function private.member_timezone(p_member uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select private.state_timezone(m.state, coalesce(z.latitude, c.latitude),
                                  coalesce(z.longitude, c.longitude))
      from public.members m
      left join public.zip_places z on z.zip = m.zip and z.state is not distinct from m.state
      left join public.city_places c on c.city_key = lower(btrim(m.city)) and c.state = m.state
     where m.id = p_member
     limit 1
  ), 'America/Los_Angeles');
$$;

revoke all on function private.member_timezone(uuid) from public, anon, authenticated;

-- ------------------------------------------------------------- what was told
-- How far each bell row was emailed: its created_at then. Gone with the row.
create table private.notification_emailed (
  notification_id uuid primary key references public.notifications (id) on delete cascade,
  through timestamptz not null
);

alter table private.notification_emailed enable row level security;
revoke all on private.notification_emailed from public, anon, authenticated;

-- Each email sent: 'instant' or 'roundup', for the caps.
create table private.notification_emails_sent (
  member_id uuid not null references public.members (id) on delete cascade,
  which text not null check (which in ('instant', 'roundup')),
  sent_at timestamptz not null default now()
);

create index notification_emails_sent_member on private.notification_emails_sent (member_id, sent_at);

alter table private.notification_emails_sent enable row level security;
revoke all on private.notification_emails_sent from public, anon, authenticated;

-- Not the past.
insert into private.notification_emailed (notification_id, through)
  select n.id, n.created_at from public.notifications n
   where n.read_at is null
     and n.kind in ('direct', 'group', 'mention', 'important', 'event_changed',
                    'reply', 'reply_participant', 'group_add')
  on conflict (notification_id) do nothing;

-- ------------------------------------------------------------- who is due
-- Each member due an email at p_now: which, and the bell rows it tells.
create function private.notification_emails_due(p_now timestamptz default now())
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
           -- When it first needed telling: a conversation's first message
           -- since it was read or last emailed; anything else, its row.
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
       -- To whoever marked a message Important, who has not acknowledged: not news.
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

revoke all on function private.notification_emails_due(timestamptz) from public, anon, authenticated;

-- ------------------------------------------------------------- the emails
-- For push-notify: each email due, worded from the member's own bell, and
-- recorded, so a second run sends nothing.
create function public.notification_emails(p_secret text, p_key jsonb)
returns table (email text, name text, which text, items jsonb)
language plpgsql
security definer
set search_path = ''
as $$
declare
  due record;
  told jsonb;
  claims text := current_setting('request.jwt.claims', true);
  claim_sub text := current_setting('request.jwt.claim.sub', true);
  -- When the job asked (its key), so a probe can ask as of another hour.
  asked_at timestamptz := coalesce((p_key ->> 'at')::timestamptz, now());
begin
  if p_secret is null or p_secret is distinct from (
    select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'
  ) then
    raise exception 'Not the notification trigger.' using errcode = '42501';
  end if;

  -- One run at a time, so two cannot email the same member.
  perform pg_advisory_xact_lock(hashtext('notification_emails'));

  delete from private.notification_emails_sent s where s.sent_at < asked_at - interval '3 days';

  for due in select * from private.notification_emails_due(asked_at) loop
    -- As the member, so my_notifications words it, and leaves out, as their bell does.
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
      email := private.confirmed_email(due.member_id);
      name := (select m.display_name from public.members m where m.id = due.member_id);
      which := due.which;
      items := told;
      return next;
    end if;
  end loop;
end;
$$;

revoke all on function public.notification_emails(text, jsonb) from public, anon, authenticated;
grant execute on function public.notification_emails(text, jsonb) to service_role;

-- Every five minutes, and only when one is due; push-notify does the sending.
-- Only something from the last three days asks: where nothing sends email
-- (the test project has no Resend key), it would otherwise call push-notify
-- every five minutes for ever.
create function public.notification_emails_send()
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

revoke all on function public.notification_emails_send() from public, anon, authenticated;

do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'notification-emails';
  perform cron.schedule('notification-emails', '*/5 * * * *', 'select public.notification_emails_send()');
end;
$$;
