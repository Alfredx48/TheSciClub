-- ============================================================================
-- Guests outside the club hear by email when an event changes
-- ============================================================================
-- The owner, 2026-12-02: "Next I want to send notifications to guests if an
-- organizer changes an events time or location." Chosen: guests outside the
-- club, told what members are told.
--
-- Members who answered hear of a change in the app (event_changes_told,
-- 20261120170000) and of a cancellation (cancel_event, 20261127100000). A
-- guest who answered from the public page or an invitation email has no app:
-- they are a row in event_registrations with no member_id. They now get one
-- email for each change:
--
-- - Going: the date, the time, the place, in person or online, the video
--   link, and a cancellation (or a date deleted before it happened).
-- - Interested: the date, the time, the place, in person or online.
--
-- Changes wait ten minutes in private.event_change_emails, so an organizer
-- fixing a typo after moving the time sends one email, not two. Changes made
-- in that time merge into it, as the members' notices merge. Every five
-- minutes push-notify asks event_change_emails for those due and sends them.
--
-- A guest whose address is a member's who answered in the app is left to the
-- app. The link to the event is the public page's, and only where the page
-- opens for anybody with the link: a closed event's guests are told without
-- it.
--
-- Probe: supabase/tests/guests-hear-of-event-changes.sql.
-- ============================================================================

create table private.event_change_emails (
  id bigint generated always as identity primary key,
  -- The series, or the event itself: one email for every date it moved.
  grouping uuid not null,
  -- The first date it changed. No foreign key: a deleted one is told too.
  event_id uuid not null,
  email extensions.citext not null,
  name text,
  -- What changed, as event_change_detail writes it ("date,time,place").
  detail text,
  cancelled boolean not null default false,
  dates integer not null default 1,
  -- The event as it is now, kept for a date deleted before it is told.
  title text not null,
  starts text not null,
  place text,
  url text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

-- One unsent email per guest and series; a later change merges into it.
create unique index event_change_emails_owed
  on private.event_change_emails (email, grouping) where sent_at is null;
create index event_change_emails_due
  on private.event_change_emails (created_at) where sent_at is null;

alter table private.event_change_emails enable row level security;
revoke all on private.event_change_emails from public, anon, authenticated;

-- "Thursday, October 30 at 7:00 pm", or "…, all day", as the day-before
-- reminder writes it (20261104110000).
create function private.event_email_when(p_start timestamptz, p_all_day boolean, p_tz text)
returns text
language sql
stable
set search_path = ''
as $$
  select case when p_all_day
              then to_char(p_start at time zone p_tz, 'FMDay, FMMonth FMDD') || ', all day'
              else to_char(p_start at time zone p_tz, 'FMDay, FMMonth FMDD "at" FMHH12:MI ')
                   || lower(to_char(p_start at time zone p_tz, 'AM'))
         end;
$$;

revoke all on function private.event_email_when(timestamptz, boolean, text) from public, anon, authenticated;

-- The venue and city, "Online", or null, as the reminder (20261104110000).
create function private.event_email_place(p_format text, p_location text, p_city text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_format = 'online' then 'Online'
              else nullif(concat_ws(', ', nullif(btrim(p_location), ''), nullif(btrim(p_city), '')), '')
         end;
$$;

revoke all on function private.event_email_place(text, text, text) from public, anon, authenticated;

-- Whether a member with this address answered this event in the app: then
-- the app tells them, not this.
create function private.guest_is_a_member_who_answered(p_event uuid, p_email extensions.citext)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.event_rsvps x
      join auth.users u on u.id = x.member_id
     where x.event_id = p_event
       and lower(u.email) = lower(p_email::text)
  );
$$;

revoke all on function private.guest_is_a_member_who_answered(uuid, extensions.citext) from public, anon, authenticated;

-- ------------------------------------------------------------ a change queued
-- What changed is worked out as event_changes_told (20261120170000) does,
-- with a cancellation (cancel_event sets cancelled_at) for who said Going.
create function private.event_changes_emailed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  with changed as (
    select e.id, coalesce(e.series_id, e.id) as grouping, e.start_time,
           b.cancelled_at is null and e.cancelled_at is not null as cancelled,
           array_remove(array[
             case when fmt then e.event_format end,
             case when (b.start_time at time zone z.tz)::date
                       is distinct from (e.start_time at time zone z.tz)::date then 'date' end,
             case when (b.start_time at time zone z.tz)::time
                       is distinct from (e.start_time at time zone z.tz)::time
                    or (b.end_time - b.start_time) is distinct from (e.end_time - e.start_time)
                    or b.all_day is distinct from e.all_day then 'time' end,
             case when not fmt
                   and not (coalesce(b.event_format, '') = 'online' and coalesce(e.event_format, '') = 'online')
                   and private.event_place_key(b.location, b.city)
                       is distinct from private.event_place_key(e.location, e.city) then 'place' end,
             case when not (fmt and e.event_format = 'in_person')
                   and nullif(btrim(b.meeting_url), '') is distinct from nullif(btrim(e.meeting_url), '')
                  then 'link' end
           ], null) as words
      from new_rows e
      join old_rows b on b.id = e.id
      left join public.data_feeds f on f.id = e.feed_id
      cross join lateral (
        select coalesce(e.timezone, f.timezone, 'America/Los_Angeles') as tz,
               b.event_format is not null and e.event_format is not null
                 and b.event_format <> e.event_format as fmt
      ) z
      -- Not for one that is over, before or after.
     where coalesce(b.end_time, b.start_time) > now()
       and coalesce(e.end_time, e.start_time) > now()
  ),
  -- Interested hear of all but the link and a cancellation.
  owed as (
    select r.email, r.name, r.created_at, c.grouping, c.id, c.start_time,
           r.status = 'going' and c.cancelled as cancelled,
           case when r.status = 'going' then c.words else array_remove(c.words, 'link') end as words
      from changed c
      join public.event_registrations r
        on r.event_id = c.id and r.status in ('going', 'interested')
     where r.member_id is null
       and r.email is not null
       and not private.guest_is_a_member_who_answered(c.id, r.email)
  ),
  each_guest as (
    select o.email, o.grouping,
           (array_agg(o.name order by o.created_at desc))[1] as name,
           (array_agg(o.id order by o.start_time))[1] as event_id,
           count(distinct o.id)::integer as dates,
           bool_or(o.cancelled) as cancelled,
           private.event_change_detail('{}', array_agg(w) filter (where w is not null)) as detail
      from owed o
      left join lateral unnest(o.words) w on true
     group by o.email, o.grouping
  )
  insert into private.event_change_emails as q
    (grouping, event_id, email, name, detail, cancelled, dates, title, starts, place, url)
  select x.grouping, x.event_id, x.email, x.name, x.detail, x.cancelled, x.dates, e.title,
         private.event_email_when(e.start_time, e.all_day, coalesce(e.timezone, f.timezone, 'America/Los_Angeles')),
         private.event_email_place(e.event_format, e.location, e.city),
         case when not private.event_link_is_closed(e.audience) then '/e/' || e.id::text end
    from each_guest x
    join public.events e on e.id = x.event_id
    left join public.data_feeds f on f.id = e.feed_id
   where x.detail is not null or x.cancelled
  on conflict (email, grouping) where sent_at is null
  do update set detail = private.event_change_detail(string_to_array(q.detail, ','),
                                                     string_to_array(excluded.detail, ',')),
                cancelled = q.cancelled or excluded.cancelled,
                dates = greatest(q.dates, excluded.dates),
                event_id = excluded.event_id,
                name = excluded.name,
                title = excluded.title,
                starts = excluded.starts,
                place = excluded.place,
                url = excluded.url,
                created_at = now();
  return null;
end;
$$;

revoke all on function private.event_changes_emailed() from public, anon, authenticated;

create trigger events_changes_emailed
after update on public.events
referencing old table as old_rows new table as new_rows
for each statement
execute function private.event_changes_emailed();

-- ------------------------------------------------- a date deleted unheld
-- As event_cancellation_noted (20261120150000): who said Going hears, unless
-- their answer moved to the event this one joined.
create function private.event_deletion_emailed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.cancelled_at is not null or old.start_time <= now() then
    return old;
  end if;

  insert into private.event_change_emails as q
    (grouping, event_id, email, name, detail, cancelled, dates, title, starts, place, url)
  select coalesce(old.series_id, old.id), old.id, r.email, r.name, null, true, 1, old.title,
         private.event_email_when(old.start_time, old.all_day,
           coalesce(old.timezone, (select f.timezone from public.data_feeds f where f.id = old.feed_id),
                    'America/Los_Angeles')),
         private.event_email_place(old.event_format, old.location, old.city),
         null
    from public.event_registrations r
   where r.event_id = old.id
     and r.status = 'going'
     and r.member_id is null
     and r.email is not null
     and not private.guest_is_a_member_who_answered(old.id, r.email)
     and not exists (
       select 1 from public.event_registrations x
         join public.events o on o.id = x.event_id
        where x.email = r.email
          and x.event_id <> old.id
          and (x.created_at = now() or (o.title = old.title and o.start_time = old.start_time))
     )
  on conflict (email, grouping) where sent_at is null
  do update set cancelled = true,
                dates = q.dates + 1,
                created_at = now();
  return old;
end;
$$;

revoke all on function private.event_deletion_emailed() from public, anon, authenticated;

create trigger events_deletion_emailed
before delete on public.events
for each row
execute function private.event_deletion_emailed();

-- ------------------------------------------------------------ the sending
-- Those quiet for ten minutes, recorded as sent as they are returned, so a
-- second run sends nothing. A change to a date since cancelled or deleted is
-- dropped: the cancellation is what they need to hear.
create function public.event_change_emails(p_secret text, p_key jsonb)
returns table (
  email text, name text, title text, starts text, place text, url text,
  detail text, cancelled boolean, dates integer
)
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

  delete from private.event_change_emails q
   where q.sent_at < now() - interval '30 days';

  return query
    with due as (
      update private.event_change_emails q
         set sent_at = now()
       where q.sent_at is null
         and q.created_at <= now() - interval '10 minutes'
      returning q.*
    )
    select d.email::text, d.name, d.title, d.starts, d.place, d.url,
           d.detail, d.cancelled, d.dates
      from due d
      left join public.events e on e.id = d.event_id
     where d.cancelled or (e.id is not null and e.cancelled_at is null);
end;
$$;

revoke all on function public.event_change_emails(text, jsonb) from public, anon, authenticated;
grant execute on function public.event_change_emails(text, jsonb) to service_role;

-- Every five minutes, and only when one is due; push-notify does the sending.
-- One a day old is no longer asked for: where nothing sends email (the test
-- project has no Resend key), it would call push-notify every five minutes
-- for ever.
create function public.event_change_emails_send()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from private.event_change_emails q
     where q.sent_at is null
       and q.created_at <= now() - interval '10 minutes'
       and q.created_at > now() - interval '1 day'
  ) then
    perform public.push_notify_send('event_change_email', jsonb_build_object('at', now()));
  end if;
end;
$$;

revoke all on function public.event_change_emails_send() from public, anon, authenticated;

do $$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'event-change-emails';
  perform cron.schedule('event-change-emails', '*/5 * * * *', 'select public.event_change_emails_send()');
end;
$$;
