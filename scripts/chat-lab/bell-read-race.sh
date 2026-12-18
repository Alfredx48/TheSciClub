#!/usr/bin/env bash
set -euo pipefail
[[ ${DELIVERY_LAB:-} == scidist ]] || exit 1
pl(){ docker exec -i supabase_db_scidist psql -U postgres -XqAt -v ON_ERROR_STOP=1 -f -; }
# Only isolated local clone. Use fixed synthetic thread for two sessions.
pl <<'SQL'
begin;
select 1/count(*) as guard from pg_constraint where conrelid='net.http_request_queue'::regclass and conname='lab_no_outbound' and pg_get_constraintdef(oid) like 'CHECK (false)%' \gset
select 1/(count(*)=0)::int from private.group_bell_jobs;
insert into chat_threads(id,kind,name) values('419db309-b18f-4f91-a073-c859bda92110','group','Concurrency');
insert into chat_thread_members(thread_id,member_id)
select '419db309-b18f-4f91-a073-c859bda92110',m.id from public.members m
where m.status='active' and not exists(select from auth.sessions s where s.user_id=m.id)
order by id limit 110;
insert into chat_messages(thread_id,author_id,body)
select thread_id,member_id,'first' from chat_thread_members where thread_id='419db309-b18f-4f91-a073-c859bda92110' order by member_id limit 1;
insert into chat_messages(thread_id,author_id,body)
select thread_id,member_id,'repeat' from chat_thread_members where thread_id='419db309-b18f-4f91-a073-c859bda92110' order by member_id limit 1;
select 1/(count(*)=1)::int from private.group_bell_jobs;
commit;
SQL
pl <<'SQL' >/dev/null &
begin;
update notifications set read_at=clock_timestamp(),seen_at=clock_timestamp()
where id=(select id from notifications where thread_id='419db309-b18f-4f91-a073-c859bda92110' order by member_id limit 1);
select pg_advisory_xact_lock(672021,3);
select pg_sleep(1.5);
commit;
SQL
reader=$!
pl <<'SQL'
\timing on
do $$
declare deadline timestamptz := clock_timestamp()+interval '3 seconds';
begin
 while not exists(select from pg_locks where locktype='advisory' and classid=672021 and objid=3 and granted) loop
   if clock_timestamp()>deadline then raise exception 'reader did not acquire lock'; end if;
   perform pg_sleep(0.01);
 end loop;
 if private.drain_group_bells()<>-2 then raise exception 'worker did not back off'; end if;
end$$;
select pg_advisory_xact_lock(672021,3);
select 1/(private.drain_group_bells()=1)::int;
select count(*) filter(where read_at is not null),min(count),max(count),count(*)
 from public.notifications where thread_id='419db309-b18f-4f91-a073-c859bda92110';
select 1/(count(*) filter(where read_at is not null and seen_at is not null)=1 and min(count)=2 and max(count)=2)::int
 from public.notifications where thread_id='419db309-b18f-4f91-a073-c859bda92110';
delete from public.chat_threads where id='419db309-b18f-4f91-a073-c859bda92110';
SQL
wait "$reader"
