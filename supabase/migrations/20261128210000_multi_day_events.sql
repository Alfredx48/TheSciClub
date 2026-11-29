-- ============================================================================
-- Multi-day events, by hand and repeating
-- ============================================================================
-- The owner, 2026-11-28: the event form makes an event that ends on a later
-- day, or runs all day over several days (a camp, a retreat, a conference),
-- as the organizations' own calendars already brought in. And such an event
-- may repeat, a weekend camp on the first Friday of each month:
--
--   * Its length is the wall clock's (private.wall_length), and each date's
--     end is its start plus that length on the wall clock, so a weekend that
--     crosses a clock change still ends at 5 pm, not 4 or 6. Series made
--     before keep their length; only where it is added changes.
--   * An event as long as the time between its dates would overlap the next,
--     so it cannot repeat that often (private.repeat_overlaps; a month is
--     taken as 28 days, its shortest gap). The form says so first.
--   * All day is kept in a series' template and given to each date, and
--     set_event_all_day sets it on a hand-added event, this date and the
--     later ones of its series.
--
-- save_event_series (16 arguments), make_event_repeat and extend_event_series
-- are 20261106020000's and 20261120120000's with these changes only.
--
-- Undo: supabase/undo/20261128210000.sql.
-- Probe: supabase/tests/multi-day-events.sql.
-- ============================================================================

-- How long it lasts on the wall clock in the club's zone.
create function private.wall_length(p_start timestamptz, p_end timestamptz)
returns interval
language sql
stable
set search_path = ''
as $$
  select (p_end at time zone 'America/Los_Angeles') - (p_start at time zone 'America/Los_Angeles');
$$;

-- Whether dates that long, repeating this often, would run into each other.
create function private.repeat_overlaps(p_unit text, p_every integer, p_length interval)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_length is not null and p_every is not null and p_length >= case p_unit
    when 'day' then make_interval(days => p_every)
    when 'week' then make_interval(days => 7 * p_every)
    else make_interval(days => 28 * p_every)
  end;
$$;

revoke all on function private.wall_length(timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function private.repeat_overlaps(text, integer, interval) from public, anon, authenticated;

-- ------------------------------------------------------------- the series
CREATE OR REPLACE FUNCTION public.save_event_series(organization uuid, host text, title text, description text, starts timestamp with time zone, ends timestamp with time zone, format text, place text, city text, link text, registration text, repeat_unit text, repeat_every integer, ends_on date, ends_after integer, state text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  first_id uuid;
  opener public.events%rowtype;
  new_series uuid;
  zone constant text := 'America/Los_Angeles';
begin
  if repeat_unit is null or repeat_unit not in ('day', 'week', 'month') then
    raise exception 'Say how often it repeats.' using errcode = '22023';
  end if;
  if repeat_every is null or repeat_every < 1 or repeat_every > 30 then
    raise exception 'It can repeat every 1 to 30 days, weeks or months.' using errcode = '22023';
  end if;
  if ends is not null and private.repeat_overlaps(repeat_unit, repeat_every, private.wall_length(starts, ends)) then
    raise exception 'It lasts as long as the time between its dates, so they would overlap. Choose a longer gap.'
      using errcode = '22023';
  end if;
  if ends_on is not null and ends_after is not null then
    raise exception 'Say when it ends one way, not both.' using errcode = '22023';
  end if;
  if ends_after is not null and (ends_after < 2 or ends_after > 100) then
    raise exception 'It can repeat 2 to 100 times.' using errcode = '22023';
  end if;
  if ends_on is not null and starts is not null and ends_on <= (starts at time zone zone)::date then
    raise exception 'It has to end after the first date.' using errcode = '22023';
  end if;

  first_id := public.save_event(
    null, organization, host, title, description, starts, ends, format, place, city, link,
    registration, save_event_series.state
  );
  select * into opener from public.events e where e.id = first_id;

  insert into public.event_series (
    feed_id, series_key, title, repeat_unit, repeat_every, ends_on, ends_after,
    first_start, duration, next_index, made, template, added_by
  )
  values (
    null,
    'hand:' || first_id::text,
    opener.title,
    repeat_unit,
    repeat_every,
    ends_on,
    ends_after,
    opener.start_time,
    case when opener.end_time is null then null else private.wall_length(opener.start_time, opener.end_time) end,
    1,
    1,
    jsonb_build_object(
      'title', opener.title,
      'description', opener.description,
      'location', opener.location,
      'city', opener.city,
      'url', opener.url,
      'registration_url', opener.registration_url,
      'organization_id', opener.organization_id,
      'host_name', opener.host_name,
      'event_format', opener.event_format,
      'all_day', opener.all_day
    ),
    opener.added_by
  )
  returning id into new_series;

  update public.events e set series_id = new_series where e.id = first_id;
  perform public.extend_event_series(new_series);

  return first_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.make_event_repeat(event uuid, repeat_unit text, repeat_every integer, ends_on date DEFAULT NULL::date, ends_after integer DEFAULT NULL::integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  opener public.events%rowtype;
  new_series uuid;
  zone constant text := 'America/Los_Angeles';
begin
  if auth.uid() is null then
    raise exception 'You are not signed in.' using errcode = '42501';
  end if;
  select * into opener from public.events e where e.id = event for update;
  if not found then
    raise exception 'That event is not on the calendar any more.' using errcode = 'P0002';
  end if;
  if not public.may_change_event(event) then
    raise exception 'You cannot change this event.' using errcode = '42501';
  end if;
  if opener.feed_id is not null then
    raise exception 'An event from an organization''s calendar repeats as that calendar says.'
      using errcode = '22023';
  end if;
  if opener.series_id is not null then
    raise exception 'This event already repeats.' using errcode = '22023';
  end if;
  if opener.start_time <= now() then
    raise exception 'Only an event that has not started yet can be made to repeat.'
      using errcode = '22023';
  end if;
  if repeat_unit is null or repeat_unit not in ('day', 'week', 'month') then
    raise exception 'Say how often it repeats.' using errcode = '22023';
  end if;
  if repeat_every is null or repeat_every < 1 or repeat_every > 30 then
    raise exception 'It can repeat every 1 to 30 days, weeks or months.' using errcode = '22023';
  end if;
  if opener.end_time is not null and private.repeat_overlaps(
       make_event_repeat.repeat_unit, make_event_repeat.repeat_every,
       private.wall_length(opener.start_time, opener.end_time)) then
    raise exception 'It lasts as long as the time between its dates, so they would overlap. Choose a longer gap.'
      using errcode = '22023';
  end if;
  if ends_on is not null and ends_after is not null then
    raise exception 'Say when it ends one way, not both.' using errcode = '22023';
  end if;
  if ends_after is not null and (ends_after < 2 or ends_after > 100) then
    raise exception 'It can repeat 2 to 100 times.' using errcode = '22023';
  end if;
  if ends_on is not null and ends_on <= (opener.start_time at time zone zone)::date then
    raise exception 'It has to end after the first date.' using errcode = '22023';
  end if;

  insert into public.event_series (
    feed_id, series_key, title, repeat_unit, repeat_every, ends_on, ends_after,
    first_start, duration, next_index, made, template, added_by
  )
  values (
    null,
    'hand:' || opener.id::text,
    opener.title,
    make_event_repeat.repeat_unit,
    make_event_repeat.repeat_every,
    make_event_repeat.ends_on,
    make_event_repeat.ends_after,
    opener.start_time,
    case when opener.end_time is null then null else private.wall_length(opener.start_time, opener.end_time) end,
    1,
    1,
    jsonb_build_object(
      'title', opener.title,
      'description', opener.description,
      'location', opener.location,
      'city', opener.city,
      'url', opener.url,
      'registration_url', opener.registration_url,
      'organization_id', opener.organization_id,
      'host_name', opener.host_name,
      'event_format', opener.event_format,
      'photo_path', opener.photo_path,
      'photo_alt', opener.photo_alt,
      'more_photos', opener.more_photos,
      'meeting_url', opener.meeting_url,
      'access_details', opener.access_details,
      'all_day', opener.all_day
    ),
    coalesce(opener.added_by, auth.uid())
  )
  returning id into new_series;

  update public.events e set series_id = new_series, updated_at = now() where e.id = opener.id;
  return public.extend_event_series(new_series);
end;
$function$;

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
    );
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

-- ----------------------------------------------------------------- all day
-- A hand-added event all day, or not: this date and, in a series, every later
-- one, and the dates still to be made. Its times are the form's to send:
-- midnight to the last day's 23:59, as an imported all-day event's.
create function public.set_event_all_day(event uuid, all_day boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.events%rowtype;
begin
  select * into target from public.events e where e.id = set_event_all_day.event;
  if not found then
    raise exception 'That event is not on the calendar any more.' using errcode = 'P0002';
  end if;
  if not public.may_change_event(set_event_all_day.event) then
    raise exception 'You cannot change this event.' using errcode = '42501';
  end if;
  if target.feed_id is not null then
    raise exception 'An event from an organization''s calendar is all day as that calendar says.'
      using errcode = '22023';
  end if;
  update public.events e
     set all_day = coalesce(set_event_all_day.all_day, false), updated_at = now()
   where e.id = target.id
      or (target.series_id is not null and e.series_id = target.series_id
          and e.start_time >= target.start_time);
  if target.series_id is not null then
    update public.event_series s
       set template = s.template || jsonb_build_object('all_day', coalesce(set_event_all_day.all_day, false)),
           updated_at = now()
     where s.id = target.series_id;
  end if;
end;
$$;

revoke all on function public.set_event_all_day(uuid, boolean) from public, anon;
grant execute on function public.set_event_all_day(uuid, boolean) to authenticated;
