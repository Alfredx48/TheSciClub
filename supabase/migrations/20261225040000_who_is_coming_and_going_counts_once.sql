-- ============================================================================
-- Who is coming and going: each member's weeks are walked once
-- ============================================================================
-- admin_club_lifecycle (Stats > Overview) made the list of members and the
-- weeks they were active, then, for every member and week shown, searched that
-- whole list again for the week before or after. A list made inside a query
-- has no index, so the time grew much faster than the club.
--
-- Now the list is put in order once, and each row looks only at the member's
-- row before it and after it. The answer is the same, and so are its shape,
-- who may ask (sees_admin_site) and the grants. Nothing else changes: no
-- table, no index, no other function.
--
-- To undo: supabase/undo/20261225040000.sql.

create or replace function public.admin_club_lifecycle()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  zone constant text := 'America/Los_Angeles';
  this_week date := date_trunc('week', now() at time zone zone)::date;
  first_week date := this_week - 8 * 7;
begin
  if not public.sees_admin_site() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  return (
    with
    people as materialized (
      select m.id, (m.created_at at time zone zone)::date as joined
        from public.members m where m.type <> 'organization'
    ),
    active as materialized (
      select distinct a.who, date_trunc('week', a.at at time zone zone)::date as week
        from public.experiment_activity() a
       where a.at >= (first_week::timestamp at time zone zone)
    ),
    -- One row per member and active week: had they joined before it, and were
    -- they active the week before and the week after?
    runs as (
      select a.week,
             p.joined < a.week as joined_before,
             lag(a.week) over member is not distinct from a.week - 7 as week_before,
             lead(a.week) over member is not distinct from a.week + 7 as week_after
        from active a
        join people p on p.id = a.who
      window member as (partition by a.who order by a.week)
    ),
    counts as (
      select r.week,
             count(*) filter (where r.joined_before and r.week_before) as returning,
             count(*) filter (where r.joined_before and not r.week_before) as back,
             count(*) filter (where not r.week_after) as quiet_after
        from runs r
       group by r.week
    ),
    joins as (
      select date_trunc('week', p.joined::timestamp)::date as week, count(*) as n
        from people p
       group by 1
    ),
    weeks as (
      select w::date as week from generate_series(first_week + 7, this_week, interval '1 week') w
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'week', w.week,
             'new', coalesce(j.n, 0),
             'returning', coalesce(c.returning, 0),
             'back', coalesce(c.back, 0),
             -- Active the week before this one, and not in this one.
             'quiet', coalesce(b.quiet_after, 0)
           ) order by w.week), '[]'::jsonb)
      from weeks w
      left join joins j on j.week = w.week
      left join counts c on c.week = w.week
      left join counts b on b.week = w.week - 7
  );
end;
$$;

revoke all on function public.admin_club_lifecycle() from public, anon;
grant execute on function public.admin_club_lifecycle() to authenticated;
