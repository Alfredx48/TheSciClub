-- ============================================================================
-- Admin → Stats: who comes back after joining (the owner, 2026-11-30)
-- ============================================================================
-- Two views, counts only, from rows the club already keeps. Nothing is sent
-- anywhere, and no member is named.
--
-- Active is anything a member's account did that the club keeps a time for:
-- signing in, seeing a post on Home, opening an event, asking, replying,
-- messaging, RSVPing or checking in. Simply opening the app is not kept per
-- day (auth.sessions keeps only the last use), so a member who opens the app
-- and reads nothing new does not count.
--
-- Time is counted from when the member was made, which is reaching Home:
-- week 0 is their first 7 days, week 1 the 7 after, and so on.
--
-- The joining funnel follows the accounts made in the period, as Joining
-- does: made an account → reached Home → came back within their first week
-- (active after their first 24 hours, before 7 days) → still coming in weeks
-- 1 to 3 (days 7 to 28). A step counts only members old enough to have had
-- the chance, so a member who joined yesterday is not a member who did not
-- come back; each step's `of` says how many were.
--
-- Retention ignores the period: the last six months by the month members
-- joined, in California, and for weeks 1, 2, 4, 8 and 12 the share active in
-- that week. A week counts only members who have finished it. Every member
-- counts, removed and suspended too: leaving is what this measures.
-- ============================================================================

create or replace function public.admin_club_comeback(period text default 'all')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  zone constant text := 'America/Los_Angeles';
  first_month date := (date_trunc('month', now() at time zone zone) - interval '5 months')::date;
  span interval;
  since timestamptz;
  until timestamptz;
  result jsonb;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  span := case period
    when '24h' then interval '1 day' when 'prev24h' then interval '1 day'
    when '7d' then interval '7 days' when 'prev7d' then interval '7 days'
    when '30d' then interval '30 days' when 'prev30d' then interval '30 days'
    when 'all' then null
  end;
  if period is null or (span is null and period <> 'all') then
    raise exception 'Unknown period: %', period using errcode = '22023';
  end if;
  until := case when period like 'prev%' then now() - span else now() end;
  since := coalesce(until - span, '-infinity'::timestamptz);

  with
  activity as (
    select s.user_id as who, s.at, false as wrote from public.sign_ins s
    union all
    select v.member_id, v.seen_at, false from public.chat_post_views v
    union all
    select e.member_id, e.first_at, false from public.event_member_views e
    union all
    select e.member_id, e.last_at, false from public.event_member_views e
    union all
    select t.author_id, t.created_at, true from public.chat_topics t
    union all
    select p.author_id, p.created_at, true from public.chat_posts p
    union all
    select c.author_id, c.created_at, true from public.chat_messages c
    union all
    select r.member_id, r.created_at, true from public.event_rsvps r
    union all
    select k.member_id, k.checked_in_at, true from public.event_check_ins k
  ),
  -- How long after joining each thing happened, never before it.
  after_joining as (
    select m.id as who, m.created_at as joined, a.at - m.created_at as after, a.wrote
      from public.members m
      join activity a on a.who = m.id
     where a.at >= m.created_at
  ),
  member_weeks as (
    select distinct who, floor(extract(epoch from after) / 604800)::int as week
      from after_joining
  ),
  cohort as (
    select u.id,
           m.created_at as joined,
           m.id is not null as member,
           exists (
             select 1 from after_joining a
              where a.who = u.id and a.after >= interval '1 day' and a.after < interval '7 days'
           ) as came_back,
           exists (
             select 1 from after_joining a
              where a.who = u.id and a.after >= interval '7 days' and a.after < interval '28 days'
           ) as stayed,
           exists (
             select 1 from after_joining a
              where a.who = u.id and a.wrote and a.after < interval '7 days'
           ) as joined_in
      from auth.users u
      left join public.members m on m.id = u.id
     where u.created_at >= since and u.created_at < until
  ),
  week_old as (
    select * from cohort where member and joined <= now() - interval '7 days'
  ),
  months as (
    select (date_trunc('month', m.created_at at time zone zone))::date as month, m.id, m.created_at
      from public.members m
     where m.created_at at time zone zone >= first_month
  )
  select jsonb_build_object(
    'asOf', now(),
    'period', period,
    'funnel', jsonb_build_object(
      'accounts', (select count(*) from cohort),
      'reachedHome', (select count(*) from cohort where member),
      'weekOld', (select count(*) from week_old),
      'cameBack', (select count(*) from week_old where came_back),
      'joinedIn', (select count(*) from week_old where joined_in),
      'monthOld', (
        select count(*) from week_old where came_back and joined <= now() - interval '28 days'
      ),
      'stayed', (
        select count(*) from week_old
         where came_back and stayed and joined <= now() - interval '28 days'
      )
    ),
    'retention', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'month', g.month,
               'joined', (select count(*) from months x where x.month = g.month),
               'weeks', (
                 select jsonb_agg(jsonb_build_object(
                          'week', n,
                          'of', (
                            select count(*) from months x
                             where x.month = g.month
                               and x.created_at + (n + 1) * interval '7 days' <= now()
                          ),
                          'active', (
                            select count(*) from months x
                             where x.month = g.month
                               and x.created_at + (n + 1) * interval '7 days' <= now()
                               and exists (
                                 select 1 from member_weeks w where w.who = x.id and w.week = n
                               )
                          )
                        ) order by n)
                   from unnest(array[1, 2, 4, 8, 12]) n
               )
             ) order by g.month desc), '[]'::jsonb)
        from (
          select generate_series(first_month, date_trunc('month', now() at time zone zone)::date,
                                 interval '1 month')::date as month
        ) g
    )
  ) into result;

  return result;
end;
$$;

comment on function public.admin_club_comeback(text) is
  'Admin → Stats: the joining funnel to coming back, and retention by month joined. Counts only. See 20261130120000.';

revoke all on function public.admin_club_comeback(text) from public, anon;
grant execute on function public.admin_club_comeback(text) to authenticated;
