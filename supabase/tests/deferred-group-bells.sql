-- Isolated local project only. The worker and its undo run in this transaction.
\set ON_ERROR_STOP on
begin;
create function pg_temp.r(i int) returns uuid language sql immutable as
$$ select md5('repeat-bells-test-'||i)::uuid $$;
insert into auth.users(id,instance_id,aud,role,email,email_confirmed_at,phone) values
 (pg_temp.r(12),'00000000-0000-0000-0000-000000000000','authenticated','authenticated','repeat@probe.example',now(),null),
 (pg_temp.r(13),'00000000-0000-0000-0000-000000000000','authenticated','authenticated',null,null,'15555550115');
insert into public.members(id,type,status,display_name,phone,birth_date,level_range,state)
select pg_temp.r(i),'peer','active','Robot '||i,(19996000000+i)::text,'1980-01-01','T1–T6','CA'
from generate_series(1,102) i;
insert into public.sms_consents(member_id,phone,consent_text)
values(pg_temp.r(13),'+15555550115',repeat('Yes, text me. ',5));
insert into public.chat_threads(id,kind,name) values(pg_temp.r(0),'group','Repeat fixture');
insert into public.chat_thread_members(thread_id,member_id)
select pg_temp.r(0),pg_temp.r(i) from generate_series(1,102) i;
insert into public.push_subscriptions(endpoint,member_id,p256dh,auth)
values ('https://web.push.apple.com/test-repeat-bells',pg_temp.r(9),repeat('A',87),repeat('B',22));
update private.chat_delivery_config set defer_repeats=true,token_window='70 minutes';
create function pg_temp.send_bell(i int, sender int default 1) returns void language sql as $$
 insert into public.chat_messages(id,author_id,thread_id,body)
 values(pg_temp.r(i),pg_temp.r(sender),pg_temp.r(0),'Test')
$$;
create function pg_temp.check_bell(i int, expected int, msg int) returns void language plpgsql as $$
begin
 if not exists (select from public.notifications where thread_id=pg_temp.r(0)
    and member_id=pg_temp.r(i) and count=expected and message_id=pg_temp.r(msg)) then
   raise exception 'Wrong bell for %, expected count % message %',i,expected,msg;
 end if;
end$$;
do $$
declare role_name text;
begin
 foreach role_name in array array['anon','authenticated','service_role'] loop
   if has_table_privilege(role_name,'private.bells_with_repeats','select')
      or has_table_privilege(role_name,'private.group_bell_jobs','select,insert,update,delete')
      or has_function_privilege(role_name,'private.drain_group_bells()','execute')
      or has_function_privilege(role_name,'private.queue_repeat_bells(uuid)','execute') then
     raise exception 'Job access for %',role_name;
   end if;
 end loop;
end$$;
select pg_temp.send_bell(201);
select pg_temp.check_bell(3,1,201);
update public.notifications set seen_at=clock_timestamp() where member_id=pg_temp.r(8);
select pg_temp.send_bell(202);
select pg_temp.check_bell(8,2,202);
select pg_temp.send_bell(203,2);
select pg_temp.check_bell(3,1,201);
select pg_temp.check_bell(9,3,203);
select set_config('request.jwt.claim.sub',pg_temp.r(3)::text,true);
set local role authenticated;
create temp table before_worker as select * from public.my_notifications();
reset role;
select set_config('request.jwt.claim.sub','',true);
do $$begin
 if (select count(*) from before_worker)<>1 or not exists(
   select from before_worker where kind='group' and count=3 and actor_id=pg_temp.r(2)
     and url like '%'||pg_temp.r(203)::text)
 then raise exception 'stale or wrong bell before worker';end if;
end$$;
do $$begin
 if (select count(*) from private.group_bell_jobs)<>2
    or not exists (select from cron.job where jobname='drain-group-bells' and active)
 then raise exception 'worker not armed';end if;
end$$;
-- One bad message cannot strand the rest or cause a double count.
savepoint poison;
create function pg_temp.break_one() returns trigger language plpgsql as $$
begin
  if new.member_id=pg_temp.r(3) and (new.message_id=pg_temp.r(202) or new.count=3) then raise exception 'test fault'; end if;
  return new;
end$$;
create trigger test_fault before update on public.notifications for each row execute function pg_temp.break_one();
do $$begin
  if private.drain_group_bells()<>-3 then raise exception 'batch should retry'; end if;
  if private.drain_group_bells()<>-3 then raise exception 'bad message should retry'; end if;
  if private.drain_group_bells()<>1 then raise exception 'healthy message stalled'; end if;
end$$;
drop trigger test_fault on public.notifications;
update private.group_bell_jobs set retry_at=null;
select private.drain_group_bells();
select pg_temp.check_bell(3,3,203);
rollback to poison;
savepoint paused;
update private.group_bell_jobs set queued_at=now()-interval '1 minute';
select cron.alter_job(jobid,active:=false) from cron.job where jobname='drain-group-bells';
select pg_temp.send_bell(208);
do $$begin
 if not exists(select from cron.job where jobname='drain-group-bells' and active)
    or exists(select from private.group_bell_jobs where message_id=pg_temp.r(208))
 then raise exception 'stalled queue was not restarted safely';end if;
end$$;
rollback to paused;
-- The first recipient reads, a second sees the bell, another blocks the
-- latest sender, and a synchronous newer message overtakes the queue.
update public.notifications set read_at=clock_timestamp(),seen_at=clock_timestamp() where member_id=pg_temp.r(4);
update public.notifications set seen_at=clock_timestamp() where member_id=pg_temp.r(5);
insert into public.member_blocks(blocker_id,blocked_id) values(pg_temp.r(6),pg_temp.r(2));
delete from public.chat_thread_members where member_id=pg_temp.r(7);
update public.members set status='suspended' where id=pg_temp.r(11);
update public.notifications set pushed_at=now()-interval '3 minutes' where member_id=pg_temp.r(10);
select pg_temp.send_bell(204);
select pg_temp.check_bell(10,2,204);
select pg_temp.check_bell(4,1,204);
-- Generate reminders on a simulated clock with the last repeats pending.
-- Only read the test functions' return values. No email or SMS is sent.
do $$
declare
 secret text;
 at14 timestamptz := ((now() at time zone 'America/Los_Angeles')::date+1+interval '14 hours') at time zone 'America/Los_Angeles';
begin
 select decrypted_secret into secret from vault.decrypted_secrets where name='push_notify_secret';
 if secret is null then
   secret := gen_random_uuid()::text;
   perform vault.create_secret(secret,'push_notify_secret');
 end if;
 if not exists(select from public.notification_emails(secret,jsonb_build_object('at',at14)) e
   where e.email='repeat@probe.example' and e.items->0->>'count'='4')
 then raise exception 'wrong pending email';end if;
 if not exists(select from public.notification_texts(secret,jsonb_build_object('at',at14)) t
   where t.phone='+15555550115' and t.items->0->>'count'='4')
 then raise exception 'wrong pending text';end if;
end$$;
savepoint before_drain;
select private.drain_group_bells();
rollback to before_drain;
select pg_temp.check_bell(3,1,201);
select private.drain_group_bells();
select private.drain_group_bells();
do $$begin
 if (select count(*) from private.notification_emailed e join public.notifications n on n.id=e.notification_id
      where n.member_id in (pg_temp.r(12),pg_temp.r(13)) and e.through=n.created_at)<>2
 then raise exception 'draining the same messages could trigger another reminder';end if;
end$$;
select pg_temp.check_bell(3,4,204);
select pg_temp.check_bell(4,3,203);
select pg_temp.check_bell(6,3,204);
select pg_temp.check_bell(10,4,204);
select pg_temp.check_bell(4,1,204);
do $$begin
 if exists (select from private.group_bell_jobs)
    or exists (select from cron.job where jobname='drain-group-bells' and active)
    or exists (select from public.notifications where member_id in (pg_temp.r(7),pg_temp.r(11)) and count>1)
    or exists (select from public.notifications where member_id=pg_temp.r(4) and message_id=pg_temp.r(201) and read_at is null)
    or exists (select from public.notifications where member_id=pg_temp.r(3) and pushed_message is distinct from pg_temp.r(201))
 then raise exception 'stale work or changed push state'; end if;
end$$;
-- Force an enqueue failure. Both halves must roll back before sync retry.
alter table private.group_bell_jobs add constraint simulated_failure check(false) not valid;
select pg_temp.send_bell(205);
select pg_temp.check_bell(3,5,205);
select pg_temp.check_bell(9,5,205);
alter table private.group_bell_jobs drop constraint simulated_failure;
select pg_temp.send_bell(206);
update public.notifications set seen_at=clock_timestamp() where member_id=pg_temp.r(5);
\i supabase/undo/20261218212000.sql
select pg_temp.check_bell(3,6,206);
do $$begin
 if exists(select from public.notifications where member_id=pg_temp.r(5) and seen_at is null)
    or exists(select from cron.job where jobname='drain-group-bells')
 then raise exception 'undo lost seen status or left worker'; end if;
end$$;
select pg_temp.send_bell(207);
select pg_temp.check_bell(3,7,207);
rollback;
