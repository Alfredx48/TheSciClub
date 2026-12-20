-- Pipe through psql on the disposable baseline (from repository root).
\set ON_ERROR_STOP on
begin;
do $$ begin
  if current_database() <> 'mixa' or to_regclass('lab.mem') is null
     or current_setting('listen_addresses') <> '' or current_setting('cron.launch_active_jobs') <> 'off' then
    raise exception 'Disposable offline replay only';
  end if;
end $$;
-- A mix of ZIP overrides, state mismatches, city fallbacks and no location.
insert into public.zip_places(zip,state,latitude,longitude) values ('79901','TX',31.76,-106.48);
insert into public.city_places(city_key,state,latitude,longitude) values ('sample','TX',30,-97);
update public.members m set
  city = 'Sample', state = (array['TX','TX','AZ','NY','HI','FL'])[1 + l.n%6],
  zip = case when l.n%2=0 then '79901' end
from lab.mem l where l.id=m.id and l.n<=120;
update public.notifications set created_at=now()-interval '1 hour' where member_id in (select id from lab.mem where n<=120);
update auth.users set email_confirmed_at=null where id in (select id from lab.mem where n<=60);
insert into public.sms_consents(member_id,phone,consent_text)
select id, '+1' || (2005550100::bigint+n)::text, repeat('test ',12) from lab.mem where n<=40;
select cron.alter_job(jobid,active=>false) from cron.job where jobname='waiting-emails';
create temp table prior as select jobid,jobname,active,command,schedule from cron.job;
create temp view due as
  select h, channel, d.member_id, d.which, unnest(d.ids) as item
    from generate_series(0,23) h
    cross join lateral (select date_trunc('day',now())+interval '1 day'+h*interval '1 hour' as t) a
    cross join lateral (
      select 'email' as channel, e.* from private.notification_emails_due(t) e
      union all select 'text', s.* from private.notification_texts_due(t) s
    ) d;
create temp table expected as table due;
\i supabase/migrations/20261219010000_batch_notification_timezones.sql
\i supabase/migrations/20261219020000_spread_scheduled_work.sql
create temp table actual as table due;
do $$ begin
  if (select count(distinct channel) from expected) <> 2
     or exists ((table expected except all table actual) union all (table actual except all table expected)) then
    raise exception 'Wrong recipient, clock, channel, count or notification';
  end if;
  if (select count(*) from cron.job where command like '%private.scheduled_turn()%') <> 19
     or exists (select from cron.job j join prior p using(jobid) where j.active <> p.active) then
    raise exception 'Missing guard or changed active flag';
  end if;
  if exists (select from cron.job j join prior p using(jobid)
              where j.jobname in ('notification-emails','link-preview-retry','push-event-reminders',
                                  'event-change-emails','event-notices-auto','watch-the-app')
                and j.schedule is distinct from p.schedule) then
    raise exception 'Delivery or monitoring slot changed';
  end if;
  update private.wheelies_counted set at = now()-interval '6 minutes';
  execute (select command from cron.job where jobname='refresh-wheelies');
  if not exists (select from private.wheelies_counted where at=now()) then raise exception 'No count'; end if;
  update private.wheelies_counted set at = now()-interval '2 minutes';
  execute (select command from cron.job where jobname='refresh-wheelies');
  if exists (select from private.wheelies_counted where at=now()) then raise exception 'Duplicate count'; end if;
end $$;
select channel, count(*) from actual group by channel;
\i supabase/undo/20261219020000.sql
\i supabase/undo/20261219010000.sql
do $$ begin
  if exists (table prior except select jobid,jobname,active,command,schedule from cron.job)
     or exists (table expected except all table due) then raise exception 'Undo mismatch'; end if;
end $$;
rollback;
