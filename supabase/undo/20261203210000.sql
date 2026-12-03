-- Undo 20261203210000: Wheelie points are counted every five minutes again, and opening
-- History counts nothing.
do $$ begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'refresh-wheelies';
  perform cron.schedule('refresh-wheelies', '*/5 * * * *', 'select private.refresh_wheelies()');
end; $$;
drop function if exists public.wheelies_catch_up();
drop table if exists private.wheelies_counted;
