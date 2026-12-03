-- ============================================================================
-- Wheelie points are counted once a night, and when a member opens History
-- ============================================================================
-- The owner's side, 2026-12-03: every five minutes, day and night, the
-- database worked out every member's points again (private.refresh_wheelies)
-- whether or not anybody looked: 288 times a day, about half a second each on
-- the club's small database machine, and one of the eight jobs that start in
-- the same second at every five-minute mark.
--
-- Now the stored totals (public.member_wheelies: the card on Me, the
-- leaderboards) are counted:
--   1. once a night, at 08:05 UTC, just after midnight Pacific;
--   2. when a member opens their own History (public.wheelies_catch_up), for
--      the whole club, so a leaderboard opened from there compares everybody
--      as of the same moment. At most once in five minutes however many
--      members open it, so it is never counted more often than it was.
--
-- History itself is not changed: it works a member's points out as it is
-- opened (public.member_wheelie_points) and never read the stored totals.
-- The Hall of Top Wheelies reads the points themselves too, not the totals.
-- What changes: the number on Me's History card can be up to a day behind
-- until History is opened.
--
-- private.refresh_wheelies is called as it stands, whatever it counts.
--
-- Probe: supabase/tests/wheelies-catch-up.sql.
-- Undo: supabase/undo/20261203210000.sql.
-- ============================================================================

-- When the totals were last counted for a member opening History.
create table private.wheelies_counted (
  one boolean primary key default true check (one),
  at timestamptz not null
);
insert into private.wheelies_counted (at) values (now());

-- True when this call counted; false when they were counted in the last five
-- minutes. Two members at once: the second waits for the first's count and
-- then finds it done.
create function public.wheelies_catch_up()
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_member() then
    raise exception 'Only a member''s History counts Wheelie points.' using errcode = '42501';
  end if;
  update private.wheelies_counted c
     set at = now()
   where c.at < now() - interval '5 minutes';
  if not found then
    return false;
  end if;
  perform private.refresh_wheelies();
  return true;
end;
$$;
revoke all on function public.wheelies_catch_up() from public, anon;
grant execute on function public.wheelies_catch_up() to authenticated;

do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'refresh-wheelies';
  perform cron.schedule('refresh-wheelies', '5 8 * * *', 'select private.refresh_wheelies()');
end; $$;
