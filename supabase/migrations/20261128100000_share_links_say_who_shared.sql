-- ============================================================================
-- Share links say who shared them, and with which button; Admin › Invites
-- says who brings people in, and which buttons do
-- ============================================================================
-- The owner, 2026-11-28: "Can we track on admin who clicks the create email
-- or share button, which creates a special link, and who ends up coming in
-- through those links? This way we know how effective these are.. also have
-- a leaderboard of who brings in the most people into the club.." Asked which
-- links: every share link. Asked who counts: "Anyone who joined or returned
-- to the app. The email request to get people to come back is to get people
-- to log back in. Btw, we should notify admins if someone else clicked that
-- button and when. No need to spam people". Then: "I should say buttons as
-- there are many. We should have a leaderboard of these buttons as well".
--
--   * share_links: one a member, what they share (a post, an event, a room,
--     an organization, their invite link from Me, or an administrator's
--     Create email asking a member to come back) and the button they share it
--     with (Copy link, Share elsewhere or Share the link, Create email), with
--     a ref the link carries as ?ref=. So whoever comes in through a link is
--     credited to the button too. The ref lets nobody in and opens nothing.
--   * share_link_taps: each press of one of those buttons.
--   * share_link_visits: each opening of a link. Somebody signed out is
--     counted and nothing more; a member is kept once a link, as having
--     joined through it, come back through it (nothing from them in the three
--     days before), or just opened it.
--   * admin_share_board: for Admin › Invites, who brings people in (joined
--     through their invite email, QR code, invite link or share link, or came
--     back through a share link), which buttons do, and each share link.
--   * admin_member_asks: on a member's page, which administrators already
--     made the Create email to them, and when, so nobody sends a second.
--   * admin_member_share_join: on a member's page, the share link they
--     joined through.
--
-- Only administrators read any of it. Expand only: new tables and functions.
-- ============================================================================

create table public.share_links (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default encode(extensions.gen_random_bytes(6), 'hex'),
  member_id uuid not null references public.members (id) on delete cascade,
  kind text not null check (kind in ('post', 'event', 'room', 'organization', 'invite', 'ask')),
  -- The button: Copy link (and Make a link), Share elsewhere (and Share the
  -- link), or Create email, which is an administrator's alone.
  how text not null check (how in ('copy', 'share', 'email') and (how = 'email') = (kind = 'ask')),
  -- The post, event, room, organization or code shared, or the member asked.
  target text not null check (char_length(target) between 1 and 100),
  -- Where the link goes, in the app, for the log.
  path text not null check (char_length(path) between 1 and 500 and left(path, 1) = '/'),
  title text check (char_length(title) <= 200),
  created_at timestamptz not null default now(),
  unique (member_id, kind, target, how)
);

comment on table public.share_links is
  'A member''s link to something they shared, and the button they shared it with, carrying ?ref= so Admin › Invites can say who and which button brought whom in. Lets nobody in. See 20261128100000.';

create table public.share_link_taps (
  id bigint generated always as identity primary key,
  link_id uuid not null references public.share_links (id) on delete cascade,
  at timestamptz not null default now()
);

create index share_link_taps_link_at_idx on public.share_link_taps (link_id, at desc);

comment on table public.share_link_taps is
  'Each press of the button a share link belongs to. See 20261128100000.';

create table public.share_link_visits (
  id bigint generated always as identity primary key,
  link_id uuid not null references public.share_links (id) on delete cascade,
  -- Null for somebody signed out, or not yet a member.
  member_id uuid references public.members (id) on delete cascade,
  came text not null check (came in ('opened', 'joined', 'returned')),
  at timestamptz not null default now()
);

create index share_link_visits_link_at_idx on public.share_link_visits (link_id, at desc);
-- A member counts once a link, and joins through one link at most.
create unique index share_link_visits_member_once
  on public.share_link_visits (link_id, member_id) where member_id is not null;
create unique index share_link_visits_joined_once
  on public.share_link_visits (member_id) where came = 'joined';

comment on table public.share_link_visits is
  'Each opening of a share link: signed out (counted only), or a member who joined through it, came back through it, or opened it. See 20261128100000.';

alter table public.share_links enable row level security;
alter table public.share_link_taps enable row level security;
alter table public.share_link_visits enable row level security;
revoke all on table public.share_links, public.share_link_taps, public.share_link_visits
  from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- The ref for what a member shares with one button: the same each time.
-- ----------------------------------------------------------------------------
create function public.share_link(
  p_kind text,
  p_target text,
  p_path text,
  p_title text default null,
  p_how text default 'copy'
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  what text := nullif(btrim(coalesce(p_target, '')), '');
  goes text := btrim(coalesce(p_path, ''));
  called text := left(nullif(btrim(coalesce(p_title, '')), ''), 200);
  made public.share_links;
begin
  if me is null or not exists (
    select 1 from public.members m where m.id = me and m.status = 'active'
  ) then
    raise exception 'Only members share links.' using errcode = '42501';
  end if;
  if p_kind is null or p_kind not in ('post', 'event', 'room', 'organization', 'invite', 'ask') then
    raise exception 'Unknown kind of link: %', p_kind using errcode = '22023';
  end if;
  if p_how is null or p_how not in ('copy', 'share', 'email') or (p_how = 'email') <> (p_kind = 'ask') then
    raise exception 'Unknown button for that link: %', p_how using errcode = '22023';
  end if;
  if p_kind = 'ask' and not public.is_admin() then
    raise exception 'Only an administrator asks a member to come back.' using errcode = '42501';
  end if;
  if what is null or char_length(what) > 100 then
    raise exception 'Say what is shared.' using errcode = '22023';
  end if;
  if left(goes, 1) <> '/' or char_length(goes) > 500 then
    raise exception 'A link goes to a page in the club.' using errcode = '22023';
  end if;
  insert into public.share_links (member_id, kind, how, target, path, title)
  values (me, p_kind, p_how, what, goes, called)
  on conflict (member_id, kind, target, how) do update
    set path = excluded.path,
        title = coalesce(excluded.title, public.share_links.title)
  returning * into made;
  return made.ref;
end;
$$;

comment on function public.share_link(text, text, text, text, text) is
  'The ref a member''s link to something carries (?ref=) for one button (copy, share or email), made the first time they press it. See 20261128100000.';

revoke all on function public.share_link(text, text, text, text, text) from public, anon;
grant execute on function public.share_link(text, text, text, text, text) to authenticated;

-- ----------------------------------------------------------------------------
-- A press of the button one's own link belongs to.
-- ----------------------------------------------------------------------------
create function public.share_link_tapped(p_ref text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Two presses in a breath are one.
  insert into public.share_link_taps (link_id)
  select l.id
    from public.share_links l
   where l.ref = btrim(coalesce(p_ref, ''))
     and l.member_id = auth.uid()
     and not exists (
       select 1 from public.share_link_taps t
        where t.link_id = l.id and t.at > now() - interval '5 seconds'
     );
end;
$$;

comment on function public.share_link_tapped(text) is
  'Keeps a press of Copy link, Share elsewhere or Create email on the caller''s own share link. See 20261128100000.';

revoke all on function public.share_link_tapped(text) from public, anon;
grant execute on function public.share_link_tapped(text) to authenticated;

-- ----------------------------------------------------------------------------
-- A link with a ref was opened. Answers what it was taken as:
--   'held'      not a member yet (signed out, or joining): keep the ref and
--               ask again once a member (p_fresh false);
--   'joined'    became a member through it;
--   'returned'  a member back after three days with nothing from them;
--   'opened'    a member who was around anyway;
--   'own'       the sharer's own link; null for a ref that is not one.
-- p_fresh: the ref is in the address just opened, rather than kept from an
-- earlier opening. Only a fresh opening is counted for somebody signed out.
-- ----------------------------------------------------------------------------
create function public.share_link_opened(p_ref text, p_fresh boolean default true)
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
  if found then
    return was;
  end if;

  came := case
    -- Joined after the link was made: within the hour of opening it, or
    -- within the week with the ref kept from before they were a member.
    when joined_at >= link.created_at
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

  insert into public.share_link_visits (link_id, member_id, came)
  values (link.id, me, came)
  on conflict do nothing;
  return came;
end;
$$;

comment on function public.share_link_opened(text, boolean) is
  'Counts an opening of a share link: signed out, counted only (held); a member, kept once as joined, returned or opened. See 20261128100000.';

revoke all on function public.share_link_opened(text, boolean) from public;
grant execute on function public.share_link_opened(text, boolean) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- On a member's page: who already made the Create email to them, and when.
-- ----------------------------------------------------------------------------
create function public.admin_member_asks(p_member uuid)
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
           'openedAt', v.at,
           'came', v.came
         ) order by t.last_at desc), '[]'::jsonb)
    into result
    from public.share_links l
    join public.members a on a.id = l.member_id
    join lateral (
      select max(x.at) as last_at, count(*) as n
        from public.share_link_taps x where x.link_id = l.id
    ) t on t.n > 0
    left join public.share_link_visits v on v.link_id = l.id and v.member_id = p_member
   where l.kind = 'ask' and l.target = p_member::text;
  return result;
end;
$$;

comment on function public.admin_member_asks(uuid) is
  'To administrators: who made the Create email asking this member back, when last and how often, and when the member opened it. See 20261128100000.';

revoke all on function public.admin_member_asks(uuid) from public, anon;
grant execute on function public.admin_member_asks(uuid) to authenticated;

-- On a member's page, How they joined: the share link they joined through,
-- when no invite brought them (an invite says it already).
create function public.admin_member_share_join(p_member uuid)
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
  select jsonb_build_object(
           'by', jsonb_build_object('id', a.id, 'name', a.display_name),
           'kind', l.kind,
           'how', l.how,
           'title', l.title,
           'path', l.path,
           'at', v.at
         )
    into result
    from public.share_link_visits v
    join public.share_links l on l.id = v.link_id
    join public.members a on a.id = l.member_id
   where v.member_id = p_member and v.came = 'joined'
   limit 1;
  return result;
end;
$$;

comment on function public.admin_member_share_join(uuid) is
  'To administrators: the share link a member joined through, who shared it and with which button. See 20261128100000.';

revoke all on function public.admin_member_share_join(uuid) from public, anon;
grant execute on function public.admin_member_share_join(uuid) to authenticated;


-- ----------------------------------------------------------------------------
-- Admin › Invites: who brings people in, which buttons do, each share link.
--
-- A button is named by a key the admin site words:
--   invite_email              Invite new members, Add and send the link
--   qr, link, qr_and_link     Me › Make the QR code, Make a link, or both for
--                             one code; code, before which was kept
--   invite:share              Share the link, on a code shown on Me
--   post_invite               Let people join through this link, on a post
--   <kind>:copy, <kind>:share Copy link, Share elsewhere on a post, event,
--                             room or organization
--   ask:email                 Create email, on a member's page
-- Each new member counts once, for the invite they joined with when there is
-- one (and, for an invite link shared from Me, for the button that shared
-- it), else for the share link they joined through.
-- ----------------------------------------------------------------------------
create function public.admin_share_board(p_limit integer default 300)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  cap integer := least(greatest(coalesce(p_limit, 300), 1), 1000);
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  with
  links as (
    select l.*,
           case when l.kind = 'invite' and l.how = 'copy' then 'link'
                else l.kind || ':' || l.how end as button
      from public.share_links l
  ),
  -- Who joined by an invite: its email's sender, or its code's maker.
  by_invite as (
    select m.id as member, m.created_at as at,
           coalesce(q.admin_id, i.invited_by_member_id) as credit,
           coalesce(
             (select k.button
                from public.share_link_visits v join links k on k.id = v.link_id
               where v.member_id = m.id and v.came = 'joined' and k.kind = 'invite'
               limit 1),
             case when q.id is null then 'invite_email'
                  when q.made_to_share then 'post_invite'
                  else coalesce(q.made_as, 'code') end
           ) as button
      from public.members m
      join public.invites i on i.id = m.invite_id
      left join public.qr_codes q on q.id = i.qr_code_id
     where coalesce(q.admin_id, i.invited_by_member_id) is not null
  ),
  -- Who joined through a share link, unless an invite already says whose.
  by_link as (
    select v.member_id as member, v.at, k.member_id as credit, k.button
      from public.share_link_visits v
      join links k on k.id = v.link_id
     where v.came = 'joined'
       and not exists (select 1 from by_invite b where b.member = v.member_id)
  ),
  joins as (
    select * from by_invite union all select * from by_link
  ),
  returns as (
    select distinct k.member_id as credit, v.member_id as member, k.button
      from public.share_link_visits v
      join links k on k.id = v.link_id
     where v.came = 'returned'
  ),
  -- Every press of a button: share links' presses, invite emails sent, and
  -- codes made (Make a link both makes the code and copies it: counted once).
  presses as (
    select k.button, k.member_id as who, k.how
      from public.share_link_taps t
      join links k on k.id = t.link_id
     where k.button <> 'link'
    union all
    select 'invite_email', i.invited_by_member_id, 'email'
      from public.invites i
     where i.sent_at is not null and i.email is not null
    union all
    select case when q.made_to_share then 'post_invite' else coalesce(q.made_as, 'code') end,
           q.admin_id, 'code'
      from public.qr_codes q
  ),
  -- Openings: of a share link, and of an invite email.
  opens as (
    select k.button
      from public.share_link_visits v
      join links k on k.id = v.link_id
    union all
    select 'invite_email'
      from public.invites i
     where i.sent_at is not null and i.email is not null
       and (i.opened_at is not null or i.link_opened_at is not null)
  ),
  buttons as (
    select x.button,
           (select count(*) from presses p where p.button = x.button) as presses,
           (select count(distinct p.who) from presses p where p.button = x.button) as people,
           (select count(*) from opens o where o.button = x.button) as opens,
           (select count(*) from joins j where j.button = x.button) as joined,
           (select count(distinct r.member) from returns r where r.button = x.button) as came_back
      from (select button from presses union select button from joins
            union select button from returns) x
  ),
  people as (
    select credit from joins union select credit from returns
    union select who from presses where who is not null
  ),
  board as (
    select p.id, p.display_name,
           (select count(*) from joins j where j.credit = p.id) as joined,
           (select count(distinct r.member) from returns r where r.credit = p.id) as came_back,
           (select count(*) from presses x where x.who = p.id and x.how in ('copy', 'share')) as shares,
           (select count(*) from presses x where x.who = p.id and x.how = 'email'
               and x.button = 'ask:email') as asks,
           (select count(*) from presses x where x.who = p.id and x.button = 'invite_email') as emails,
           (select count(*) from presses x where x.who = p.id and x.how = 'code') as codes,
           (select coalesce(jsonb_object_agg(g.button, g.n), '{}'::jsonb)
              from (select j.button, count(*) as n from joins j where j.credit = p.id group by 1) g) as joined_by,
           (select coalesce(jsonb_object_agg(g.button, g.n), '{}'::jsonb)
              from (select r.button, count(distinct r.member) as n from returns r where r.credit = p.id group by 1) g) as came_back_by
      from people x
      join public.members p on p.id = x.credit
  ),
  shown as (
    select k.*,
           (select min(t.at) from public.share_link_taps t where t.link_id = k.id) as first_tap,
           (select max(t.at) from public.share_link_taps t where t.link_id = k.id) as last_tap,
           (select max(v.at) from public.share_link_visits v where v.link_id = k.id) as last_visit
      from links k
     where exists (select 1 from public.share_link_taps t where t.link_id = k.id)
        or exists (select 1 from public.share_link_visits v where v.link_id = k.id)
  ),
  latest as (
    select s.*, greatest(s.last_tap, s.last_visit) as last_at
      from shown s
     order by greatest(s.last_tap, s.last_visit) desc nulls last
     limit cap
  )
  select jsonb_build_object(
    'asOf', now(),
    'board', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', b.id, 'name', b.display_name,
               'joined', b.joined, 'cameBack', b.came_back,
               'shares', b.shares, 'asks', b.asks, 'emails', b.emails, 'codes', b.codes,
               'joinedBy', b.joined_by, 'cameBackBy', b.came_back_by
             ) order by b.joined + b.came_back desc, b.joined desc,
                        b.shares + b.asks + b.emails + b.codes desc, b.display_name)
        from board b
    ), '[]'::jsonb),
    'buttons', coalesce((
      select jsonb_agg(jsonb_build_object(
               'button', u.button, 'presses', u.presses, 'people', u.people,
               'opens', u.opens, 'joined', u.joined, 'cameBack', u.came_back
             ) order by u.joined + u.came_back desc, u.joined desc, u.presses desc, u.button)
        from buttons u
    ), '[]'::jsonb),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id,
               'kind', s.kind,
               'button', s.button,
               'path', s.path,
               'title', s.title,
               'by', jsonb_build_object('id', s.member_id,
                       'name', (select m.display_name from public.members m where m.id = s.member_id)),
               'askedMember', case when s.kind = 'ask' then (
                   select jsonb_build_object('id', m.id, 'name', m.display_name)
                     from public.members m where m.id::text = s.target) end,
               'firstTapAt', s.first_tap,
               'lastTapAt', s.last_tap,
               'lastAt', s.last_at,
               'presses', (select count(*) from public.share_link_taps t where t.link_id = s.id),
               'opens', (select count(*) from public.share_link_visits v where v.link_id = s.id),
               'people', coalesce((
                 select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.display_name,
                                                     'came', v.came, 'at', v.at)
                                  order by v.at)
                   from public.share_link_visits v
                   join public.members m on m.id = v.member_id
                  where v.link_id = s.id and v.came in ('joined', 'returned')
               ), '[]'::jsonb)
             ) order by s.last_at desc nulls last)
        from latest s
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$$;

comment on function public.admin_share_board(integer) is
  'Admin › Invites, to administrators only: who brings people in (joined by their invite email, code or share link, or came back through a share link), which buttons do, and each share link with its presses, openings and who joined or came back. See 20261128100000.';

revoke all on function public.admin_share_board(integer) from public, anon;
grant execute on function public.admin_share_board(integer) to authenticated;
