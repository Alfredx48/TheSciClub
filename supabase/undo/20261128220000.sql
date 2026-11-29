-- Undo 20261128220000 (each day its own hours). Puts back 20261128210000's
-- extend_event_series, drops set_event_days, give_event_days and the days:
-- those events run straight through, first start to last end, as they are
-- saved. Series templates keep a days key that nothing reads.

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

drop function public.set_event_days(uuid, jsonb);
drop function private.give_event_days(uuid, jsonb);
drop table public.event_days;
