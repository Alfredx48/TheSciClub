-- ============================================================================
-- Stats: lifecycle, and groups to compare (the owner, 2026-11-30)
-- ============================================================================
-- Counts only, for administrators, from what the club keeps (active is
-- experiment_activity, 20261201100000: signing in, seeing a post, opening an
-- event, posting, messaging, RSVPing or checking in). No Privacy change.
--
-- Lifecycle, each of the last eight weeks (Monday to Sunday in California):
-- new members; returning (active this week and last); back after a break
-- (active this week, not last, joined before); gone quiet (active last week,
-- not this one).
--
-- Groups: saved by an administrator, by who members are (with SCI, relative
-- or spouse, professional, mentor), an organization they belong to, an event
-- they checked in at, or when they joined. Each is compared with everybody on
-- the same few numbers. Organization accounts are never counted.
-- ============================================================================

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
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;

  return (
    with
    people as (
      select m.id, (m.created_at at time zone zone)::date as joined
        from public.members m where m.type <> 'organization'
    ),
    active as (
      select distinct a.who, date_trunc('week', a.at at time zone zone)::date as week
        from public.experiment_activity() a
        join people p on p.id = a.who
       where a.at >= (first_week::timestamp at time zone zone)
    ),
    weeks as (
      select w::date as week from generate_series(first_week + 7, this_week, interval '1 week') w
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'week', w.week,
             'new', (select count(*) from people p where p.joined >= w.week and p.joined < w.week + 7),
             'returning', (
               select count(*) from active a
                 join people p on p.id = a.who and p.joined < w.week
                where a.week = w.week
                  and exists (select 1 from active b where b.who = a.who and b.week = w.week - 7)),
             'back', (
               select count(*) from active a
                 join people p on p.id = a.who and p.joined < w.week
                where a.week = w.week
                  and not exists (select 1 from active b where b.who = a.who and b.week = w.week - 7)),
             'quiet', (
               select count(*) from active b
                where b.week = w.week - 7
                  and not exists (select 1 from active a where a.who = b.who and a.week = w.week))
           ) order by w.week), '[]'::jsonb)
      from weeks w
  );
end;
$$;

revoke all on function public.admin_club_lifecycle() from public, anon;
grant execute on function public.admin_club_lifecycle() to authenticated;

-- ---------------------------------------------------------------------------
-- Groups
-- ---------------------------------------------------------------------------
create table public.admin_cohorts (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 60),
  kind text not null check (kind in (
    'sci', 'family', 'professional', 'mentor', 'organization', 'event', 'joined'
  )),
  ref uuid,
  joined_from date,
  joined_to date,
  created_at timestamptz not null default now(),
  created_by uuid references public.members (id) on delete set null,
  check ((kind in ('organization', 'event')) = (ref is not null)),
  check ((kind = 'joined') = (joined_from is not null and joined_to is not null)),
  check (joined_from is null or joined_from <= joined_to)
);

alter table public.admin_cohorts enable row level security;
revoke all on public.admin_cohorts from public, anon, authenticated;

-- The members of a group, or everybody when p_id is null. Internal.
create or replace function public.cohort_members(p_id uuid)
returns table (id uuid, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select m.id, m.created_at
    from public.members m
    left join public.admin_cohorts c on c.id = p_id
   where m.type <> 'organization'
     and (p_id is null or case c.kind
       when 'sci' then m.injury_type is null or m.injury_type not in ('family', 'professional')
       when 'family' then m.injury_type = 'family'
       when 'professional' then m.injury_type = 'professional'
       when 'mentor' then m.type = 'mentor'
       when 'organization' then exists (
         select 1 from public.organization_members o
          where o.organization_id = c.ref and o.member_id = m.id and o.left_at is null)
       when 'event' then exists (
         select 1 from public.event_check_ins k where k.event_id = c.ref and k.member_id = m.id)
       when 'joined' then (m.created_at at time zone 'America/Los_Angeles')::date
                          between c.joined_from and c.joined_to
       else false
     end)
$$;

revoke all on function public.cohort_members(uuid) from public, anon, authenticated;

-- One group's numbers. Internal.
create or replace function public.cohort_numbers(p_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with g as (select * from public.cohort_members(p_id))
  select jsonb_build_object(
    'members', (select count(*) from g),
    'active30', (
      select count(*) from g
       where public.experiment_active(g.id, now() - interval '30 days', now(), false)),
    'cameBack', jsonb_build_object(
      'of', (select count(*) from g where g.created_at <= now() - interval '7 days'),
      'n', (select count(*) from g where g.created_at <= now() - interval '7 days'
              and public.experiment_active(g.id, g.created_at + interval '1 day',
                                           g.created_at + interval '7 days', false))),
    'posted', jsonb_build_object(
      'of', (select count(*) from g where g.created_at <= now() - interval '7 days'),
      'n', (select count(*) from g where g.created_at <= now() - interval '7 days'
              and public.experiment_active(g.id, g.created_at, g.created_at + interval '7 days', true))),
    'week4', jsonb_build_object(
      'of', (select count(*) from g where g.created_at <= now() - interval '35 days'),
      'n', (select count(*) from g where g.created_at <= now() - interval '35 days'
              and public.experiment_active(g.id, g.created_at + interval '28 days',
                                           g.created_at + interval '35 days', false)))
  )
$$;

revoke all on function public.cohort_numbers(uuid) from public, anon, authenticated;

create or replace function public.admin_cohorts_compare()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'everybody', public.cohort_numbers(null),
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'name', c.name, 'kind', c.kind,
               'numbers', public.cohort_numbers(c.id)
             ) order by c.created_at)
        from public.admin_cohorts c
    ), '[]'::jsonb)
  );
end;
$$;

-- What a group can be made of: organizations, and events somebody checked in at.
create or replace function public.admin_cohort_choices()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'organizations', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) order by o.name)
        from public.organizations o
       where exists (select 1 from public.organization_members x
                      where x.organization_id = o.id and x.left_at is null)
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'start', e.start_time)
                       order by e.start_time desc)
        from (select e.* from public.events e
               where exists (select 1 from public.event_check_ins k where k.event_id = e.id)
               order by e.start_time desc limit 60) e
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.admin_cohort_save(
  p_name text, p_kind text, p_ref uuid default null, p_from date default null, p_to date default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  made uuid;
begin
  if not public.is_admin() then
    raise exception 'Not an administrator' using errcode = '42501';
  end if;
  insert into public.admin_cohorts (name, kind, ref, joined_from, joined_to, created_by)
  values (btrim(p_name), p_kind, p_ref, p_from, p_to, auth.uid())
  returning id into made;
  return made;
end;
$$;

create or replace function public.admin_cohort_delete(p_id uuid)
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
  delete from public.admin_cohorts where id = p_id;
end;
$$;

revoke all on function public.admin_cohorts_compare() from public, anon;
revoke all on function public.admin_cohort_choices() from public, anon;
revoke all on function public.admin_cohort_save(text, text, uuid, date, date) from public, anon;
revoke all on function public.admin_cohort_delete(uuid) from public, anon;
grant execute on function public.admin_cohorts_compare() to authenticated;
grant execute on function public.admin_cohort_choices() to authenticated;
grant execute on function public.admin_cohort_save(text, text, uuid, date, date) to authenticated;
grant execute on function public.admin_cohort_delete(uuid) to authenticated;
