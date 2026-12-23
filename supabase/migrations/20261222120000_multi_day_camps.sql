-- ============================================================================
-- Multi-day camps in Events, with a filter of their own
-- ============================================================================
-- Camps from many organizations, most without a calendar to read, come from
-- one list kept by hand (jobs/event-ingest/camps.json), which the nightly
-- import turns into events. Each is attributed to its organization where the
-- club has it by that name; the feed itself belongs to none.
--
-- The tag "Multi-day camps" goes on those, and on any imported event whose title says
-- camp and that runs past a day (jobs/event-ingest/classify.js). The filter
-- sheet lists it by itself, as it does every tag an event carries.
--
-- Undo: supabase/undo/20261222120000.sql.
-- ============================================================================

alter table public.data_feeds drop constraint if exists data_feeds_feed_type_check;
alter table public.data_feeds add constraint data_feeds_feed_type_check check (feed_type in (
  'norcalsci-events', 'adaptiverechub-events', 'naturetrack-trax',
  'tribe-events', 'ics-events', 'usta-wheelchair', 'usahockey-sled',
  'uspsa-events', 'reeve-support-groups',
  'triumph-events', 'squarespace-events', 'activenet-events', 'unrecables-trips',
  'mycalendar-events', 'paracliffhangers-meetups', 'camps'
));

insert into public.data_feeds (name, feed_url, feed_type, organization_id, is_active)
values ('Multi-day camps', 'jobs/event-ingest/camps.json', 'camps', null, true)
on conflict (feed_url) do nothing;

insert into public.tags (slug, name, parent_id, display_order)
select 'camp', 'Multi-day camps', parent.id, 0
  from public.tags parent
 where parent.slug = 'sport'
on conflict (slug) do nothing;
