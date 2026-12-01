-- ============================================================================
-- Create email: Confirm sent, and 72 hours before anybody sends it again
-- ============================================================================
-- The owner, 2026-11-30: "When someone clicks on the "create email" button on
-- a peers profile, we should alert that user who clicked the button and when.
-- So we do not have multiple people e-mailing the user the same day.. Maybe
-- the button should change to confirm sent, let the admin confirm an e-mail
-- was sent. Then grey out the button for 72 hours".
--
-- Create email only opens the administrator's own mail app (20261121010000),
-- so the club cannot see the email go. After it, the card offers Confirm
-- sent; admin_member_ask_sent keeps that press, and admin_member_asks now
-- says, for each administrator, when they last confirmed one. The card greys
-- Create email for 72 hours after the latest.
--
-- And every time the member clicks the email's link (the owner, 2026-11-30:
-- "Can we also log if the user clicked the link in the e-mail to come back
-- into the app? … Have it presented with who created an e-mail"):
-- share_link_visits keeps a member once a link, so share_link_opens keeps
-- each opening, and admin_member_asks says, on each administrator's line,
-- when the member last clicked their email's link, how often, and when it
-- brought them back; or that it was opened on a device not signed in.
--
-- Expand only: new tables and functions; share_link_opened and
-- admin_member_asks keep their signatures, answers and keys, and the latter
-- gains six keys.
-- ============================================================================

create table public.share_link_sends (
  id bigint generated always as identity primary key,
  link_id uuid not null references public.share_links (id) on delete cascade,
  at timestamptz not null default now()
);

create index share_link_sends_link_at_idx on public.share_link_sends (link_id, at desc);

comment on table public.share_link_sends is
  'Each Confirm sent an administrator pressed after Create email: the email went. See 20261130150000.';

alter table public.share_link_sends enable row level security;
revoke all on table public.share_link_sends from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- Confirm sent: on the caller's own Create email to this member.
-- ----------------------------------------------------------------------------
create function public.admin_member_ask_sent(p_member uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  link uuid;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  select l.id into link
    from public.share_links l
   where l.member_id = me and l.kind = 'ask' and l.how = 'email' and l.target = p_member::text;
  if link is null then
    raise exception 'Press Create email first.' using errcode = '22023';
  end if;
  -- Two presses in a breath are one.
  if exists (
    select 1 from public.share_link_sends s
     where s.link_id = link and s.at > now() - interval '1 minute'
  ) then
    return;
  end if;
  insert into public.share_link_sends (link_id) values (link);
end;
$$;

comment on function public.admin_member_ask_sent(uuid) is
  'An administrator confirms the Create email to this member went. See 20261130150000.';

revoke all on function public.admin_member_ask_sent(uuid) from public, anon;
grant execute on function public.admin_member_ask_sent(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- Undo: Confirm sent pressed by mistake. Only one's own, and only while it
-- still greys Create email (72 hours); all of them, so a second press (from
-- another tab, say) does not keep it grey (the owner, 2026-11-30: "If
-- someone unconfirms it, then it should no longer be greyed").
-- ----------------------------------------------------------------------------
create function public.admin_member_ask_unsent(p_member uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  delete from public.share_link_sends s
   using public.share_links l
   where l.id = s.link_id
     and l.member_id = me and l.kind = 'ask' and l.how = 'email'
     and l.target = p_member::text and s.at > now() - interval '72 hours';
end;
$$;

comment on function public.admin_member_ask_unsent(uuid) is
  'An administrator takes back their own Confirm sent to this member, every one within 72 hours, so Create email is no longer grey for it. See 20261130150000.';

revoke all on function public.admin_member_ask_unsent(uuid) from public, anon;
grant execute on function public.admin_member_ask_unsent(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- Every opening of a share link by a member, not only the first.
-- ----------------------------------------------------------------------------
create table public.share_link_opens (
  id bigint generated always as identity primary key,
  link_id uuid not null references public.share_links (id) on delete cascade,
  member_id uuid not null references public.members (id) on delete cascade,
  came text not null check (came in ('opened', 'joined', 'returned')),
  at timestamptz not null default now()
);

create index share_link_opens_link_member_at_idx
  on public.share_link_opens (link_id, member_id, at desc);

comment on table public.share_link_opens is
  'Each time a member opened a share link (once in ten minutes), and whether it brought them in or back. share_link_visits keeps only the first. See 20261130150000.';

alter table public.share_link_opens enable row level security;
revoke all on table public.share_link_opens from public, anon, authenticated;

-- share_link_opened (20261128100000), keeping each opening as well. Same
-- signature, same answers.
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

-- ----------------------------------------------------------------------------
-- admin_member_asks (20261128100000), with sentAt and sends for each
-- administrator. Same signature, same keys as before, two more.
-- ----------------------------------------------------------------------------
create or replace function public.admin_member_asks(p_member uuid)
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
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'by', jsonb_build_object('id', a.id, 'name', a.display_name),
           'at', t.last_at,
           'times', t.n,
           'sentAt', s.last_at,
           'sends', coalesce(s.n, 0),
           'openedAt', v.at,
           'came', v.came,
           'clickedAt', coalesce(c.last_at, v.at),
           'clicks', case when c.n > 0 then c.n when v.at is not null then 1 else 0 end,
           'backAt', coalesce(c.back_at, case when v.came in ('returned', 'joined') then v.at end),
           'signedOutAt', z.at
         ) order by greatest(t.last_at, s.last_at) desc nulls last), '[]'::jsonb)
    into result
    from public.share_links l
    join public.members a on a.id = l.member_id
    join lateral (
      select max(x.at) as last_at, count(*) as n
        from public.share_link_taps x where x.link_id = l.id
    ) t on t.n > 0
    left join lateral (
      select max(y.at) as last_at, count(*) as n
        from public.share_link_sends y where y.link_id = l.id
    ) s on true
    left join public.share_link_visits v on v.link_id = l.id and v.member_id = p_member
    -- Every click of the email's link by this member.
    left join lateral (
      select max(o.at) as last_at, count(*) as n,
             max(o.at) filter (where o.came in ('returned', 'joined')) as back_at
        from public.share_link_opens o where o.link_id = l.id and o.member_id = p_member
    ) c on true
    -- Opened on a device not signed in: likely the member, before signing in.
    left join lateral (
      select max(y.at) as at
        from public.share_link_visits y where y.link_id = l.id and y.member_id is null
    ) z on true
   where l.kind = 'ask' and l.target = p_member::text;
  return result;
end;
$$;

comment on function public.admin_member_asks(uuid) is
  'To administrators: who made the Create email asking this member back, when last and how often, when each confirmed it sent, and when and how often the member clicked its link. See 20261128100000, 20261130150000.';
