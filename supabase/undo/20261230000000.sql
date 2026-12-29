-- Undo 20261230000000_a_list_checked_for_missed_events.sql. What the agent found goes with it;
-- the next run after putting it back finds it again.

drop function public.admin_event_list_checks();
drop function public.save_event_list_checks(jsonb);
drop table public.event_list_checks;
