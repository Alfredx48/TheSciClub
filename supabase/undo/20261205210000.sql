-- Undo for 20261205210000_admin_app_speed.sql: takes the function and its
-- list of sections away. Safe under a live website: App speed then says it
-- could not read the logs.

drop function if exists public.admin_app_speed(text);
drop table if exists private.app_speed_sections;
