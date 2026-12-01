-- ============================================================================
-- Experiments: two versions of a screen, notification or email (the owner, 2026-11-30)
-- ============================================================================
-- An administrator starts an experiment on a switch the app's code reads, with
-- one goal the club already counts. Each member gets version A (as now) or B,
-- from a hash of their account and the experiment, so always the same one, and
-- the club keeps which version they were shown and when they first saw it.
-- Nothing leaves the club, and nobody but administrators sees the counts, which
-- never name anybody. The Privacy Policy says so (the owner approved the
-- wording, 2026-11-30).
--
-- Never for legal text, consent, blocking, reporting, privacy settings, or a
-- version less accessible than the other: Admin → Stats → Experiments says so.
--
-- A member who is suspended or removed always gets A and is not counted. An
-- account without a member yet (still joining) can be counted, so onboarding
-- can be tested. "New members only" counts accounts made after the start.
--
-- Goals are counted from when a member first saw the experiment, and only for
-- members who have had the goal's whole window (a day, a week or 30 days).
-- ============================================================================

create table public.experiments (
  id uuid primary key default gen_random_uuid(),
  switch text not null check (switch ~ '^[a-z0-9-]{2,40}$'),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 100),
  goal text not null check (goal in (
    'reached_home', 'active_next_day', 'came_back_week', 'posted_week', 'rsvp_month',
    'checked_in_month'
  )),
  audience text not null default 'all' check (audience in ('all', 'new')),
  -- The share, in percent, who get B.
  split integer not null default 50 check (split between 1 and 99),
  status text not null default 'running' check (status in ('running', 'ended')),
  winner text check (winner in ('a', 'b')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  started_by uuid references public.members (id) on delete set null,
  check ((status = 'ended') = (ended_at is not null))
);

-- One running experiment a switch.
create unique index experiments_one_running on public.experiments (switch) where status = 'running';

alter table public.experiments enable row level security;
revoke all on public.experiments from public, anon, authenticated;

create table public.experiment_exposures (
  experiment_id uuid not null references public.experiments (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  variant text not null check (variant in ('a', 'b')),
  first_seen_at timestamptz not null default now(),
  primary key (experiment_id, user_id)
);

create index experiment_exposures_user_idx on public.experiment_exposures (user_id);

alter table public.experiment_exposures enable row level security;
revoke all on public.experiment_exposures from public, anon, authenticated;

comment on table public.experiment_exposures is
  'Which version of an experiment each account was shown, and when first. Read only by admin_experiments. See 20261201100000.';

-- ---------------------------------------------------------------------------
-- The version for the signed-in account
-- ---------------------------------------------------------------------------
create or replace function public.my_variant(p_switch text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  exp public.experiments;
  pick text;
begin
  if uid is null then
    return 'a';
  end if;

  select * into exp from public.experiments e
   where e.switch = p_switch and e.status = 'running';
  if not found then
    -- Ended: everybody gets the version it kept, or A.
    select coalesce(e.winner, 'a') into pick from public.experiments e
     where e.switch = p_switch
     order by e.ended_at desc nulls last
     limit 1;
    return coalesce(pick, 'a');
  end if;

  if exists (select 1 from public.members m where m.id = uid and m.status <> 'active') then
    return 'a';
  end if;
  if exp.audience = 'new'
     and (select u.created_at from auth.users u where u.id = uid) < exp.started_at then
    return 'a';
  end if;

  pick := case
    when ((hashtext(uid::text || ':' || exp.id::text)::bigint % 100) + 100) % 100 < exp.split
      then 'b' else 'a' end;

  insert into public.experiment_exposures (experiment_id, user_id, variant)
  values (exp.id, uid, pick)
  on conflict (experiment_id, user_id) do nothing;

  select x.variant into pick from public.experiment_exposures x
   where x.experiment_id = exp.id and x.user_id = uid;
  return pick;
end;
$$;

revoke all on function public.my_variant(text) from public, anon;
grant execute on function public.my_variant(text) to authenticated;

-- ---------------------------------------------------------------------------
-- What each account did and when, for the goals. Internal: no grant.
-- ---------------------------------------------------------------------------
create or replace function public.experiment_activity()
returns table (who uuid, at timestamptz, kind text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.user_id, s.at, 'sign_in' from public.sign_ins s
  union all
  select v.member_id, v.seen_at, 'saw_post' from public.chat_post_views v
  union all
  select e.member_id, e.first_at, 'opened_event' from public.event_member_views e
  union all
  select e.member_id, e.last_at, 'opened_event' from public.event_member_views e
  union all
  select t.author_id, t.created_at, 'wrote' from public.chat_topics t
  union all
  select p.author_id, p.created_at, 'wrote' from public.chat_posts p
  union all
  select c.author_id, c.created_at, 'wrote' from public.chat_messages c
  union all
  select r.member_id, r.created_at, 'rsvp' from public.event_rsvps r
  union all
  select k.member_id, k.checked_in_at, 'checked_in' from public.event_check_ins k
$$;

revoke all on function public.experiment_activity() from public, anon, authenticated;

-- How long each goal gives a member, from when they first saw the experiment.
create or replace function public.experiment_window(p_goal text)
returns interval
language sql
immutable
set search_path = ''
as $$
  select case p_goal
    when 'active_next_day' then interval '1 day'
    when 'reached_home' then interval '7 days'
    when 'came_back_week' then interval '7 days'
    when 'posted_week' then interval '7 days'
    else interval '30 days'
  end
$$;

-- Whether one account did anything, or wrote anything, in [lo, hi). One
-- account's rows only, so each lookup stays small as the club grows.
create or replace function public.experiment_active(p_user uuid, lo timestamptz, hi timestamptz, only_wrote boolean)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.chat_topics t where t.author_id = p_user and t.created_at >= lo and t.created_at < hi)
      or exists (select 1 from public.chat_posts p where p.author_id = p_user and p.created_at >= lo and p.created_at < hi)
      or exists (select 1 from public.chat_messages c where c.author_id = p_user and c.created_at >= lo and c.created_at < hi)
      or (not only_wrote and (
           exists (select 1 from public.sign_ins s where s.user_id = p_user and s.at >= lo and s.at < hi)
        or exists (select 1 from public.chat_post_views v where v.member_id = p_user and v.seen_at >= lo and v.seen_at < hi)
        or exists (select 1 from public.event_member_views e where e.member_id = p_user
                     and ((e.first_at >= lo and e.first_at < hi) or (e.last_at >= lo and e.last_at < hi)))
        or exists (select 1 from public.event_rsvps r where r.member_id = p_user and r.created_at >= lo and r.created_at < hi)
        or exists (select 1 from public.event_check_ins k where k.member_id = p_user and k.checked_in_at >= lo and k.checked_in_at < hi)))
$$;

revoke all on function public.experiment_active(uuid, timestamptz, timestamptz, boolean) from public, anon, authenticated;

-- Whether one account reached the goal within its window after `since`.
-- Seeing the experiment is itself activity, so coming back starts an hour on
-- (the next day) or a day on (the week).
create or replace function public.experiment_reached(p_goal text, p_user uuid, p_since timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case p_goal
    when 'reached_home' then exists (
      select 1 from public.members m
       where m.id = p_user and m.created_at < p_since + interval '7 days')
    when 'active_next_day' then public.experiment_active(
      p_user, p_since + interval '1 hour', p_since + interval '1 day', false)
    when 'came_back_week' then public.experiment_active(
      p_user, p_since + interval '1 day', p_since + interval '7 days', false)
    when 'posted_week' then public.experiment_active(
      p_user, p_since, p_since + interval '7 days', true)
    when 'rsvp_month' then exists (
      select 1 from public.event_rsvps r
       where r.member_id = p_user and r.created_at >= p_since
         and r.created_at < p_since + interval '30 days')
    when 'checked_in_month' then exists (
      select 1 from public.event_check_ins k
       where k.member_id = p_user and k.checked_in_at >= p_since
         and k.checked_in_at < p_since + interval '30 days')
    else false
  end
$$;

revoke all on function public.experiment_reached(text, uuid, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- For administrators
-- ---------------------------------------------------------------------------
create or replace function public.admin_experiments()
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
           'id', e.id,
           'switch', e.switch,
           'name', e.name,
           'goal', e.goal,
           'audience', e.audience,
           'split', e.split,
           'status', e.status,
           'winner', e.winner,
           'startedAt', e.started_at,
           'endedAt', e.ended_at,
           'variants', (
             select jsonb_agg(jsonb_build_object(
                      'variant', v.variant,
                      'exposed', (
                        select count(*) from public.experiment_exposures x
                         where x.experiment_id = e.id and x.variant = v.variant),
                      'finished', (
                        select count(*) from public.experiment_exposures x
                         where x.experiment_id = e.id and x.variant = v.variant
                           and x.first_seen_at + public.experiment_window(e.goal) <= now()),
                      'reached', (
                        select count(*) from public.experiment_exposures x
                         where x.experiment_id = e.id and x.variant = v.variant
                           and x.first_seen_at + public.experiment_window(e.goal) <= now()
                           and public.experiment_reached(e.goal, x.user_id, x.first_seen_at))
                    ) order by v.variant)
               from (values ('a'), ('b')) v(variant)
           )
         ) order by e.status = 'ended', e.started_at desc), '[]'::jsonb)
    into result
    from public.experiments e;
  return result;
end;
$$;

create or replace function public.admin_experiment_start(
  p_switch text, p_name text, p_goal text, p_audience text default 'all', p_split integer default 50
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  if exists (select 1 from public.experiments e where e.switch = p_switch and e.status = 'running') then
    raise exception 'That switch already has an experiment running' using errcode = '23505';
  end if;
  insert into public.experiments (switch, name, goal, audience, split, started_by)
  values (p_switch, btrim(p_name), p_goal, p_audience, p_split, auth.uid())
  returning id into new_id;
  return new_id;
end;
$$;

-- End an experiment, keeping A, B or (null) A.
create or replace function public.admin_experiment_end(p_id uuid, p_winner text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  update public.experiments
     set status = 'ended', ended_at = now(), winner = p_winner
   where id = p_id and status = 'running';
  if not found then
    raise exception 'No running experiment with that id' using errcode = 'P0002';
  end if;
end;
$$;

-- For planning: how often the goal is reached now, and how many people a
-- week an experiment on that audience would see. Rough on purpose: counted
-- from when members joined (or accounts were made, for Reached Home), over
-- the last 26 weeks; a week's people are the accounts made (new members
-- only) or members active (everybody), over the last 8 whole weeks.
create or replace function public.admin_experiment_plan(p_goal text, p_audience text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  span constant interval := interval '26 weeks';
  win interval := public.experiment_window(p_goal);
  this_week timestamptz := date_trunc('week', now() at time zone 'America/Los_Angeles')
                           at time zone 'America/Los_Angeles';
  people integer;
  reached integer;
  weekly numeric;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  if public.experiment_window(p_goal) is null
     or p_goal not in ('reached_home', 'active_next_day', 'came_back_week', 'posted_week',
                       'rsvp_month', 'checked_in_month') then
    raise exception 'Unknown goal: %', p_goal using errcode = '22023';
  end if;

  if p_goal = 'reached_home' then
    select count(*), count(*) filter (where public.experiment_reached(p_goal, u.id, u.created_at))
      into people, reached
      from auth.users u
     where u.created_at >= now() - span and u.created_at + win <= now();
  else
    select count(*), count(*) filter (where public.experiment_reached(p_goal, m.id, m.created_at))
      into people, reached
      from public.members m
     where m.created_at >= now() - span and m.created_at + win <= now();
  end if;

  if p_audience = 'new' then
    select count(*) / 8.0 into weekly
      from auth.users u
     where u.created_at >= this_week - interval '8 weeks' and u.created_at < this_week;
  else
    select coalesce(avg(n), 0) into weekly
      from (
        select date_trunc('week', a.at at time zone 'America/Los_Angeles') as week,
               count(distinct a.who) as n
          from public.experiment_activity() a
         where a.at >= this_week - interval '8 weeks' and a.at < this_week
         group by 1
      ) w;
  end if;

  return jsonb_build_object(
    'goal', p_goal,
    'audience', p_audience,
    'people', people,
    'reached', reached,
    'weekly', round(weekly, 1)
  );
end;
$$;

revoke all on function public.admin_experiments() from public, anon;
revoke all on function public.admin_experiment_start(text, text, text, text, integer) from public, anon;
revoke all on function public.admin_experiment_end(uuid, text) from public, anon;
revoke all on function public.admin_experiment_plan(text, text) from public, anon;
grant execute on function public.admin_experiments() to authenticated;
grant execute on function public.admin_experiment_start(text, text, text, text, integer) to authenticated;
grant execute on function public.admin_experiment_end(uuid, text) to authenticated;
grant execute on function public.admin_experiment_plan(text, text) to authenticated;
