-- Run separately from measure.sh. Keep the same backlog at 24 different clocks.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() <> 'mixa' or to_regclass('lab.mem') is null
     or current_setting('listen_addresses') <> '' or current_setting('cron.launch_active_jobs') <> 'off' then
    raise exception 'Disposable offline replay only';
  end if;
end $$;
-- Spread pending items over zones. Each member gets a different synthetic ZIP.
insert into public.zip_places(zip,state,latitude,longitude)
select (70000+n)::text,'TX',31,-106 + n*0.005 from lab.mem;
update public.members m set state='TX', zip=(70000+l.n)::text from lab.mem l where l.id=m.id;
update public.notifications set created_at=now()-interval '2 hours' where read_at is null;
analyze public.zip_places;
analyze public.members;
create temp table times (version text,h integer,ms numeric);
create function pg_temp.tick(version text) returns void language plpgsql as $$
declare
  started timestamptz;
  at_time timestamptz;
begin
  for h in 0..23 loop
    at_time := date_trunc('day',now())+interval '1 day'+h*interval '1 hour';
    started := clock_timestamp();
    perform count(*) from private.notification_emails_due(at_time);
    if version='before' or exists(select from public.sms_consents where opted_out_at is null) then
      perform count(*) from private.notification_texts_due(at_time);
    end if;
    insert into times values(version,h,extract(epoch from clock_timestamp()-started)*1000);
  end loop;
end $$;
select pg_temp.tick('before');
\i supabase/migrations/20261219010000_batch_notification_timezones.sql
select pg_temp.tick('after');
select version, count(*), round(avg(ms),2),round(max(ms),2) from times group by 1;
rollback;
