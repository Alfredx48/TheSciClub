-- ============================================================================
-- One read for the events a member sees (Wojtek; the owner, 2026-12-03)
-- ============================================================================
-- Since 20261201160000 the app read every list twice, events and then
-- events_to_ask, and the rules for an event's tags, days, co-hosts and series
-- checked both. Almost every read of events_to_ask came back empty.
--
-- 1. visible_events(): the events a member is a guest of, from events with
--    its policy, and the ones they may only ask to join, from events_to_ask
--    without the links. A plain SQL function the planner inlines, so the
--    app's filters (dates, id, organization) still reach the indexes. It
--    returns events_to_ask's columns: adding a column to events does not
--    break it.
--    events_to_ask asks whether the reader is a guest once a row, not twice.
-- 2. The four rules: a public or club event's at once, else can_browse_event
--    (a guest, or may ask); a series, the same of any of its dates. The old
--    rules ran the events policy over every event, public ones included:
--    327 ms for 620 public events on the test project, 2 ms now.
--
-- events and events_to_ask give the same rows as before: older apps keep
-- reading them.
-- Undo: supabase/undo/20261203200000.sql.
-- Probe: supabase/tests/others-can-ask-to-join.sql (section 13).
-- ============================================================================

-- events_to_ask asked can_see_event twice a row (can_browse_event asks it
-- too). The same rule, asked once: open to asks, not a guest, and no block
-- either way with whoever added it (members_blocked, which members cannot
-- call; a view's tables are read as its owner, its functions as the reader).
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
   and not public.can_see_event(e.id)
   and not exists (
     select 1 from public.member_blocks x
      where (x.blocker_id = e.added_by and x.blocked_id = auth.uid())
         or (x.blocker_id = auth.uid() and x.blocked_id = e.added_by)
   );

create function public.visible_events()
returns setof public.events_to_ask
language sql
stable
as $$
  select e.id, e.short_link, e.title, e.description, e.description_html, e.detail_summary,
         e.start_time, e.end_time, e.location, e.city, e.url, e.registration_url,
         e.event_format, e.organization_id, e.host_name, e.feed_id, e.series_id,
         e.photo_path, e.photo_alt, e.more_photos, e.timezone, e.all_day, e.state,
         e.audience, e.admin_override, e.feed_values, e.meeting_url,
         e.postal_code, e.cancelled_at, e.open_to_asks, e.access_details,
         e.location_precision, e.created_at, e.updated_at
    from public.events e
  union all
  select a.* from public.events_to_ask a
$$;

comment on function public.visible_events() is
  'Every event the reader sees, in one read: events (a guest''s, every link) and events_to_ask (may only ask, no links). See 20261203200000.';

revoke all on function public.visible_events() from public, anon;
grant execute on function public.visible_events() to authenticated;

-- Any date of the series the reader may browse. Definer: events' policy would
-- hide the dates they may only ask to join.
create function private.can_browse_series(series uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select public.is_member() and exists (
    select 1 from public.events e
     where e.series_id = series
       and (e.audience in ('public', 'club') or public.can_browse_event(e.id))
  );
$$;

revoke all on function private.can_browse_series(uuid) from public, anon;
grant execute on function private.can_browse_series(uuid) to authenticated;

drop policy "members read the tags of events they can see" on public.event_tags;
create policy "members read the tags of events they can see" on public.event_tags
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.id = event_tags.event_id and e.audience in ('public', 'club'))
    or public.can_browse_event(event_tags.event_id)));

drop policy "members read the days of the events they can see" on public.event_days;
create policy "members read the days of the events they can see" on public.event_days
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.id = event_days.event_id and e.audience in ('public', 'club'))
    or public.can_browse_event(event_days.event_id)));

drop policy "members read the co-hosts of events they can see" on public.event_cohosts;
create policy "members read the co-hosts of events they can see" on public.event_cohosts
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.id = event_cohosts.event_id and e.audience in ('public', 'club'))
    or public.can_browse_event(event_cohosts.event_id)));

drop policy "members read the series of events they can see" on public.event_series;
create policy "members read the series of events they can see" on public.event_series
  for select to authenticated
  using ((select public.is_member()) and (
    exists (select 1 from public.events e where e.series_id = event_series.id and e.audience in ('public', 'club'))
    or private.can_browse_series(event_series.id)));
