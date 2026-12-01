-- Undoes 20261201120000: no lifecycle, no groups.
begin;
drop function if exists public.admin_cohort_delete(uuid);
drop function if exists public.admin_cohort_save(text, text, uuid, date, date);
drop function if exists public.admin_cohort_choices();
drop function if exists public.admin_cohorts_compare();
drop function if exists public.cohort_numbers(uuid);
drop function if exists public.cohort_members(uuid);
drop table if exists public.admin_cohorts;
drop function if exists public.admin_club_lifecycle();
commit;
