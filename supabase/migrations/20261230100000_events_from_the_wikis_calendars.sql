-- ============================================================================
-- The calendars on the public wiki's organization pages, in Events too
-- ============================================================================
-- The wiki reads the calendars of organizations on their own websites
-- (wiki/events/). The nightly import now reads the American ones as well, 60
-- days ahead, with the wiki's lists of calendars and of titles somebody has
-- read (jobs/event-ingest/scrapers/wiki-calendars.js). Each event is
-- attributed to its organization where the club has it by that name; the feed
-- itself belongs to none.
--
-- Goes after 20261230020000 (checked events), which writes the same list of feed
-- types: this one has every type of both.
--
-- Undo: supabase/undo/20261230100000.sql.
-- ============================================================================

alter table public.data_feeds drop constraint if exists data_feeds_feed_type_check;
alter table public.data_feeds add constraint data_feeds_feed_type_check check (feed_type in (
  'norcalsci-events', 'adaptiverechub-events', 'naturetrack-trax',
  'tribe-events', 'ics-events', 'usta-wheelchair', 'usahockey-sled',
  'uspsa-events', 'reeve-support-groups',
  'triumph-events', 'squarespace-events', 'activenet-events', 'unrecables-trips',
  'mycalendar-events', 'paracliffhangers-meetups', 'borp-calendar', 'camps', 'wiki-calendars'
));

insert into public.data_feeds (name, feed_url, feed_type, organization_id, is_active)
values ('Calendars on the wiki', 'wiki/events/feeds.json', 'wiki-calendars', null, true)
on conflict (feed_url) do nothing;
