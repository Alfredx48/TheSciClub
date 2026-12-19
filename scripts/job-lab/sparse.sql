-- Independent sensitivity check for a smaller, quieter site.
\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() <> 'mixa' or to_regclass('lab.mem') is null
     or current_setting('listen_addresses') <> '' or current_setting('cron.launch_active_jobs') <> 'off' then
    raise exception 'Disposable offline replay only';
  end if;
end $$;
create temp table keep as
select distinct on(member_id) id from public.notifications where read_at is null
order by member_id,created_at desc limit 180;
update public.notifications set read_at=now() where read_at is null and id not in (select id from keep);
update public.notifications set created_at=now()-interval '2 hours' where id in (select id from keep);
analyze public.notifications;
create function pg_temp.cost() returns numeric language plpgsql as $$
declare t timestamptz := clock_timestamp();
begin
  for i in 1..24 loop perform public.notification_emails_send();end loop;
  return round(extract(epoch from clock_timestamp()-t)*1000/24,2);
end $$;
select 'before',pg_temp.cost();
\i supabase/migrations/20261219010000_batch_notification_timezones.sql
select 'after',pg_temp.cost();
rollback;
