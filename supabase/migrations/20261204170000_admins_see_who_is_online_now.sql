-- ============================================================================
-- Admin → Members shows who has the club open right now
-- ============================================================================
-- The owner, 2026-12-03: "a feature in admin to see how many people are live
-- actively on the app and who they are".
--
-- Nothing said that before: the device check and the active day are noted
-- once a day. So each open copy of the club notes itself here about once a
-- minute while it is on screen (src/lib/here.ts), and an administrator reads
-- who did in the last two minutes.
--
--   * One row per member, overwritten: when this visit started, when the
--     member was last here, and how (the app, the Home Screen app or a
--     browser, and the system). No pages, no history.
--   * A visit starts again after three minutes without a note.
--   * A note within 30 seconds of the last is not written, however many tabs
--     or devices send it.
--   * Only active members are noted; seed members are never listed.
--
-- Expand only: a new table and two new functions.
-- ============================================================================

create table private.member_here (
  member_id uuid primary key references public.members (id) on delete cascade,
  started_at timestamptz not null default now(),
  seen_at timestamptz not null default now(),
  surface text not null check (surface in ('browser', 'home_screen', 'app')),
  os text check (char_length(os) <= 20)
);
create index member_here_seen_at on private.member_here (seen_at);
revoke all on private.member_here from public, anon, authenticated;

comment on table private.member_here is
  'Who has the club open: one row per member, noted about once a minute while on screen. See 20261204170000.';

-- True when noted (or noted under 30 seconds ago), false for somebody who is
-- not an active member, so the app stops asking for a while.
create function public.note_here(p_surface text, p_os text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  member uuid := auth.uid();
begin
  if member is null or not exists (
    select 1 from public.members m where m.id = member and m.status = 'active'
  ) then
    return false;
  end if;
  if p_surface is null or p_surface not in ('browser', 'home_screen', 'app') then
    raise exception 'Unknown surface' using errcode = '22023';
  end if;
  insert into private.member_here as h (member_id, started_at, seen_at, surface, os)
  values (member, now(), now(), p_surface, left(p_os, 20))
  on conflict (member_id) do update
     set started_at = case when h.seen_at < now() - interval '3 minutes'
                           then now() else h.started_at end,
         seen_at = now(),
         surface = excluded.surface,
         os = excluded.os
   where h.seen_at < now() - interval '30 seconds';
  return true;
end;
$$;

revoke all on function public.note_here(text, text) from public, anon;
grant execute on function public.note_here(text, text) to authenticated;

create function public.admin_online_now()
returns table (
  member_id uuid,
  display_name text,
  started_at timestamptz,
  seen_at timestamptz,
  surface text,
  os text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return query
    select h.member_id, m.display_name, h.started_at, h.seen_at, h.surface, h.os
      from private.member_here h
      join public.members m on m.id = h.member_id
     where h.seen_at > now() - interval '2 minutes'
       and m.status = 'active'
       and not m.is_seed
     order by h.started_at;
end;
$$;

comment on function public.admin_online_now() is
  'For Admin → Members: who had the club open in the last two minutes, since when and how. See 20261204170000.';

revoke all on function public.admin_online_now() from public, anon;
grant execute on function public.admin_online_now() to authenticated;
