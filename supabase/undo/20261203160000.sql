-- Undo for 20261203160000_admins_read_request_counts.sql: takes the function
-- away. Safe under a live website: the change log then shows no load figures.

drop function if exists public.admin_request_counts(integer);
