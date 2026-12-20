-- Run as postgres on the offline candidate with virtual.sql installed.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() <> 'mixa' or to_regclass('lab.mem') is null
     or current_setting('listen_addresses') <> '' or current_setting('cron.launch_active_jobs') <> 'off' then
    raise exception 'Disposable offline replay only';
  end if;
end $$;
create temp table calls (kind text);
create or replace function public.push_event_reminders() returns void language sql as
  $$insert into pg_temp.calls values ('event')$$;
create or replace function public.push_important_reminders() returns void language sql as
  $$insert into pg_temp.calls values ('important')$$;
create or replace function public.waiting_emails_send() returns void language sql as
  $$insert into pg_temp.calls values ('waiting')$$;
do $$
declare r record; cmd text;
begin
  select command into strict cmd from cron.job where jobname='push-event-reminders' and active;
  for r in select * from (values
    ('2026-12-19 04:00Z','important'), ('2026-12-19 03:24:59Z','waiting'),
    ('2026-07-13 15:49:59Z','important'), ('2026-07-13 15:20Z','waiting'),
    ('2026-12-19 15:20Z',null), ('2026-07-13 04:00Z',null)
  ) slots(t,extra) loop
    delete from calls;
    perform set_config('lab.job_clock',r.t,true);
    execute cmd;
    if (select array_agg(kind order by kind) from calls) is distinct from
        array_remove(array['event',r.extra],null) then raise exception 'Wrong dispatch at %', r.t; end if;
  end loop;
  perform cron.alter_job((select jobid from cron.job where jobname='waiting-emails'),active=>false);
  perform set_config('lab.job_clock','2026-07-13 15:20Z',true);
  delete from calls;
  execute cmd;
  if (select array_agg(kind) from calls) is distinct from array['event'] then
    raise exception 'Paused job ran';
  end if;
end $$;
rollback;
