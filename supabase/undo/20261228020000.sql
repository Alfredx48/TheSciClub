-- Undoes 20261228020000_imported_dates_take_their_series_cohosts.sql.
drop trigger if exists events_put_in_a_series_take_its_cohosts on public.events;
