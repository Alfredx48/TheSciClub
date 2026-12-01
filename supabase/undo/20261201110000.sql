-- Undoes 20261201110000: no rollouts.
begin;
drop function if exists public.admin_flag_set(text, text, integer);
drop function if exists public.admin_flags();
drop function if exists public.my_flags();
drop table if exists public.feature_flags;
commit;
