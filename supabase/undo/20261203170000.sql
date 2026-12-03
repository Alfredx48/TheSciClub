-- Undo for 20261203170000_change_loads_are_kept.sql: takes the saved figures
-- and their two functions away. Safe under a live website: the change log
-- then shows only what it can measure.

drop function if exists public.admin_keep_change_load(text, text, timestamptz, integer, double precision, integer, jsonb);
drop function if exists public.admin_change_loads();
drop table if exists public.change_loads;
