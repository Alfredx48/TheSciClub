-- ============================================================================
-- A multi-day event's days can each have their own hours
-- ============================================================================
-- The owner, 2026-11-28: a weekend camp whose Sunday runs 10 to 2 while
-- Friday and Saturday run 9 to 5. The event stays one event, one RSVP, from
-- its first day's start to its last day's end; event_days says each day's
-- hours, and the page, the cards and Add to calendar read them. An event
-- with no rows runs straight through, as every event did before.
--
-- Its days are a pattern of offsets from its first day, so a series gives
-- every date the same shape: set_event_days sets this date and the later
-- ones of its series, and keeps the pattern in the series' template for the
-- dates still to be made (extend_event_series, 20261128210000's with this).
--
-- Read by whoever can read the event (the events table's own rule, through
-- its row). Signed out, the public page shows the whole run as before.
--
-- Undo: supabase/undo/20261128220000.sql.
-- Probe: supabase/tests/each-day-its-own-hours.sql.
-- ============================================================================

create table public.event_days (
  event_id uuid not null references public.events (id) on delete cascade,
  day date not null,
  starts time not null,
  ends time not null,
  primary key (event_id, day),
  constraint event_days_end_after_start check (ends > starts)
);
alter table public.event_days enable row level security;
revoke all on public.event_days from public, anon, authenticated;
grant select on public.event_days to authenticated;
create policy "members read the days of the events they can see" on public.event_days
  for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_days.event_id));
comment on table public.event_days is
  'A multi-day event''s own hours for each day, when they differ. Written through set_event_days. See 20261128220000.';

-- Gives an event the days of a pattern, [{offset, starts, ends}], counted
-- from its first day, and runs it from the first day's start to the last
-- day's end on the wall clock.
create function private.give_event_days(p_event uuid, p_pattern jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  zone constant text := 'America/Los_Angeles';
  first_day date;
begin
  select (e.start_time at time zone zone)::date into first_day from public.events e where e.id = p_event;
  if first_day is null then
    return;
  end if;
  delete from public.event_days d where d.event_id = p_event;
  if p_pattern is null or jsonb_array_length(p_pattern) = 0 then
    return;
  end if;
  insert into public.event_days (event_id, day, starts, ends)
  select p_event, first_day + (p ->> 'offset')::integer, (p ->> 'starts')::time, (p ->> 'ends')::time
    from jsonb_array_elements(p_pattern) p;
  update public.events e
     set start_time = (select (d.day + d.starts) at time zone zone from public.event_days d
                        where d.event_id = p_event order by d.day limit 1),
         end_time = (select (d.day + d.ends) at time zone zone from public.event_days d
                      where d.event_id = p_event order by d.day desc limit 1),
         updated_at = now()
   where e.id = p_event;
end;
$$;

revoke all on function private.give_event_days(uuid, jsonb) from public, anon, authenticated;

-- [{day: 'YYYY-MM-DD', starts: 'HH:MM', ends: 'HH:MM'}], two to 31 days in
-- order, or [] for none: this date and, in a series, every later one.
create function public.set_event_days(event uuid, days jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.events%rowtype;
  pattern jsonb := '[]'::jsonb;
  first_day date;
  bad boolean;
begin
  select * into target from public.events e where e.id = set_event_days.event;
  if not found then
    raise exception 'That event is not on the calendar any more.' using errcode = 'P0002';
  end if;
  if not public.may_change_event(set_event_days.event) then
    raise exception 'You cannot change this event.' using errcode = '42501';
  end if;
  if target.feed_id is not null then
    raise exception 'An event from an organization''s calendar keeps that calendar''s hours.'
      using errcode = '22023';
  end if;
  if days is null or jsonb_typeof(days) <> 'array' then
    raise exception 'Say each day''s hours.' using errcode = '22023';
  end if;

  if jsonb_array_length(days) > 0 then
    if target.all_day then
      raise exception 'An all-day event has no hours.' using errcode = '22023';
    end if;
    if jsonb_array_length(days) < 2 or jsonb_array_length(days) > 31 then
      raise exception 'Give two to 31 days their hours.' using errcode = '22023';
    end if;
    begin
      select (days -> 0 ->> 'day')::date into first_day;
      select bool_or(r.ends <= r.starts or r.day - first_day > 30 or r.day <= r.before)
        into bad
        from (select (d ->> 'day')::date as day, (d ->> 'starts')::time as starts,
                     (d ->> 'ends')::time as ends,
                     lag((d ->> 'day')::date) over (order by n) as before
                from jsonb_array_elements(days) with ordinality as x(d, n)) r;
    exception when others then
      raise exception 'Each day needs its date and its hours, ending after they start.'
        using errcode = '22023';
    end;
    if bad then
      raise exception 'Each day needs its date and its hours, ending after they start.'
        using errcode = '22023';
    end if;
    select jsonb_agg(jsonb_build_object(
             'offset', (d ->> 'day')::date - first_day,
             'starts', d ->> 'starts', 'ends', d ->> 'ends') order by n)
      into pattern
      from jsonb_array_elements(days) with ordinality as x(d, n);
  end if;

  -- This date from its own first day; the later ones of a series by the
  -- same pattern from theirs.
  update public.events e
     set start_time = (first_day + (pattern -> 0 ->> 'starts')::time) at time zone 'America/Los_Angeles'
   where e.id = target.id and first_day is not null;
  perform private.give_event_days(e.id, pattern)
     from public.events e
    where e.id = target.id
       or (target.series_id is not null and e.series_id = target.series_id
           and e.start_time > target.start_time);
  if target.series_id is not null then
    update public.event_series s
       set template = case when jsonb_array_length(pattern) = 0 then s.template - 'days'
                           else s.template || jsonb_build_object('days', pattern) end,
           duration = case when jsonb_array_length(pattern) = 0 then s.duration
                           else (select e.end_time at time zone 'America/Los_Angeles'
                                      - e.start_time at time zone 'America/Los_Angeles'
                                   from public.events e where e.id = target.id) end,
           updated_at = now()
     where s.id = target.series_id;
  end if;
end;
$$;

revoke all on function public.set_event_days(uuid, jsonb) from public, anon;
grant execute on function public.set_event_days(uuid, jsonb) to authenticated;

-- ------------------------------------------------- the dates still to come
CREATE OR REPLACE FUNCTION public.extend_event_series(series uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  s public.event_series%rowtype;
  zone constant text := 'America/Los_Angeles';
  horizon timestamptz := now() + interval '92 days';
  k integer;
  starts timestamptz;
  made_now integer := 0;
  finished boolean := false;
  guard integer := 0;
  new_id uuid;
begin
  select * into s from public.event_series e where e.id = series for update;
  if not found or s.feed_id is not null or s.stopped then
    return 0;
  end if;

  k := s.next_index;
  loop
    guard := guard + 1;
    exit when guard > 500;

    if s.ends_after is not null and s.made + made_now >= s.ends_after then
      finished := true;
      exit;
    end if;

    starts := public.event_series_step(s.repeat_unit, s.repeat_every, s.first_start, k);
    if starts is null then
      k := k + 1;
      continue;
    end if;
    if s.ends_on is not null and (starts at time zone zone)::date > s.ends_on then
      finished := true;
      exit;
    end if;
    exit when starts > horizon;

    insert into public.events (
      title, description, description_html, start_time, end_time, location, city,
      url, registration_url, organization_id, host_name, event_format, added_by, series_id,
      photo_path, photo_alt, more_photos, access_details, all_day
    )
    values (
      s.template ->> 'title',
      coalesce(s.template ->> 'description', ''),
      '',
      starts,
      -- On the wall clock, so a weekend across a clock change still ends at 5 pm.
      case when s.duration is null then null
           else ((starts at time zone zone) + s.duration) at time zone zone end,
      coalesce(s.template ->> 'location', ''),
      s.template ->> 'city',
      s.template ->> 'url',
      s.template ->> 'registration_url',
      (s.template ->> 'organization_id')::uuid,
      s.template ->> 'host_name',
      s.template ->> 'event_format',
      s.added_by,
      s.id,
      s.template ->> 'photo_path',
      s.template ->> 'photo_alt',
      coalesce(s.template -> 'more_photos', '[]'::jsonb),
      s.template ->> 'access_details',
      coalesce((s.template ->> 'all_day')::boolean, false)
    )
    returning id into new_id;
    -- Each day its own hours, as the series' first had (20261128220000).
    if jsonb_typeof(s.template -> 'days') = 'array' then
      perform private.give_event_days(new_id, s.template -> 'days');
    end if;
    made_now := made_now + 1;
    k := k + 1;
  end loop;

  update public.event_series e
     set next_index = k,
         made = s.made + made_now,
         stopped = finished,
         updated_at = now()
   where e.id = s.id;

  return made_now;
end;
$function$;
