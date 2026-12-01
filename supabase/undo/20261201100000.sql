-- Undoes 20261201100000: no experiments.
begin;
drop function if exists public.admin_experiment_plan(text, text);
drop function if exists public.admin_experiment_end(uuid, text);
drop function if exists public.admin_experiment_start(text, text, text, text, integer);
drop function if exists public.admin_experiments();
drop function if exists public.experiment_reached(text, uuid, timestamptz);
drop function if exists public.experiment_active(uuid, timestamptz, timestamptz, boolean);
drop function if exists public.experiment_window(text);
drop function if exists public.experiment_activity();
drop function if exists public.my_variant(text);
drop table if exists public.experiment_exposures;
drop table if exists public.experiments;
commit;
