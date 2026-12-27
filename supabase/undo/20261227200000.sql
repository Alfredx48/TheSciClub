-- Undo 20261227200000_the_member_journey_starts_every_hour.sql: nothing starts
-- the journey by the clock, unless its workflow gets its schedule back too.

select cron.unschedule('start-member-journey');
drop function private.start_member_journey();
alter table private.watch_settings drop column journey_target;
