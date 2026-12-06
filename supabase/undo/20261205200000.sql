-- Undo 20261205200000: app feedback is no longer assigned. Who had which is lost.
drop function if exists public.admin_assign_app_feedback(uuid, uuid);
drop function if exists public.admin_app_feedback_assigned();
drop function if exists public.admin_app_feedback_people();
alter table public.app_feedback_triage
  drop column if exists assigned_to,
  drop column if exists assigned_at,
  drop column if exists assigned_by;
