-- Undo 20261203200000: the four rules as 20261201160000 left them, and no
-- visible_events, and events_to_ask's where as it was. The app before it
-- reads events and events_to_ask.
drop policy "members read the tags of events they can see" on public.event_tags;
create policy "members read the tags of events they can see" on public.event_tags
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.id = event_tags.event_id)
    or exists (select 1 from public.events_to_ask a where a.id = event_tags.event_id)));

drop policy "members read the days of the events they can see" on public.event_days;
create policy "members read the days of the events they can see" on public.event_days
  for select to authenticated
  using (
    exists (select 1 from public.events e where e.id = event_days.event_id)
    or exists (select 1 from public.events_to_ask a where a.id = event_days.event_id));

drop policy "members read the co-hosts of events they can see" on public.event_cohosts;
create policy "members read the co-hosts of events they can see" on public.event_cohosts
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.id = event_cohosts.event_id)
    or exists (select 1 from public.events_to_ask a where a.id = event_cohosts.event_id)));

drop policy "members read the series of events they can see" on public.event_series;
create policy "members read the series of events they can see" on public.event_series
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.series_id = event_series.id)
    or exists (select 1 from public.events_to_ask a where a.series_id = event_series.id)));

drop function private.can_browse_series(uuid);
drop function public.visible_events();

create or replace view public.events_to_ask with (security_barrier = true) as
select e.id, e.short_link, e.title, e.description, e.description_html, e.detail_summary,
       e.start_time, e.end_time, e.location, e.city,
       null::text as url,
       null::text as registration_url,
       e.event_format, e.organization_id, e.host_name, e.feed_id, e.series_id,
       e.photo_path, e.photo_alt, e.more_photos, e.timezone, e.all_day, e.state,
       e.audience,
       null::jsonb as admin_override,
       null::jsonb as feed_values,
       null::text as meeting_url,
       e.postal_code, e.cancelled_at, e.open_to_asks,
       case when e.event_format = 'in_person' then e.access_details end as access_details,
       e.location_precision, e.created_at, e.updated_at
  from public.events e
 where e.open_to_asks
   and e.audience in ('people', 'groups')
   and (select public.is_member())
   and public.can_browse_event(e.id)
   and not public.can_see_event(e.id);
