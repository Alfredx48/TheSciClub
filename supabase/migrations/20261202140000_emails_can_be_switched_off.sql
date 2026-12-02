-- ============================================================================
-- Every email that can be switched off says how, and is switched off on Me
-- ============================================================================
-- The owner, 2026-12-02: "Can we add an unsubscribe link to all e-mails,
-- which takes the user to https://thesciclub.com/me?tab=settings. Also add an
-- toggle section for e-mails. Add a toggle for event reminder, question
-- notifications, or all. Add a toggle for any other types of notifications we
-- send by e-mail." Question notifications are the "waiting on you" email
-- (20261119100000); every email that can be switched off carries the link;
-- guests outside the club, who have no Me, stop with one tap. Then: "I think
-- we should actually not let people turn off event invites easily. These are
-- from individuals": an invitation by name to an invite-only event comes once
-- per event, from somebody who chose the member, so it stays on.
--
-- Members, on Me › Settings › Email:
--   - event reminders, the day before: members.email_event_reminders, as
--     before (20261028980000);
--   - requests waiting on you: members.email_waiting, new, read by
--     waiting_emails;
--   - an administrator's Monday email: admin_digest_set, as before
--     (20261201140000).
--   All of these is the app switching every one of them at once.
--
-- Guests outside the club: private.email_stops holds each address a guest
-- email went to, under a random id; the email's link is /stop/<id>, where one
-- tap stops every email to that address that can be stopped (an event's
-- change, 20261202120000, and an organization's invitation, send-invite).
-- The page shows the address only half-written, and the address is never in
-- the link: the random id is the only key.
--
-- Codes, confirm-your-email and the sign-in emails are asked for by the
-- person, and a member's invitation by name is somebody's own, so they carry
-- no link and stop for nobody.
--
-- Expand only: a column, a table and functions; event_change_emails
-- (20261202120000, read by push-notify alone) gains a column.
--
-- Probe: supabase/tests/emails-can-be-switched-off.sql.
-- ============================================================================

-- ------------------------------------------------------------- members
alter table public.members
  add column if not exists email_waiting boolean not null default true;

comment on column public.members.email_waiting is
  'Emailed when a request has waited on them a day (waiting_emails). On unless switched off on Me. See 20261202140000.';

-- ------------------------------------------------------------- guests
create table private.email_stops (
  id uuid primary key default gen_random_uuid(),
  email extensions.citext not null unique,
  stopped_at timestamptz,
  created_at timestamptz not null default now()
);

alter table private.email_stops enable row level security;
revoke all on private.email_stops from public, anon, authenticated;

-- The id for an address's stop link, made the first time one is sent.
create function private.email_stop_id(p_email text)
returns uuid
language sql
volatile
security definer
set search_path = ''
as $$
  insert into private.email_stops as s (email) values (lower(btrim(p_email)))
  on conflict (email) do update set email = s.email
  returning s.id;
$$;

revoke all on function private.email_stop_id(text) from public, anon, authenticated;

create function private.email_stopped(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.email_stops s
     where s.email = lower(btrim(p_email))::extensions.citext and s.stopped_at is not null
  );
$$;

revoke all on function private.email_stopped(text) from public, anon, authenticated;

-- For send-invite: the stop link's id, and whether the address said stop.
create function public.email_stop_for(p_email text)
returns table (id uuid, stopped boolean)
language sql
volatile
security definer
set search_path = ''
as $$
  select private.email_stop_id(p_email), private.email_stopped(p_email);
$$;

revoke all on function public.email_stop_for(text) from public, anon, authenticated;
grant execute on function public.email_stop_for(text) to service_role;

-- The stop page: the address half-written ("g•••@example.com") and whether
-- it is stopped, or no row for an id that is not one.
create function public.email_stop_status(p_id uuid)
returns table (address text, stopped boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select left(s.email::text, 1) || '•••' || substr(s.email::text, strpos(s.email::text, '@')),
         s.stopped_at is not null
    from private.email_stops s
   where s.id = p_id;
$$;

-- Stop, or start again. Answers whether it is stopped now; null for an id
-- that is not one.
create function public.email_stop_set(p_id uuid, p_stopped boolean)
returns boolean
language sql
volatile
security definer
set search_path = ''
as $$
  update private.email_stops s
     set stopped_at = case when p_stopped then coalesce(s.stopped_at, now()) end
   where s.id = p_id
  returning s.stopped_at is not null;
$$;

revoke all on function public.email_stop_status(uuid) from public;
revoke all on function public.email_stop_set(uuid, boolean) from public;
grant execute on function public.email_stop_status(uuid) to anon, authenticated;
grant execute on function public.email_stop_set(uuid, boolean) to anon, authenticated;

-- ------------------------------------------------- an event's change, to guests
-- As 20261202120000, with each guest's stop link, and none to an address
-- that said stop.
drop function public.event_change_emails(text, jsonb);
create function public.event_change_emails(p_secret text, p_key jsonb)
returns table (
  email text, name text, title text, starts text, place text, url text,
  detail text, cancelled boolean, dates integer, stop_id uuid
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
           d.detail, d.cancelled, d.dates, private.email_stop_id(d.email::text)
      from due d
      left join public.events e on e.id = d.event_id
     where (d.cancelled or (e.id is not null and e.cancelled_at is null))
       and not private.email_stopped(d.email::text);
end;
$$;

revoke all on function public.event_change_emails(text, jsonb) from public, anon, authenticated;
grant execute on function public.event_change_emails(text, jsonb) to service_role;

-- ------------------------------------------------ what waits on a member
-- As 20261119100000, less a member who switched these off.
create or replace function public.waiting_emails(p_secret text, p_key jsonb)
returns table (email text, name text, items jsonb)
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

  return query
    with due as (
      select n.id, n.member_id
        from public.notifications n
        join public.members r on r.id = n.member_id and r.status = 'active'
       where n.kind in ('report', 'invite_request', 'join_request', 'calendar_invite',
                        'organization_request', 'introduction', 'family_link')
         and private.notification_waiting_since(n) <= now() - interval '24 hours'
         and not exists (select 1 from private.waiting_emailed e where e.notification_id = n.id)
         and not exists (
           select 1 from private.waiting_emailed e
            where e.member_id = n.member_id and e.emailed_at > now() - interval '20 hours'
         )
         and r.email_waiting
         and private.confirmed_email(r.id) is not null
         and not private.email_unproven(r.id)
    ),
    told as (
      insert into private.waiting_emailed (notification_id, member_id)
      select d.id, d.member_id from due d
      on conflict do nothing
      returning member_id
    ),
    listed as (
      select t.member_id,
             (select jsonb_agg(jsonb_build_object(
                       'kind', w.kind, 'count', w.count, 'actor', w.actor_name,
                       'place', w.place, 'detail', w.detail, 'url', w.url,
                       'since', w.waiting_since) order by w.waiting_since)
                from private.waiting_for(t.member_id) w) as items
        from (select distinct told.member_id from told) t
    )
    select private.confirmed_email(l.member_id)::text, r.display_name, l.items
      from listed l
      join public.members r on r.id = l.member_id
     where l.items is not null;
end;
$$;
