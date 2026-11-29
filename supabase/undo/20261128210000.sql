-- Undo 20261128210000 (multi-day events). Puts back 20261106020000's and
-- 20261120120000's series functions, which add a date's length in UTC and
-- take no all day; drops set_event_all_day and the two helpers. Dates already
-- all day stay so; series templates keep an all_day key that nothing reads.

drop function public.set_event_all_day(uuid, boolean);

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
    case when opener.end_time is null then null else opener.end_time - opener.start_time end,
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
      'event_format', opener.event_format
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
    case when opener.end_time is null then null else opener.end_time - opener.start_time end,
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
      'access_details', opener.access_details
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
      photo_path, photo_alt, more_photos, access_details
    )
    values (
      s.template ->> 'title',
      coalesce(s.template ->> 'description', ''),
      '',
      starts,
      case when s.duration is null then null else starts + s.duration end,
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
      s.template ->> 'access_details'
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

drop function private.repeat_overlaps(text, integer, interval);
drop function private.wall_length(timestamptz, timestamptz);
