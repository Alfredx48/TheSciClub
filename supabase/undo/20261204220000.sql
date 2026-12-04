-- Undo 20261204220000: resolving a change's comments. The admin site's Discussion then shows
-- every comment as open, with no Resolve button.
drop function if exists public.admin_resolve_change(text, boolean);
drop function if exists public.admin_change_log_resolved();
drop table if exists public.change_log_resolved;
