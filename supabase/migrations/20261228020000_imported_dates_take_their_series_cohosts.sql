-- ============================================================================
-- An imported date takes its series' co-hosts
-- ============================================================================
-- A date added to a series starts with the co-hosts of the date before it
-- (20261105170000), but only when it is inserted with its series. The nightly
-- import adds a date first and puts it in its series after, so an imported
-- weekly meeting lost its co-hosts on every new date. The same now happens
-- when a date is first put in a series.
--
-- Undo: supabase/undo/20261228020000.sql.
-- ============================================================================

drop trigger if exists events_put_in_a_series_take_its_cohosts on public.events;
create trigger events_put_in_a_series_take_its_cohosts
  after update of series_id on public.events
  for each row
  when (old.series_id is null and new.series_id is not null)
  execute function private.event_takes_its_series_cohosts();
