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
-- Expand only: a new table and function; admin_member_asks keeps its
-- signature and gains two keys.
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
-- still greys Create email (72 hours).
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
   where s.id = (
     select x.id
       from public.share_link_sends x
       join public.share_links l on l.id = x.link_id
      where l.member_id = me and l.kind = 'ask' and l.how = 'email'
        and l.target = p_member::text and x.at > now() - interval '72 hours'
      order by x.at desc
      limit 1
   );
end;
$$;

comment on function public.admin_member_ask_unsent(uuid) is
  'An administrator takes back their own Confirm sent to this member, within 72 hours. See 20261130150000.';

revoke all on function public.admin_member_ask_unsent(uuid) from public, anon;
grant execute on function public.admin_member_ask_unsent(uuid) to authenticated;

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
           'came', v.came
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
   where l.kind = 'ask' and l.target = p_member::text;
  return result;
end;
$$;

comment on function public.admin_member_asks(uuid) is
  'To administrators: who made the Create email asking this member back, when last and how often, when each confirmed it sent, and when the member opened it. See 20261128100000, 20261130150000.';
