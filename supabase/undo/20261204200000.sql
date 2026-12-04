-- Undo 20261204200000: errors members saw are no longer counted by screen.
drop function if exists public.admin_shown_errors(integer);
