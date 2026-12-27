-- Undo 20261227210000_an_event_is_saved_with_who_can_see_it.sql. Release an app
-- from before it first: the one that came with it saves events through these.

set local lock_timeout = '2s';

drop trigger imported_events_take_their_series_audience on public.events;
drop trigger events_series_keeps_its_audience on public.events;
drop function private.series_keeps_its_audience();

CREATE OR REPLACE FUNCTION private.event_takes_its_series_audience()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  before_it uuid;
begin
  if new.series_id is null then
    return new;
  end if;
  select e.id into before_it from public.events e
   where e.series_id = new.series_id and e.id <> new.id
   order by e.start_time desc limit 1;
  if before_it is null then
    return new;
  end if;
  update public.events set audience = (select audience from public.events where id = before_it)
   where id = new.id;
  insert into public.event_audience_groups (event_id, thread_id)
  select new.id, g.thread_id from public.event_audience_groups g where g.event_id = before_it
  on conflict do nothing;
  insert into public.event_audience_organizations (event_id, organization_id)
  select new.id, a.organization_id from public.event_audience_organizations a
   where a.event_id = before_it
  on conflict do nothing;
  insert into public.event_invitees (event_id, member_id, invited_by)
  select new.id, i.member_id, i.invited_by from public.event_invitees i
   where i.event_id = before_it
  on conflict do nothing;
  return new;
end;
$function$;

drop table private.series_audiences;

drop function public.save_event(
  uuid, uuid, text, text, text, timestamptz, timestamptz, text, text, text, text, text, text,
  text, uuid[], uuid[], uuid[], text
);
drop function public.save_event_series(
  uuid, text, text, text, timestamptz, timestamptz, text, text, text, text, text, text,
  integer, date, integer, text, text, uuid[], uuid[], uuid[], text
);
