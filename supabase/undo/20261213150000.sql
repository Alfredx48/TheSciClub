-- Undo for 20261213150000_the_request_log_copy_starts_where_it_left_off.sql:
-- Restore the previous Edge Function first. The new copier refuses to read
-- logs when this lookup is unavailable.

drop function if exists public.request_logs_copied_through(text);
