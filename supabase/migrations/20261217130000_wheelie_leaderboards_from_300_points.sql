-- ============================================================================
-- The Wheelie leaderboards open at 300 points
-- ============================================================================
-- The leaderboards (public.wheelie_board, 20261203130000) are for members
-- with 300 or more Wheelie points in all:
--
--   * a member with fewer than 300 lifetime points may not read a board (an
--     administrator still may, to look after it);
--   * nobody with fewer than 300 lifetime points is listed on any board, the
--     reader included. Members on a board are still ranked by the window's
--     points (last 7 days, last 30 days or lifetime), among those listed.
--
-- Lifetime points are public.member_wheelies.points, as last counted
-- (nightly, and when a member opens their own History).
--
-- Same signature, so the app needs nothing new to call it. Undo:
-- supabase/undo/20261217130000.sql.
-- ============================================================================

create or replace function public.wheelie_board(p_window text, p_organization uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  least_points constant integer := 300;
  result jsonb;
begin
  if not public.is_member() then
    raise exception 'Only a member can see the leaderboards.' using errcode = '42501';
  end if;
  if not public.is_admin() and coalesce((
    select w.points from public.member_wheelies w where w.member_id = me
  ), 0) < least_points then
    raise exception 'The leaderboards open at % Wheelie points.', least_points
      using errcode = '42501';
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
       and w.points >= least_points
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
