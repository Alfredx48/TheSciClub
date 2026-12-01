-- Undoes 20261201140000: no Monday email. The vault's admin_digest_secret stays.
begin;
select cron.unschedule(jobid) from cron.job where jobname = 'admin-digest';
drop function if exists public.admin_digest_send();
drop function if exists public.admin_digest_due(text);
drop function if exists public.admin_digest_set(boolean);
drop function if exists public.admin_digest_preview();
drop function if exists public.admin_digest_numbers();
drop table if exists public.admin_digest_log;
drop table if exists public.admin_digest_optouts;
commit;
