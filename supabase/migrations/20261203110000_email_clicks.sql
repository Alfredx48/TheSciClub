-- ============================================================================
-- Clicks on the links in the club's emails, and what each led to
-- ============================================================================
-- The owner, 2026-12-03: "Can we track clicks on all the e-mails? Also if that
-- click resulted in, activity, turning notifications on, or clicking the
-- nudge to install the app", then "24 hours, count guests".
--
-- Each email the club sends with links (invites, event invites, reminders,
-- waiting-for-you, message emails and the morning roundup, guests' event
-- changes, calendar replies) gets a code of its own, kept here with its kind,
-- subject, a hash of the address (as delivery_log keeps it, never the
-- address) and Resend's id. Its links to the club carry the code as ?ref=,
-- which the site and the app already report through share_link_opened
-- (20261128100000): that function now asks private.email_link_opened first,
-- so the iPhone app already out counts them, with no new request.
--
-- A click by somebody not signed in (a guest, or before signing in) is kept
-- without a member and answered 'held', as a share link's is; once they are a
-- member, the app settles it (p_fresh false) and the click becomes theirs.
--
-- What a click led to, in the 24 hours after it, read from what is already
-- kept, only when an administrator asks:
--   joined          became a member (an invite)
--   active          wrote a message, post or reply (not an anonymous one), or
--                   answered an event
--   notifications   a device's notifications turned on (push_subscriptions)
--   install         tapped the install-the-app nudge (install_nudge_taps, new)
--
-- Read by admin_member_email_log (a member's page: each email, its clicks
-- and what followed) and admin_email_clicks (Admin › Sent: by kind).
--
-- Expand only: new tables and functions; share_link_opened keeps its
-- signature and its answers.
--
-- Probe: supabase/tests/email-clicks.sql.
-- ============================================================================

create table public.email_sends (
  code text primary key check (code ~ '^[0-9a-f]{12}$'),
  kind text not null check (char_length(kind) between 1 and 40),
  subject text,
  address_hash text,
  message_id text,
  sent_at timestamptz not null default now()
);

create index email_sends_message_idx on public.email_sends (message_id) where message_id is not null;
create index email_sends_sent_idx on public.email_sends (sent_at desc);

comment on table public.email_sends is
  'Each email the club sent with links: its code (the ?ref= on its links), kind, subject, address hash and Resend id. See 20261203110000.';

alter table public.email_sends enable row level security;
revoke all on table public.email_sends from public, anon, authenticated;

create table public.email_clicks (
  id bigint generated always as identity primary key,
  code text not null references public.email_sends (code) on delete cascade,
  member_id uuid references public.members (id) on delete cascade,
  at timestamptz not null default now()
);

create index email_clicks_code_at_idx on public.email_clicks (code, at desc);
create index email_clicks_member_at_idx on public.email_clicks (member_id, at desc);

comment on table public.email_clicks is
  'Each click of a link in a club email, by a member, or by nobody signed in yet (a guest). See 20261203110000.';

alter table public.email_clicks enable row level security;
revoke all on table public.email_clicks from public, anon, authenticated;

create table public.install_nudge_taps (
  id bigint generated always as identity primary key,
  member_id uuid references public.members (id) on delete cascade,
  action text not null check (action in ('home_screen', 'app_store', 'open_in_app')),
  at timestamptz not null default now()
);

create index install_nudge_taps_member_at_idx on public.install_nudge_taps (member_id, at desc);

comment on table public.install_nudge_taps is
  'Taps on the nudge to install the club: Home Screen, App Store, or open in the app. See 20261203110000.';

alter table public.install_nudge_taps enable row level security;
revoke all on table public.install_nudge_taps from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- A tap on the install nudge. Counted, never more than a few a minute each.
-- ----------------------------------------------------------------------------
create function public.note_install_nudge(p_action text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if p_action not in ('home_screen', 'app_store', 'open_in_app') then
    return;
  end if;
  if me is not null and not exists (select 1 from public.members m where m.id = me) then
    me := null;
  end if;
  if (
    select count(*) from public.install_nudge_taps t
     where t.at > now() - interval '1 minute'
       and (t.member_id = me or (me is null and t.member_id is null))
  ) >= (case when me is null then 100 else 5 end) then
    return;
  end if;
  insert into public.install_nudge_taps (member_id, action) values (me, p_action);
end;
$$;

comment on function public.note_install_nudge(text) is
  'Keeps a tap on the install-the-app nudge. See 20261203110000.';

revoke all on function public.note_install_nudge(text) from public;
grant execute on function public.note_install_nudge(text) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- A click on an email's link, from share_link_opened.
-- ----------------------------------------------------------------------------
create function private.email_link_opened(p_code text, p_fresh boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is not null and not exists (
    select 1 from public.members m where m.id = me and m.status = 'active'
  ) then
    me := null;
  end if;

  if me is null then
    -- Counted, not named; and not without end, should a link be opened by a script.
    if p_fresh and (
      select count(*) from public.email_clicks c
       where c.code = p_code and c.at > now() - interval '1 hour'
    ) < 50 then
      insert into public.email_clicks (code, member_id) values (p_code, null);
    end if;
    return 'held';
  end if;

  if not p_fresh then
    -- Settled once a member: their click from before, signed out, is theirs.
    update public.email_clicks c set member_id = me
     where c.id = (
       select c2.id from public.email_clicks c2
        where c2.code = p_code and c2.member_id is null and c2.at > now() - interval '30 days'
        order by c2.at desc limit 1
     );
    if found then
      return 'opened';
    end if;
  end if;

  -- A reload, or the app and the site both, within ten minutes, is one click.
  if not exists (
    select 1 from public.email_clicks c
     where c.code = p_code and c.member_id = me and c.at > now() - interval '10 minutes'
  ) then
    insert into public.email_clicks (code, member_id) values (p_code, me);
  end if;
  return 'opened';
end;
$$;

revoke all on function private.email_link_opened(text, boolean) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- What a member's click led to, in the 24 hours after it.
-- ----------------------------------------------------------------------------
create function private.email_click_led_to(p_member uuid, p_at timestamptz)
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
    case when exists (
      select 1 from public.chat_messages x
       where x.author_id = p_member and x.created_at > p_at and x.created_at <= p_at + interval '24 hours'
    ) or exists (
      select 1 from public.chat_posts x
       where x.author_id = p_member and not coalesce(x.anonymous, false)
         and x.created_at > p_at and x.created_at <= p_at + interval '24 hours'
    ) or exists (
      select 1 from public.event_rsvps x
       where x.member_id = p_member
         and greatest(x.created_at, x.updated_at) > p_at
         and greatest(x.created_at, x.updated_at) <= p_at + interval '24 hours'
    ) then 'active' end,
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

revoke all on function private.email_click_led_to(uuid, timestamptz) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- A member's page: each email to their address, as admin_member_emails
-- (20261202170000) lists it, with its clicks and what followed.
-- ----------------------------------------------------------------------------
create function public.admin_member_email_log(p_member uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  wanted text;
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only administrators read what was sent.' using errcode = '42501';
  end if;

  select encode(sha256(convert_to(lower(trim(u.email::text)), 'UTF8')), 'hex')
    into wanted
    from auth.users u
   where u.id = p_member and u.email is not null;
  if wanted is null then
    return '[]'::jsonb;
  end if;

  with sent as (
    select distinct on (coalesce(l.message_id, l.id::text))
           l.message_id, l.kind, l.outcome, l.reason,
           min(l.at) over (partition by coalesce(l.message_id, l.id::text)) as first_at
      from public.delivery_log l
     where l.channel = 'email' and l.address_hash = wanted
     order by coalesce(l.message_id, l.id::text), l.at desc, l.id desc
  ),
  latest as (
    select * from sent order by first_at desc limit 50
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'sentAt', x.first_at,
           'subject', x.kind,
           'outcome', x.outcome,
           'reason', x.reason,
           'kind', s.kind,
           'clicks', coalesce(c.n, 0),
           'firstClickAt', c.first_at,
           'ledTo', coalesce(c.led_to, '[]'::jsonb)
         ) order by x.first_at desc), '[]'::jsonb)
    into result
    from latest x
    left join public.email_sends s on s.message_id = x.message_id
    left join lateral (
      select count(*) as n, min(k.at) as first_at,
             (select coalesce(jsonb_agg(distinct o), '[]'::jsonb)
                from public.email_clicks k2,
                     unnest(private.email_click_led_to(k2.member_id, k2.at)) o
               where k2.code = s.code and k2.member_id = p_member) as led_to
        from public.email_clicks k
       where k.code = s.code and (k.member_id = p_member or k.member_id is null)
    ) c on s.code is not null;
  return result;
end;
$$;

comment on function public.admin_member_email_log(uuid) is
  'Each email the club sent a member''s address, its clicks and what they led to in 24 hours. See 20261203110000.';

revoke all on function public.admin_member_email_log(uuid) from public, anon;
grant execute on function public.admin_member_email_log(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- Admin › Sent: by kind of email, over the last p_days, how many were sent,
-- clicked, and led to each. Guests' clicks count as clicks.
-- ----------------------------------------------------------------------------
create function public.admin_email_clicks(p_days integer default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only administrators read what was sent.' using errcode = '42501';
  end if;

  with s as (
    select e.code, e.kind from public.email_sends e
     where e.sent_at > now() - make_interval(days => greatest(1, least(coalesce(p_days, 30), 90)))
  ),
  per_send as (
    select s.code, s.kind,
           count(k.id) as clicks,
           count(k.id) filter (where k.member_id is null) as guest_clicks,
           (select coalesce(array_agg(distinct o), '{}')
              from public.email_clicks k2,
                   unnest(private.email_click_led_to(k2.member_id, k2.at)) o
             where k2.code = s.code and k2.member_id is not null) as led_to
      from s
      left join public.email_clicks k on k.code = s.code
     group by s.code, s.kind
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'kind', g.kind,
           'sent', g.sent,
           'clicked', g.clicked,
           'clicks', g.clicks,
           'guestClicks', g.guest_clicks,
           'joined', g.joined,
           'active', g.active,
           'notifications', g.notifications,
           'install', g.install
         ) order by g.sent desc), '[]'::jsonb)
    into result
    from (
      select p.kind,
             count(*) as sent,
             count(*) filter (where p.clicks > 0) as clicked,
             sum(p.clicks) as clicks,
             sum(p.guest_clicks) as guest_clicks,
             count(*) filter (where 'joined' = any (p.led_to)) as joined,
             count(*) filter (where 'active' = any (p.led_to)) as active,
             count(*) filter (where 'notifications' = any (p.led_to)) as notifications,
             count(*) filter (where 'install' = any (p.led_to)) as install
        from per_send p
       group by p.kind
    ) g;
  return result;
end;
$$;

comment on function public.admin_email_clicks(integer) is
  'Admin › Sent: by kind of email, how many were sent, clicked and led to joining, activity, notifications or the install nudge. See 20261203110000.';

revoke all on function public.admin_email_clicks(integer) from public, anon;
grant execute on function public.admin_email_clicks(integer) to authenticated;

-- ----------------------------------------------------------------------------
-- share_link_opened (20261130150000), asking about an email's code first.
-- Same signature, same answers.
-- ----------------------------------------------------------------------------
create or replace function public.share_link_opened(p_ref text, p_fresh boolean default true)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  link public.share_links;
  joined_at timestamptz;
  was text;
  came text;
begin
  -- A link in one of the club's emails (20261203110000): its own code.
  if exists (select 1 from public.email_sends s where s.code = btrim(coalesce(p_ref, ''))) then
    return private.email_link_opened(btrim(p_ref), coalesce(p_fresh, true));
  end if;

  select * into link from public.share_links l where l.ref = btrim(coalesce(p_ref, ''));
  if not found then
    return null;
  end if;
  if me is not null and me = link.member_id then
    return 'own';
  end if;

  select m.created_at into joined_at
    from public.members m
   where m.id = me and m.status = 'active';
  if joined_at is null then
    -- Counted, not named; and not without end, should a link be opened by a script.
    if coalesce(p_fresh, true) and (
      select count(*) from public.share_link_visits v
       where v.link_id = link.id and v.at > now() - interval '1 hour'
    ) < 200 then
      insert into public.share_link_visits (link_id, member_id, came) values (link.id, null, 'opened');
    end if;
    return 'held';
  end if;

  select v.came into was
    from public.share_link_visits v
   where v.link_id = link.id and v.member_id = me;

  came := case
    -- Joined after the link was made: within the hour of opening it, or
    -- within the week with the ref kept from before they were a member.
    when was is null
         and joined_at >= link.created_at
         and (joined_at > now() - interval '1 hour'
              or (not coalesce(p_fresh, true) and joined_at > now() - interval '7 days'))
         and not exists (
           select 1 from public.share_link_visits v where v.member_id = me and v.came = 'joined'
         )
      then 'joined'
    -- A member of more than three days with no sign of them in the three
    -- before this hour: the link brought them back.
    when joined_at < now() - interval '3 days'
         and not exists (
           select 1 from public.sign_ins s
            where s.user_id = me
              and s.at >= now() - interval '3 days' and s.at < now() - interval '1 hour'
         )
         and not exists (
           select 1 from public.member_device_checks c
            where c.member_id = me
              and c.seen_at >= now() - interval '3 days' and c.seen_at < now() - interval '1 hour'
         )
      then 'returned'
    else 'opened'
  end;

  -- Each opening; a reload, or the ref settled after signing in, is the same one.
  if not exists (
    select 1 from public.share_link_opens o
     where o.link_id = link.id and o.member_id = me and o.at > now() - interval '10 minutes'
  ) then
    insert into public.share_link_opens (link_id, member_id, came) values (link.id, me, came);
  end if;

  if was is not null then
    return was;
  end if;
  insert into public.share_link_visits (link_id, member_id, came)
  values (link.id, me, came)
  on conflict do nothing;
  return came;
end;
$$;
