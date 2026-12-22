-- Undoes 20261222120000_multi_day_camps.sql: the camps' events, their feed and the tag.
delete from public.events e using public.data_feeds f where f.id = e.feed_id and f.feed_type = 'camps';
delete from public.data_feeds where feed_type = 'camps';
delete from public.event_tags t using public.tags c where c.id = t.tag_id and c.slug = 'camp';
delete from public.tags where slug = 'camp';

alter table public.data_feeds drop constraint if exists data_feeds_feed_type_check;
alter table public.data_feeds add constraint data_feeds_feed_type_check check (feed_type in (
  'norcalsci-events', 'adaptiverechub-events', 'naturetrack-trax',
  'tribe-events', 'ics-events', 'usta-wheelchair', 'usahockey-sled',
  'uspsa-events', 'reeve-support-groups',
  'triumph-events', 'squarespace-events', 'activenet-events', 'unrecables-trips',
  'mycalendar-events', 'paracliffhangers-meetups'
));
