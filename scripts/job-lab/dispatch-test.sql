-- Same fixture and clocks as accept.py. Count the HTTP boundary without sending.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() <> 'mixa' or to_regclass('lab.mem') is null or current_setting('listen_addresses') <> ''
     or current_setting('cron.launch_active_jobs') <> 'off' then raise exception 'Offline only'; end if;
end $$;
create temp table requests (kind text);
create or replace function net.http_post(url text, body jsonb default '{}'::jsonb,
    params jsonb default '{}'::jsonb, headers jsonb default '{"Content-Type":"application/json"}'::jsonb,
    timeout_milliseconds integer default 5000) returns bigint language plpgsql as $$
begin
  insert into pg_temp.requests values (body->>'event');
  return 1;
end $$;
grant insert on requests to postgres;
set local role postgres;
do $$
declare t text; started timestamptz; ms numeric;
begin
  foreach t in array array['2026-12-19 17:00Z','2026-07-13 16:00Z','2026-12-19 08:05Z','2026-12-19 22:00Z'] loop
    perform set_config('lab.job_clock', t, true);
    for i in 1..5 loop
      started := clock_timestamp();
      perform public.notification_emails_send();
      ms := extract(epoch from clock_timestamp()-started)*1000;
      raise notice 'clock %, n %, ms %',t,i,ms;
    end loop;
  end loop;
end $$;
reset role;
select kind,count(*) from requests group by kind;
rollback;
