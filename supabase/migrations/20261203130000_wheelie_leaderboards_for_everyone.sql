-- ============================================================================
-- Wheelie leaderboards for every member
-- ============================================================================
-- The owner, 2026-12-03: "People should see leaderboards overall, within the
-- orgs they are members, and either last 7 days, last 30 days, and lifetime.
-- The default view should be last 30 days within the largest org they are a
-- member of. If they are a member of multiple orgs let them select the org
-- from a drop down."
--
-- public.member_wheelies gains the last 7 and last 30 days' points beside
-- the lifetime total and this month's, worked out with them every five
-- minutes (private.refresh_wheelies). The days are rolling: the last 7 days
-- are the 7 times 24 hours before the refresh.
--
-- public.wheelie_board(window, organization) is one board: everyone in the
-- club, or one organization the reader belongs to (an administrator may read
-- any). Who is on it, as elsewhere names are listed: active members who show
-- in Peers, never one the reader has blocked or who blocked the reader, and
-- the reader themself; nobody with no points in the window. Ranks are counted
-- among those, so a hidden member leaves no gap.
--
-- public.wheelie_board_organizations() is the reader's organizations, largest
-- first, for the board's choice of organization.
--
-- Expand only: two columns with defaults, a function replaced with the same
-- signature, two new functions. public.wheelie_leaderboard (the monthly board)
-- is untouched.
-- ============================================================================

alter table public.member_wheelies
  add column if not exists week_points integer not null default 0,
  add column if not exists days30_points integer not null default 0;

create or replace function private.refresh_wheelies()
returns void
language sql
security definer
set search_path = ''
as $$
  with
  month as (
    select date_trunc('month', now() at time zone 'America/Los_Angeles')::date as starts
  ),
  totals as (
    select m.id as member_id,
           coalesce(sum(l.points), 0)::integer as points,
           coalesce(sum(l.points) filter (
             where (l.at at time zone 'America/Los_Angeles')::date >= (select starts from month)
           ), 0)::integer as month_points,
           coalesce(sum(l.points) filter (where l.at >= now() - interval '7 days'), 0)::integer
             as week_points,
           coalesce(sum(l.points) filter (where l.at >= now() - interval '30 days'), 0)::integer
             as days30_points
      from public.members m
      left join private.wheelie_ledger() l on l.member_id = m.id
     where m.type <> 'organization' and not m.is_seed
     group by m.id
  )
  insert into public.member_wheelies
    (member_id, points, month, month_points, week_points, days30_points, updated_at)
  select t.member_id, t.points, (select starts from month), t.month_points,
         t.week_points, t.days30_points, now()
    from totals t
  on conflict (member_id) do update
     set points = excluded.points,
         month = excluded.month,
         month_points = excluded.month_points,
         week_points = excluded.week_points,
         days30_points = excluded.days30_points,
         updated_at = excluded.updated_at
   where (member_wheelies.points, member_wheelies.month, member_wheelies.month_points,
          member_wheelies.week_points, member_wheelies.days30_points)
         is distinct from (excluded.points, excluded.month, excluded.month_points,
                           excluded.week_points, excluded.days30_points);
$$;
revoke all on function private.refresh_wheelies() from public, anon, authenticated;

select private.refresh_wheelies();

-- The reader's organizations, largest first (by active members), then by name.
create function public.wheelie_board_organizations()
returns table (organization_id uuid, name text, members integer)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.name,
         (select count(*)::integer
            from public.organization_members x
            join public.members xm on xm.id = x.member_id and xm.status = 'active'
           where x.organization_id = o.id and x.left_at is null and x.denied_at is null)
    from public.organization_members om
    join public.organizations o on o.id = om.organization_id
   where public.is_member()
     and om.member_id = auth.uid()
     and om.left_at is null
     and om.denied_at is null
     and o.removed_at is null
     and not o.is_the_club
   order by 3 desc, o.name, o.id;
$$;
revoke all on function public.wheelie_board_organizations() from public, anon;
grant execute on function public.wheelie_board_organizations() to authenticated;

-- One board: p_window is 'week' (last 7 days), 'days30' (last 30 days) or
-- 'lifetime'; p_organization null is everyone in the club.
create function public.wheelie_board(p_window text, p_organization uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  result jsonb;
begin
  if not public.is_member() then
    raise exception 'Only a member can see the leaderboards.' using errcode = '42501';
  end if;
  if p_window is null or p_window not in ('week', 'days30', 'lifetime') then
    raise exception 'No such leaderboard: %.', p_window using errcode = '22023';
  end if;
  if p_organization is not null and not public.is_admin() and not exists (
    select 1 from public.organization_members om
     where om.organization_id = p_organization and om.member_id = me
       and om.left_at is null and om.denied_at is null
  ) then
    raise exception 'Only its members can see an organization''s leaderboard.'
      using errcode = '42501';
  end if;

  with board as (
    select w.member_id, s.points,
           (rank() over (order by s.points desc))::integer as rank
      from public.member_wheelies w
      cross join lateral (
        select case p_window
                 when 'week' then w.week_points
                 when 'days30' then w.days30_points
                 else w.points
               end as points
      ) s
      join public.members m on m.id = w.member_id and m.status = 'active'
     where s.points > 0
       and (m.id = me or (m.show_in_browse and not public.members_blocked(me, m.id)))
       and (p_organization is null or exists (
         select 1 from public.organization_members om
          where om.organization_id = p_organization and om.member_id = m.id
            and om.left_at is null and om.denied_at is null
       ))
  )
  select jsonb_build_object(
           'top', coalesce((
             select jsonb_agg(jsonb_build_object(
                      'member_id', t.member_id, 'rank', t.rank, 'points', t.points
                    ) order by t.rank, t.member_id)
               from (select b.* from board b order by b.rank, b.member_id limit 50) t
           ), '[]'),
           'me', (
             select jsonb_build_object('rank', b.rank, 'points', b.points)
               from board b where b.member_id = me
           )
         )
    into result;
  return result;
end;
$$;
revoke all on function public.wheelie_board(text, uuid) from public, anon;
grant execute on function public.wheelie_board(text, uuid) to authenticated;
