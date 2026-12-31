-- Undoes 20261230100000_events_from_the_wikis_calendars.sql: its events and their feed.
delete from public.events e using public.data_feeds f where f.id = e.feed_id and f.feed_type = 'wiki-calendars';
delete from public.data_feeds where feed_type = 'wiki-calendars';

alter table public.data_feeds drop constraint if exists data_feeds_feed_type_check;
alter table public.data_feeds add constraint data_feeds_feed_type_check check (feed_type in (
  'norcalsci-events', 'adaptiverechub-events', 'naturetrack-trax',
  'tribe-events', 'ics-events', 'usta-wheelchair', 'usahockey-sled',
  'uspsa-events', 'reeve-support-groups',
  'triumph-events', 'squarespace-events', 'activenet-events', 'unrecables-trips',
  'mycalendar-events', 'paracliffhangers-meetups', 'borp-calendar', 'camps'
));
