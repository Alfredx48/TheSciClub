-- ============================================================================
-- Taps on the club's pushed notifications, and what each led to
-- ============================================================================
-- The owner, 2026-12-09: "Under admin members sent, can we keep track of how
-- many of the notifications were tapped on to return to the club and which
-- taps resulted in activity such as responding to a message or taking an
-- action in the club. Both for the stats and the individual emails below."
--
-- A pushed notification opens its address with its tag as ?n=, and the app
-- already calls notifications_mark_read_by_tag with it, on the web and in the
-- store apps alike (20261028900000). Only a pressed push carries ?n=, so that
-- call now also keeps the tap (push_taps): no new request, and app builds
-- already out count too.
--
-- A tap belongs to the latest push of that tag to that member before it.
-- delivery_log keeps, for a push, who it went to and its tag from now on
-- (push-notify sends the tag; the member is read from the device), so a
-- push's devices, logged together, are one notification.
--
-- What a tap or a click led to (private.activity_after): wrote a message,
-- post or reply (not an anonymous one); reacted to a message; answered an
-- event. A tap counts what followed within the hour; an email's click keeps
-- its 24 hours (20261203110000), and its 'active' now counts reactions too.
--
-- Read by admin_push_taps (Admin › Sent: by kind of notification) and
-- admin_sent_email_clicks (Admin › Sent: each email in the list, its clicks
-- and what followed).
--
-- Expand only: new columns, a new table and functions; the changed functions
-- keep their signatures and answers.
--
-- Probe: supabase/tests/push-taps.sql.
-- ============================================================================

alter table public.delivery_log
  add column if not exists member_id uuid references public.members (id) on delete set null,
  add column if not exists tag text;

create index if not exists delivery_log_push_member_idx
  on public.delivery_log (member_id, tag, at desc)
  where channel = 'push' and member_id is not null;

create table public.push_taps (
  id bigint generated always as identity primary key,
  member_id uuid not null references public.members (id) on delete cascade,
  tag text not null check (char_length(tag) between 1 and 200),
  at timestamptz not null default now()
);

create index push_taps_at_idx on public.push_taps (at desc);
create index push_taps_member_idx on public.push_taps (member_id, tag, at desc);

comment on table public.push_taps is
  'Each press of a pushed notification, by a member, with its tag. See 20261209120000.';

alter table public.push_taps enable row level security;
revoke all on table public.push_taps from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- push-notify's log (20261123020000), with who each push went to and its tag.
-- ----------------------------------------------------------------------------
create or replace function public.log_push_deliveries(p_secret text, p_rows jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_secret is null or p_secret is distinct from (
    select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'push_notify_secret'
  ) then
    raise exception 'Not the notification trigger.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' then
    return;
  end if;
  insert into public.delivery_log (channel, kind, outcome, reason, service,
                                   device, release, app_version, member_id, tag)
  select 'push', left(r ->> 'kind', 40), left(coalesce(r ->> 'outcome', 'unknown'), 20),
         left(r ->> 'reason', 200), left(r ->> 'service', 60),
         s.device, s.release, s.app_version, s.member_id, nullif(left(r ->> 'tag', 200), '')
    from jsonb_array_elements(p_rows) with ordinality as x(r, n)
    left join public.push_subscriptions s on s.endpoint = x.r ->> 'endpoint'
   where x.n <= 2000 and jsonb_typeof(r) = 'object';
end;
$$;

-- ----------------------------------------------------------------------------
-- A pressed push (20261028900000): marked read, as before, and kept as a tap.
-- ----------------------------------------------------------------------------
create or replace function public.notifications_mark_read_by_tag(notification_tag text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  t text := left(btrim(coalesce(notification_tag, '')), 200);
begin
  update public.notifications
     set read_at = coalesce(read_at, clock_timestamp()),
         seen_at = coalesce(seen_at, clock_timestamp())
   where member_id = me
     and (read_at is null or seen_at is null)
     and (
       tag = notification_tag
       or (notification_tag like 'thread:%' and tag = 'group_add:' || substr(notification_tag, 8))
     );

  if me is null or t = '' or not exists (select 1 from public.members m where m.id = me) then
    return;
  end if;
  -- The web and the app both, or a reload, within the minute: one tap.
  if exists (
    select 1 from public.push_taps p
     where p.member_id = me and p.tag = t and p.at > now() - interval '1 minute'
  ) then
    return;
  end if;
  insert into public.push_taps (member_id, tag) values (me, t);
  -- Kept as long as the pushes they are counted against (delivery_log, 90 days).
  delete from public.push_taps p where p.member_id = me and p.at < now() - interval '90 days';
end;
$$;

-- ----------------------------------------------------------------------------
-- What a member did in the club between two moments.
-- ----------------------------------------------------------------------------
create function private.activity_after(p_member uuid, p_from timestamptz, p_until timestamptz)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_remove(array[
    case when exists (
      select 1 from public.chat_messages x
       where x.author_id = p_member and x.created_at > p_from and x.created_at <= p_until
    ) or exists (
      select 1 from public.chat_posts x
       where x.author_id = p_member and not coalesce(x.anonymous, false)
         and x.created_at > p_from and x.created_at <= p_until
    ) then 'wrote' end,
    case when exists (
      select 1 from public.chat_message_reactions x
       where x.member_id = p_member and x.reacted_at > p_from and x.reacted_at <= p_until
    ) then 'reacted' end,
    case when exists (
      select 1 from public.event_rsvps x
       where x.member_id = p_member
         and greatest(x.created_at, x.updated_at) > p_from
         and greatest(x.created_at, x.updated_at) <= p_until
    ) then 'answered' end
  ], null);
$$;

revoke all on function private.activity_after(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- An email's click (20261203110000): 'active' is any of the above, reactions now too.
create or replace function private.email_click_led_to(p_member uuid, p_at timestamptz)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_remove(array[
    case when exists (
      select 1 from public.members m
       where m.id = p_member and m.created_at between p_at - interval '1 hour' and p_at + interval '24 hours'
    ) then 'joined' end,
    case when cardinality(private.activity_after(p_member, p_at, p_at + interval '24 hours')) > 0
      then 'active' end,
    case when exists (
      select 1 from public.push_subscriptions x
       where x.member_id = p_member and x.created_at > p_at and x.created_at <= p_at + interval '24 hours'
    ) then 'notifications' end,
    case when exists (
      select 1 from public.install_nudge_taps x
       where x.member_id = p_member and x.at > p_at and x.at <= p_at + interval '24 hours'
    ) then 'install' end
  ], null);
$$;

-- ----------------------------------------------------------------------------
-- Admin › Sent: by kind of push, over the last p_days, how many notifications
-- were sent (a member's devices together are one), tapped, and followed
-- within the hour by writing, or by any activity.
-- ----------------------------------------------------------------------------
create function public.admin_push_taps(p_days integer default 7)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  since timestamptz := now() - make_interval(days => greatest(1, least(coalesce(p_days, 7), 90)));
  result jsonb;
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read what was sent.' using errcode = '42501';
  end if;

  with sent as (
    select l.member_id, l.tag, l.at, min(l.kind) as kind
      from public.delivery_log l
     where l.channel = 'push' and l.outcome = 'sent' and l.at > since
       and l.member_id is not null and l.tag is not null
     group by l.member_id, l.tag, l.at
  ),
  taps as (
    select p.member_id, p.at,
           (select max(l.at) from public.delivery_log l
             where l.channel = 'push' and l.outcome = 'sent'
               and l.member_id = p.member_id and l.tag = p.tag
               and l.at <= p.at and l.at > p.at - interval '7 days') as push_at,
           p.tag
      from public.push_taps p
     where p.at > since
  ),
  per_push as (
    select s.kind, t.first_tap,
           case when t.first_tap is null then '{}'::text[]
                else private.activity_after(s.member_id, t.first_tap, t.first_tap + interval '1 hour')
           end as led_to
      from sent s
      left join lateral (
        select min(t.at) as first_tap from taps t
         where t.member_id = s.member_id and t.tag = s.tag and t.push_at = s.at
      ) t on true
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', g.kind,
           'sent', g.sent,
           'tapped', g.tapped,
           'wrote', g.wrote,
           'active', g.active
         ) order by g.sent desc, g.kind), '[]'::jsonb)
    into result
    from (
      select p.kind,
             count(*) as sent,
             count(p.first_tap) as tapped,
             count(*) filter (where 'wrote' = any (p.led_to)) as wrote,
             count(*) filter (where cardinality(p.led_to) > 0) as active
        from per_push p
       group by p.kind
    ) g;
  return result;
end;
$$;

comment on function public.admin_push_taps(integer) is
  'Admin › Sent: by kind of push, how many were sent, tapped, and followed within the hour by writing or any activity. See 20261209120000.';

revoke all on function public.admin_push_taps(integer) from public, anon;
grant execute on function public.admin_push_taps(integer) to authenticated;

-- ----------------------------------------------------------------------------
-- Admin › Sent's list: for the emails asked about (delivery_log ids), their
-- clicks and what the member's clicks led to in 24 hours, by name.
-- ----------------------------------------------------------------------------
create function public.admin_sent_email_clicks(p_ids bigint[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.sees_admin_site() then
    raise exception 'Only administrators read what was sent.' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', x.id,
           'clicks', x.clicks,
           'guestClicks', x.guest_clicks,
           'firstClickAt', x.first_at,
           'ledTo', to_jsonb(x.led_to)
         )), '[]'::jsonb)
    into result
    from (
      select l.id,
             (select count(*) from public.email_clicks k where k.code = s.code) as clicks,
             (select count(*) from public.email_clicks k
               where k.code = s.code and k.member_id is null) as guest_clicks,
             (select min(k.at) from public.email_clicks k where k.code = s.code) as first_at,
             array(
               select o from (values (1, 'joined'), (2, 'wrote'), (3, 'reacted'), (4, 'answered'),
                                     (5, 'notifications'), (6, 'install')) as v(n, o)
                where exists (
                  select 1 from public.email_clicks k
                   where k.code = s.code and k.member_id is not null
                     and v.o = any (
                       array_remove(private.email_click_led_to(k.member_id, k.at), 'active')
                       || private.activity_after(k.member_id, k.at, k.at + interval '24 hours')))
                order by v.n
             ) as led_to
        from public.delivery_log l
        join public.email_sends s on s.message_id = l.message_id
       where l.id = any (p_ids[1:100]) and l.channel = 'email'
    ) x;
  return result;
end;
$$;

comment on function public.admin_sent_email_clicks(bigint[]) is
  'Admin › Sent: each listed email''s clicks and what they led to in 24 hours. See 20261209120000.';

revoke all on function public.admin_sent_email_clicks(bigint[]) from public, anon;
grant execute on function public.admin_sent_email_clicks(bigint[]) to authenticated;
